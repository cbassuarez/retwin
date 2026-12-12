import type { Env, Order, Statement } from './types.ts'

const utf8 = new TextEncoder()
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const decode = (value: string) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const expired = () => Response.json({ error: 'Link unavailable' }, { status: 410 })
const badInput = () => Response.json({ error: 'Invalid input' }, { status: 400 })
type Ticket = { kind: 'assign' | 'confirm' | 'recover'; email: string; token_id: string } & Order

function address(value: unknown) {
  if (typeof value !== 'string') return ''
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[^\s@,;<>\x00-\x1f]+$/.test(email) ? email : ''
}

// Only an opaque nonce is persisted. The signature is regenerated for a delivery retry.
async function hmac(env: Env) {
  if (!/^[\w-]{43}$/.test(env.TOKEN_SECRET)) throw Error('Missing token signing key')
  return crypto.subtle.importKey('raw', decode(env.TOKEN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
async function digest(env: Env, value: string) {
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', await hmac(env), utf8.encode(value))))
}
export async function ticket(env: Env, id: string) {
  return id + '.' + await digest(env, 'retwin:' + env.ENVIRONMENT + ':' + id)
}

async function lookup(env: Env, value: unknown, now: number) {
  if (typeof value !== 'string' || value.length !== 80) return null
  const [id, mac] = value.split('.')
  if (!uuid.test(id) || !/^[\w-]{43}$/.test(mac) || encode(decode(mac)) !== mac) return null
  if (!await crypto.subtle.verify('HMAC', await hmac(env), decode(mac),
    utf8.encode('retwin:' + env.ENVIRONMENT + ':' + id))) return null
  return env.DB.prepare(`SELECT o.*,t.id token_id,t.kind,t.email FROM tokens t JOIN orders o ON o.id=t.order_id
    WHERE t.id=? AND t.used_at IS NULL AND t.expires_at>? AND o.status='paid' AND (
      (t.kind='assign' AND o.operator_email IS NULL AND o.buyer_email=t.email AND o.code IS NULL)
      OR (t.kind='confirm' AND o.operator_email=t.email AND o.code IS NULL)
      OR (t.kind='recover' AND o.operator_email=t.email AND o.code IS NOT NULL))`)
    .bind(id, now).first<Ticket>()
}

async function sign(env: Env, row: Order) {
  const bytes = utf8.encode(JSON.stringify({ scope: 'retwin.field.v1', environment: env.ENVIRONMENT,
    operatorId: row.operator_id, licenseId: row.license_id }))
  const key = await crypto.subtle.importKey('pkcs8', decode(env.SIGNING_KEY), 'Ed25519', false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', key, bytes))
  const verifier = await crypto.subtle.importKey('raw', decode(env.VERIFY_KEY), 'Ed25519', false, ['verify'])
  if (!await crypto.subtle.verify('Ed25519', verifier, signature, bytes)) throw Error('Mismatched license signer')
  return encode(bytes) + '.' + encode(signature)
}

// The per-request marker ties every dependent write to the winning token consumption.
// D1 batches are atomic even when two operator tabs submit the same link.
export async function redeem(env: Env, data: Record<string, unknown>, inspect: boolean, now: number) {
  const row = await lookup(env, data.token, now)
  if (!row) return expired()
  if (inspect) return Response.json({ kind: row.kind })
  const email = row.kind === 'assign' ? address(data.email) : row.email
  if (!email || (env.ENVIRONMENT === 'test' && email !== 'delivered@resend.dev')) return badInput()
  const db = env.DB, nonce = crypto.randomUUID()
  const code = row.kind === 'confirm' ? await sign(env, row) : row.code
  const writes: Statement[] = [
    db.prepare(`UPDATE tokens SET used_at=?,used_by=? WHERE id=? AND used_at IS NULL AND expires_at>?
      AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='paid' AND revision=?)`)
      .bind(now, nonce, row.token_id, now, row.id, row.revision),
  ]
  const won = 'EXISTS(SELECT 1 FROM tokens WHERE id=? AND used_by=?)'
  if (row.kind !== 'recover') {
    writes.push(db.prepare(`UPDATE orders SET operator_email=?,code=?,updated_at=?,revision=revision+1
      WHERE id=? AND ${won}`).bind(email, code, now, row.id, row.token_id, nonce))
    if (row.kind === 'assign') {
      writes.push(db.prepare(`INSERT INTO tokens(id,order_id,kind,email,expires_at)
        SELECT ?,?,'confirm',?,? WHERE ${won}`).bind(nonce, row.id, email, now + 900, row.token_id, nonce))
    }
    writes.push(db.prepare(`INSERT INTO outbox(id,order_id,kind,token_id,email,available_at,created_at)
      SELECT ?,?,?,?,?,?,? WHERE ${won}`).bind(nonce, row.id, code ? 'activated' : 'confirm',
        code ? null : nonce, email, now, now, row.token_id, nonce))
  }
  const [used] = await db.batch(writes)
  if (used.meta.changes !== 1) return expired()
  return Response.json(code ? { code } : { sent: true })
}

export async function allowed(env: Env, name: string, limit: number, now: number) {
  const window = Math.floor(now / 900)
  const hash = await digest(env, 'limit:' + name + ':' + window)
  const result = await env.DB.prepare(`INSERT INTO limits(bucket,count,expires_at) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<?`).bind(hash, (window + 1) * 900, limit).run()
  return result.meta.changes === 1
}

// Run after the generic response. Only a stored address can receive a new link.
// A purchaser cannot recover an operator's code once a license is assigned.
export async function recover(env: Env, value: unknown, now: number) {
  const email = address(value)
  if (!email || (env.ENVIRONMENT === 'test' && email !== 'delivered@resend.dev') ||
      !await allowed(env, 'email:' + email, 3, now)) return
  const db = env.DB
  const rows = await db.prepare(`SELECT id,revision,operator_email,code IS NOT NULL AS activated FROM orders
    WHERE status='paid' AND (operator_email=? OR (operator_email IS NULL AND buyer_email=?))
    ORDER BY created_at DESC LIMIT 5`).bind(email, email)
    .all<{ id: string; revision: number; operator_email: string | null; activated: number }>()
  for (const row of rows.results) {
    const kind = !row.operator_email ? 'assign' : row.activated ? 'recover' : 'confirm'
    const tokenId = crypto.randomUUID()
    await db.batch([
      db.prepare(`INSERT INTO tokens(id,order_id,kind,email,expires_at)
        SELECT ?,id,?,?,? FROM orders WHERE id=? AND status='paid' AND revision=?`)
        .bind(tokenId, kind, email, now + 900, row.id, row.revision),
      db.prepare(`INSERT INTO outbox(id,order_id,kind,token_id,email,available_at,created_at)
        SELECT id,order_id,kind,id,email,?,? FROM tokens WHERE id=?`).bind(now, now, tokenId),
    ])
  }
}

export async function status(env: Env, value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) return badInput()
  const row = await env.DB.prepare('SELECT status FROM orders WHERE license_id=? AND code IS NOT NULL')
    .bind(value).first<{ status: string }>()
  return Response.json({ status: row?.status ?? 'unknown' })
}
