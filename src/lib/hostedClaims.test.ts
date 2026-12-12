import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ticket } from '../../fulfillment/hosted/claims'
import type { Env } from '../../fulfillment/hosted/types'
import worker from '../../fulfillment/hosted/worker'
import { verifyFieldLicense } from './fieldAccess'
import { testDb } from './test/fieldDb'

const now = 1_800_000_000
const origin = 'https://licenses.example.test'
const app = 'https://app.example.test'
const buyer = 'buyer@example.test'
const operator = 'operator@example.test'
const sink = 'delivered@resend.dev'

/** Synthetic requests only. Live-mode fixtures allow distinct buyer and operator addresses. */
function fixture(mode: Env['ENVIRONMENT'] = 'live') {
  const { db, sqlite } = testDb()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now * 1000)
  const external = vi.fn<typeof fetch>().mockRejectedValue(Error('Unexpected provider request'))
  vi.stubGlobal('fetch', external)
  onTestFinished(() => {
    sqlite.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    expect(external).not.toHaveBeenCalled()
  })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const env: Env = {
    DB: db, ENVIRONMENT: mode, ORIGIN: origin, APP_ORIGIN: app,
    MAIL_MODE: 'off', FROM_EMAIL: '', PRICE_ID: '', PRODUCT_ID: '', LINK_ID: '',
    STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', TOKEN_SECRET: randomBytes(32).toString('base64url'),
    SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    VERIFY_KEY: publicKey.export({ format: 'jwk' }).x!,
  }
  const licenseId = randomUUID(), operatorId = randomUUID()
  sqlite.prepare(`INSERT INTO orders (id,payment_intent,buyer_email,status,license_id,operator_id,created_at,updated_at)
    VALUES ('order','payment',?,'paid',?,?,?,?)`).run(mode === 'test' ? sink : buyer, licenseId, operatorId, now, now)

  async function send(path: string, data: unknown, from = origin, method = 'POST', ip = '192.0.2.1') {
    const tasks: Promise<unknown>[] = []
    const response = await worker.fetch(new Request(new URL(path, origin), {
      method, body: method === 'POST' ? JSON.stringify(data) : undefined,
      headers: { Origin: from, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    }), env, { waitUntil: task => { tasks.push(task) } })
    await Promise.all(tasks)
    return response
  }
  const mail = () => sqlite.prepare('SELECT kind,email,token_id FROM outbox ORDER BY rowid').all()
  const order = () => sqlite.prepare('SELECT * FROM orders').get()
  async function lastToken() {
    const id = mail().at(-1)?.token_id
    if (typeof id !== 'string') throw Error('Expected a queued link')
    return ticket(env, id)
  }
  async function recover(email: string) {
    const reply = await send('/recover', { email }, app)
    expect(reply.status).toBe(202)
    expect(await reply.json()).toEqual({ accepted: true })
  }
  async function assign() {
    await recover(buyer)
    const result = await send('/claim', { token: await lastToken(), email: operator })
    expect(await result.json()).toEqual({ sent: true })
    return lastToken()
  }
  async function activate() {
    const response = await send('/claim', { token: await assign() })
    const { code } = await response.json()
    expect(code).toEqual(expect.any(String))
    return code as string
  }
  return { env, sqlite, clock, licenseId, operatorId, send, mail, order, lastToken, recover, assign, activate }
}

it('restores buyer assignment without revealing the order, then verifies the operator before issuing one signed code', async () => {
  const { env, send, recover, mail, lastToken, order, operatorId, licenseId } = fixture()
  await recover('unknown@example.test')
  await recover('bad address')
  expect(mail()).toEqual([])
  await recover('  BUYER@example.test ')
  const token = await lastToken()
  expect(mail()).toEqual([{ kind: 'assign', email: buyer, token_id: token.split('.')[0] }])
  expect(await (await send('/inspect', { token })).json()).toEqual({ kind: 'assign' })
  expect((await send('/claim', { token, email: 'invalid' })).status).toBe(400)
  const submissions = await Promise.all([1, 2].map(() => send('/claim', { token, email: ' OPERATOR@EXAMPLE.TEST ' })))
  expect(submissions.map(r => r.status).sort()).toEqual([200, 410])
  expect(order()).toMatchObject({ operator_email: operator, code: null })
  expect(mail().map(row => row.kind)).toEqual(['assign', 'confirm'])
  expect(mail().at(-1)?.email).toBe(operator)
  expect((await send('/inspect', { token })).status).toBe(410)
  expect(await (await send('/status', { licenseId }, app)).json()).toEqual({ status: 'unknown' })

  const original = await lastToken()
  await recover(buyer)
  expect(mail()).toHaveLength(2)
  await recover(operator)
  const replacement = await lastToken()
  expect(replacement).not.toBe(original)
  expect(await (await send('/inspect', { token: replacement })).json()).toEqual({ kind: 'confirm' })
  const confirmations = await Promise.all([original, replacement].map(token => send('/claim', { token, email: buyer })))
  expect(confirmations.map(r => r.status).sort()).toEqual([200, 410])
  const { code } = await confirmations.find(r => r.ok)!.json()
  expect(order()).toMatchObject({ buyer_email: buyer, operator_email: operator, code })
  expect(mail().map(row => row.kind)).toEqual(['assign', 'confirm', 'confirm', 'activated'])
  expect(mail().at(-1)).toEqual({ kind: 'activated', email: operator, token_id: null })
  expect(await verifyFieldLicense(code, { environment: 'live', publicKey: Buffer.from(env.VERIFY_KEY, 'base64url') }))
    .toMatchObject({ operatorId, licenseId })
  expect(Buffer.from(code.split('.')[0], 'base64url').toString()).not.toContain('@')
  expect(await (await send('/status', { licenseId }, app)).json()).toEqual({ status: 'paid' })
})

it('allows only the activated operator to recover the original code, once per link', async () => {
  const { activate, recover, order, mail, lastToken, send } = fixture()
  const code = await activate()
  const before = order()
  await recover(buyer)
  await recover('unrelated@example.test')
  expect(mail()).toHaveLength(3)
  await recover(operator)
  const token = await lastToken()
  expect(mail().at(-1)).toMatchObject({ kind: 'recover', email: operator })
  expect(await (await send('/inspect', { token })).json()).toEqual({ kind: 'recover' })
  const results = await Promise.all([1, 2].map(() => send('/claim', { token })))
  expect(results.map(r => r.status).sort()).toEqual([200, 410])
  expect(await results.find(r => r.ok)!.json()).toEqual({ code })
  expect(order()).toEqual(before)
  expect(mail()).toHaveLength(4)
})

it('rejects expired, altered, wrong-mode, unknown and stale assignment links without disclosing which failed', async () => {
  const { env, recover, send, lastToken, clock, mail } = fixture()
  await recover(buyer)
  const first = await lastToken()
  await recover(buyer)
  const second = await lastToken()
  const wrongMode = await ticket({ ...env, ENVIRONMENT: 'test' }, first.split('.')[0])
  for (const token of [null, 'bad', first.slice(0, 37) + second.slice(37), wrongMode, await ticket(env, randomUUID())]) {
    const response = await send('/inspect', { token })
    expect(response.status).toBe(410)
    expect(await response.json()).toEqual({ error: 'Link unavailable' })
  }
  expect((await send('/claim', { token: second, email: operator })).ok).toBe(true)
  expect((await send('/claim', { token: first, email: buyer })).status).toBe(410)
  const confirmation = await lastToken()
  clock.mockReturnValue((now + 900) * 1000)
  expect((await send('/claim', { token: confirmation })).status).toBe(410)
  expect(mail()).toHaveLength(3)
})

it('fails closed on mismatched signing keys and lets a valid retry consume the same ticket', async () => {
  const { env, assign, order, send, mail } = fixture()
  const token = await assign()
  const key = env.VERIFY_KEY
  env.VERIFY_KEY = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!
  const failed = await send('/claim', { token })
  expect(failed.status).toBe(503)
  expect(await failed.text()).toBe('Temporarily unavailable')
  expect(order()?.code).toBeNull()
  expect(mail()).toHaveLength(2)
  env.VERIFY_KEY = key
  expect((await send('/claim', { token })).status).toBe(200)
})

it('prevents activation if the order is refunded between inspection and atomic redemption', async () => {
  const { env, sqlite, assign, send, mail, order } = fixture()
  const token = await assign()
  const batch = env.DB.batch.bind(env.DB)
  vi.spyOn(env.DB, 'batch').mockImplementationOnce(statements => {
    sqlite.exec("UPDATE orders SET status='refunded',revision=revision+1")
    return batch(statements)
  })
  expect((await send('/claim', { token })).status).toBe(410)
  expect(order()?.code).toBeNull()
  expect(mail()).toHaveLength(2)
})

it.each(['hold', 'disputed', 'refunded'])('reports only the license status and suppresses reissue while %s', async status => {
  const { sqlite, activate, recover, send, licenseId, mail, lastToken } = fixture()
  await activate()
  await recover(operator)
  const token = await lastToken()
  expect((await send('/status', { licenseId: 'not-an-id' }, app)).status).toBe(400)
  expect(await (await send('/status', { licenseId: randomUUID() }, app)).json()).toEqual({ status: 'unknown' })
  sqlite.prepare('UPDATE orders SET status=?, revision=revision+1').run(status)
  expect(await (await send('/status', { licenseId }, app)).json()).toEqual({ status })
  expect((await send('/claim', { token })).status).toBe(410)
  await recover(operator)
  expect(mail()).toHaveLength(4)
})

it('throttles by normalized address and by request path and IP, then opens a new window', async () => {
  const { sqlite, clock, send, mail, recover, licenseId } = fixture()
  for (let i = 0; i < 10; i++) await recover(i % 2 ? buyer : ' BUYER@Example.test ')
  expect(mail()).toHaveLength(3)
  expect((await send('/recover', { email: buyer }, app)).status).toBe(429)
  expect((await send('/recover', { email: buyer }, app, 'POST', '192.0.2.2')).status).toBe(202)
  expect(mail()).toHaveLength(3)
  expect((await send('/status', { licenseId }, app)).ok).toBe(true)
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM limits').all())).not.toMatch(/buyer|192\.0\.2/)
  clock.mockReturnValue((now + 900) * 1000)
  await recover(buyer)
  expect(mail()).toHaveLength(4)
})

it('restricts browser origins and prevents a link or code from entering a query or shared cache', async () => {
  const { send, mail } = fixture()
  const local = 'http://localhost:5173'
  for (const path of ['/recover', '/status']) {
    const preflight = await send(path, null, app, 'OPTIONS')
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(app)
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('POST')
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type')
    expect(preflight.headers.get('Vary')).toBe('Origin')
    expect(preflight.headers.get('Cache-Control')).toContain('no-store')
    for (const from of [local, app + '.example.test', 'null']) {
      const blocked = await send(path, { email: buyer }, from)
      expect(blocked.status).toBe(403)
      expect(blocked.headers.has('Access-Control-Allow-Origin')).toBe(false)
    }
  }
  for (const path of ['/inspect', '/claim']) expect((await send(path, {}, app)).status).toBe(403)
  expect((await send('/claim?token=sample', {})).status).toBe(404)
  expect((await send(app + '/recover', { email: buyer }, app)).status).toBe(404)
  expect((await send('/recover', { email: 'a'.repeat(2050) }, app)).status).toBe(413)
  expect((await send('/recover', [], app)).status).toBe(400)
  expect(mail()).toEqual([])
  const page = await send('/claim', null, origin, 'GET')
  expect(page.headers.get('Referrer-Policy')).toBe('no-referrer')
  expect(page.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
  expect(page.headers.get('Cache-Control')).toContain('no-store')
})

it('allows loopback app tests in the sandbox and restricts assignment and recovery to the simulator', async () => {
  const { recover, send, mail, lastToken, env } = fixture('test')
  await recover(operator)
  expect(mail()).toEqual([])
  const local = 'http://127.0.0.1:5173'
  const accepted = await send('/recover', { email: sink }, local)
  expect(accepted.status).toBe(202)
  expect(accepted.headers.get('Access-Control-Allow-Origin')).toBe(local)
  const token = await lastToken()
  expect((await send('/claim', { token, email: operator })).status).toBe(400)
  expect((await send('/claim', { token, email: sink })).status).toBe(200)
  const { code } = await (await send('/claim', { token: await lastToken() })).json()
  const publicKey = Buffer.from(env.VERIFY_KEY, 'base64url')
  expect(await verifyFieldLicense(code, { publicKey, environment: 'test' })).toBeTruthy()
  expect(await verifyFieldLicense(code, { publicKey, environment: 'live' })).toBeNull()
  expect(mail().every(row => row.email === sink)).toBe(true)
})

it('deletes expired rate-limit buckets when the scheduled Worker runs', async () => {
  const { env, sqlite, clock, send, licenseId } = fixture('test')
  await send('/status', { licenseId }, app)
  const count = () => sqlite.prepare('SELECT count(*) AS n FROM limits').get()?.n
  expect(count()).toBe(1)
  clock.mockReturnValue((now + 900) * 1000)
  await send('/status', { licenseId }, app)
  expect(count()).toBe(2)
  await worker.scheduled({}, env)
  expect(count()).toBe(1)
})
