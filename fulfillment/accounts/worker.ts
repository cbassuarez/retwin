import { base64url } from 'jose'
import type { Database } from '../hosted/types'
import { designs } from './designs'
import { authorizeURL, exchangeCode, logoutURL, type OidcConfig } from './oidc'

type Env = OidcConfig & {
  APP_ORIGIN: string
  /** The iPhone app and App Clip, as TEAMID.app.retwin,TEAMID.app.retwin.Clip. */
  APPLE_APP_IDS?: string
  DB: Database
  AUTH_LIMIT?: { limit: (params: { key: string }) => Promise<{ success: boolean }> }
  /** A machine-to-machine Auth0 app with the delete:users scope (wrangler secrets). */
  AUTH0_MGMT_CLIENT_ID?: string
  AUTH0_MGMT_CLIENT_SECRET?: string
}
type Method = 'google' | 'password' | 'apple'
// Auth0 connection names, and the prefix of each connection's user IDs.
const connections: Record<Method, string> = { google: 'google-oauth2', password: 'Username-Password-Authentication', apple: 'apple' }
const prefixes: Record<Method, string> = { google: 'google-oauth2|', password: 'auth0|', apple: 'apple|' }
const isMethod = (value: unknown): value is Method => typeof value === 'string' && Object.hasOwn(connections, value)
type Session = {
  id: string; email: string; subject: string; method: Method; csrf: string; paid: number
}
type Login = {
  stage: 'login' | 'confirm' | 'link'; session_digest: string | null; view: 'home' | 'work'
  nonce: string; verifier: string; started_at: number; target: Method | null
}
const loginKey = '__Host-retwin-login'
const sessionKey = '__Host-retwin'
const loginTTL = 600
const sessionTTL = 7 * 86400
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
async function digest(value: string) {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
}
async function cookie(req: Request, name: string) {
  const value = (req.headers.get('Cookie') ?? '').split(/;\s*/).find(v => v.startsWith(name + '='))?.slice(name.length + 1)
  return value && /^[\w-]{43}$/.test(value) ? digest(value) : ''
}
function setCookie(response: Response, key: string, value = '', seconds = 0) {
  response.headers.append('Set-Cookie', `${key}=${value}; Max-Age=${seconds}; Path=/; HttpOnly; Secure; SameSite=Lax`)
}
const empty = (status: number) => new Response(null, { status })
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location } })
const legacy = `EXISTS (SELECT 1 FROM orders WHERE operator_email = a.email AND status = 'paid' AND code IS NOT NULL)`
// The App Store and Stripe keep access for a short grace period after a failed renewal.
const grace = 16 * 86400
/** Pro: a US$99 license, or a plan (plans.sql) that is active or in its grace period. */
function paidAt(now: number) {
  const at = Math.floor(now)
  return `(${legacy} OR EXISTS (SELECT 1 FROM account_plans p WHERE p.account_id = a.id
    AND p.status IN ('active','grace','past_due')
    AND (p.period_end IS NULL OR p.period_end + (CASE p.status WHEN 'active' THEN 0 ELSE ${grace} END) > ${at})))`
}

function current(db: Database, hash: string, now: number) {
  if (!hash) return null
  return db.prepare(`SELECT a.id,a.email,s.subject,i.method,s.csrf,${paidAt(now)} AS paid
    FROM account_sessions s JOIN account_identities i ON i.subject=s.subject
    JOIN accounts a ON a.id=i.account_id WHERE s.digest=? AND s.expires_at>?`).bind(hash, now).first<Session>()
}

// A provider subject remains the login key when its verified email changes or
// is an Apple relay address. The account's email is only its original contact.
function accountForSubject(db: Database, subject: string, now: number) {
  return db.prepare(`SELECT a.id,${paidAt(now)} AS paid FROM account_identities i
    JOIN accounts a ON a.id=i.account_id WHERE i.subject=?`)
    .bind(subject).first<{ id: string; paid: number }>()
}

// A link starts with a fresh sign-in to the existing identity. After that
// proof, a new single-use transaction asks for the connection being linked.
async function begin(env: Env, now: number, stage: Login['stage'], view: Login['view'],
  sessionHash?: string, method?: Method, target?: Method) {
  const state = random(), browser = random(), nonce = random(), verifier = random()
  const url = new URL(await authorizeURL(env, state, nonce, verifier, stage !== 'login'))
  // Always offer a choice, including after an unverified or unlicensed sign-in.
  url.searchParams.set('prompt', 'login')
  if (method) url.searchParams.set('connection', connections[method])
  await env.DB.prepare(`INSERT INTO account_logins
    (state_digest,browser_digest,verifier,nonce,stage,session_digest,view,started_at,expires_at,target)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .bind(await digest(state), await digest(browser), verifier, nonce, stage, sessionHash ?? null,
      view, now, now + loginTTL, target ?? null).run()
  const result = stage === 'link' ? redirect(url.href) : Response.json({ url: url.href })
  setCookie(result, loginKey, browser, loginTTL)
  return result
}

function finish(env: Env, view: Login['view'], status: string) {
  const res = redirect(env.APP_ORIGIN + '/?account=' + status + '#' + view)
  setCookie(res, loginKey)
  return res
}

async function callback(req: Request, env: Env, url: URL, now: number) {
  const browser = await cookie(req, loginKey), state = url.searchParams.get('state') ?? ''
  if (!browser || !/^[\w-]{43}$/.test(state)) return empty(400)
  const db = env.DB
  const login = await db.prepare(`DELETE FROM account_logins
    WHERE state_digest=? AND browser_digest=? AND expires_at>? RETURNING *`)
    .bind(await digest(state), browser, now).first<Login>()
  // A stray or stale callback must not clear a newer browser transaction.
  if (!login) return empty(400)
  const done = (status: string) => finish(env, login.view, status)
  const code = url.searchParams.get('code')
  if (!code || url.searchParams.has('error')) return done('canceled')
  try {
    const identity = await exchangeCode(env, code, login.verifier, login.nonce, now, login.stage !== 'login', login.started_at)
    if (!identity.emailVerified) return done('verify')
    const { email, sub } = identity
    const method = (Object.keys(prefixes) as Method[]).find(m => sub.startsWith(prefixes[m]))
    if (!method) return done('error')
    const subject = env.AUTH0_ISSUER + '/' + sub
    const hash = await cookie(req, sessionKey)
    let account = await accountForSubject(db, subject, now)
    if (login.stage !== 'login') {
      if (hash !== login.session_digest) return done('mismatch')
      const session = await current(db, hash, now)
      if (!session?.paid) return done('mismatch')
      if (login.stage === 'confirm') {
        if (subject !== session.subject) return done('mismatch')
        // Without a choice, link Google to a password account and a password to the others.
        const target = login.target ?? (session.method === 'password' ? 'google' : 'password')
        return begin(env, now, 'link', login.view, hash, target, target)
      }
      if (method === session.method || (login.target && method !== login.target)) return done('mismatch')
      // A different operator's unclaimed perpetual license must retain its
      // own claim path. Linking identities is not an account/entitlement merge.
      const otherLicense = await db.prepare(`SELECT 1 FROM orders WHERE operator_email=?
        AND operator_email<>? AND status='paid' AND code IS NOT NULL LIMIT 1`)
        .bind(email, session.email).first()
      if (otherLicense) return done('mismatch')
      const inserted = await db.prepare(`INSERT OR IGNORE INTO account_identities(subject,account_id,method,created_at)
        SELECT ?,a.id,?,? FROM accounts a WHERE a.id=? AND ${paidAt(now)}
        AND EXISTS (SELECT 1 FROM account_sessions WHERE digest=? AND subject=? AND expires_at>?)`)
        .bind(subject, method, now, session.id, hash, session.subject, now).run()
      if (!inserted.meta.changes) return done('mismatch')
      account = await accountForSubject(db, subject, now)
    } else if (!account) {
      // Only the creator can attach the first identity. A competing callback
      // cannot bind to an existing account by matching a verified email.
      const id = crypto.randomUUID()
      await db.batch([
        db.prepare(`INSERT OR IGNORE INTO accounts(id,email,created_at)
          SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE operator_email=? AND status='paid' AND code IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM account_identities WHERE subject=?)`).bind(id, email, now, email, subject),
        db.prepare(`INSERT INTO account_identities(subject,account_id,method,created_at)
          SELECT ?,id,?,? FROM accounts WHERE id=?`).bind(subject, method, now, id),
      ])
    }
    if (!account) account = await accountForSubject(db, subject, now)
    // An account is made only with Pro. Once made, it stays open without Pro, read-only,
    // so its owner can still open, export and delete it (App Review 5.1.1(v)).
    if (!account) {
      // A matching email is only a legacy claim/conflict hint. It never
      // authenticates an existing library or attaches another sign-in to it.
      const claimed = await db.prepare(`SELECT ${paidAt(now)} AS paid FROM accounts a WHERE a.email=?`)
        .bind(email).first<{ paid: number }>()
      return done(claimed?.paid ? 'original' : 'unpaid')
    }
    const token = random()
    await db.batch([
      db.prepare('DELETE FROM account_sessions WHERE digest=?').bind(hash),
      db.prepare('INSERT INTO account_sessions(digest,subject,csrf,expires_at) VALUES(?,?,?,?)')
        .bind(await digest(token), subject, random(), now + sessionTTL),
    ])
    const result = done(login.stage === 'link' ? 'linked' : 'signed-in')
    setCookie(result, sessionKey, token, sessionTTL)
    return result
  } catch { return done('error') }
}

async function api(req: Request, env: Env, url: URL, now: number) {
  const path = url.pathname, post = req.method === 'POST'
  if (req.method === 'GET' && path === '/health') {
    await env.DB.prepare(`SELECT 1 FROM account_designs, account_sessions, account_logins,
      account_identities, accounts, orders, account_plans, provider_deletions LIMIT 0`).first()
    return Response.json({ service: 'retwin.accounts.v1' })
  }
  if (req.method === 'GET' && path === '/callback') return callback(req, env, url, now)
  if (req.method === 'GET' && path === '/.well-known/apple-app-site-association') {
    // The iPhone app's sign-in sheet may stop at /callback and hand it to the app
    // (native/clip/Shared/SignIn.swift). Apple checks this list first.
    const apps = (env.APPLE_APP_IDS ?? '').split(',').map(id => id.trim())
      .filter(id => /^[A-Z0-9]{10}\.app\.retwin(\.Clip)?$/.test(id))
    return apps.length ? Response.json({ webcredentials: { apps } }) : empty(404)
  }
  if (req.headers.get('Origin') !== env.APP_ORIGIN) return empty(403)
  if (req.method === 'OPTIONS') return empty(204)
  if (req.headers.get('X-Retwin') !== '1') return empty(403)
  const view = url.searchParams.get('view') === 'work' ? 'work' : 'home'
  if (post && (path === '/login' || path === '/link')) {
    const key = req.headers.get('CF-Connecting-IP') ?? 'local'
    if (env.AUTH_LIMIT && !(await env.AUTH_LIMIT.limit({ key })).success) return empty(429)
    if (path === '/login') {
      const method = url.searchParams.get('method')
      return begin(env, now, 'login', view, undefined, isMethod(method) ? method : undefined)
    }
  }
  const hash = await cookie(req, sessionKey)
  const session = await current(env.DB, hash, now)
  if (path === '/session' && req.method === 'GET') {
    if (!session) return Response.json({ paid: false })
    const { results } = await env.DB.prepare('SELECT method FROM account_identities WHERE account_id=? ORDER BY created_at')
      .bind(session.id).all<{ method: Method }>()
    return Response.json({ email: session.email, csrf: session.csrf, paid: !!session.paid, methods: results.map(i => i.method),
      plan: session.paid ? await plan(env.DB, session.id, now) : null })
  }
  if (!session) return empty(401)
  // Even reads are tied to this exact session, including across account switches in another tab.
  if (req.headers.get('X-CSRF-Token') !== session.csrf) return empty(403)
  if (post && path === '/logout') {
    await env.DB.prepare('DELETE FROM account_sessions WHERE digest=?').bind(hash).run()
    const result = Response.json({ url: logoutURL(env, env.APP_ORIGIN + '/') })
    setCookie(result, sessionKey)
    setCookie(result, loginKey)
    return result
  }
  if (path === '/account' && req.method === 'DELETE') return removeAccount(env, session, now)
  if (!session.paid && post) return empty(403)
  if (post && path === '/link') {
    const target = url.searchParams.get('method')
    if (target !== null && (!isMethod(target) || target === session.method)) return empty(400)
    return begin(env, now, 'confirm', view, hash, session.method, target ?? undefined)
  }
  return designs(req, env.DB, session.id, now)
}

/** Where Pro comes from, for the account page. A plan first, then a US$99 license. */
async function plan(db: Database, account: string, now: number) {
  const row = await db.prepare(`SELECT source,status,period_end AS periodEnd,will_renew AS willRenew FROM account_plans
    WHERE account_id=? AND status IN ('active','grace','past_due') AND (period_end IS NULL OR period_end+?>?)
    ORDER BY period_end IS NULL DESC, period_end DESC LIMIT 1`).bind(account, grace, now)
    .first<{ source: string; status: string; periodEnd: number | null; willRenew: number | null }>()
  if (!row) return { source: 'legacy', status: 'active', periodEnd: null, willRenew: null }
  return { ...row, willRenew: row.willRenew === null ? null : !!row.willRenew }
}

/**
 * Deletes the account at once: its sign-in methods, sessions, saved designs and plans
 * (ON DELETE CASCADE). Order and license records stay in `orders` for the law and for
 * the perpetual US$99 license. The Auth0 users of its sign-in methods go to a queue.
 */
async function removeAccount(env: Env, session: Session, now: number) {
  const db = env.DB
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO provider_deletions(subject,requested_at)
      SELECT subject,? FROM account_identities WHERE account_id=?`).bind(now, session.id),
    db.prepare('DELETE FROM accounts WHERE id=?').bind(session.id),
  ])
  await deleteProviderUsers(env)
  const result = Response.json({ deleted: true })
  setCookie(result, sessionKey)
  setCookie(result, loginKey)
  return result
}

/** Deletes queued users through the Auth0 Management API. Without its credentials, they wait. */
async function deleteProviderUsers(env: Env) {
  if (!env.AUTH0_MGMT_CLIENT_ID || !env.AUTH0_MGMT_CLIENT_SECRET) return
  const db = env.DB
  try {
    const { results } = await db.prepare('SELECT subject FROM provider_deletions ORDER BY requested_at LIMIT 50')
      .all<{ subject: string }>()
    if (!results.length) return
    const response = await fetch(env.AUTH0_ISSUER + '/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.AUTH0_MGMT_CLIENT_ID,
        client_secret: env.AUTH0_MGMT_CLIENT_SECRET, audience: env.AUTH0_ISSUER + '/api/v2/' }),
    })
    if (!response.ok) return
    const { access_token: token } = (await response.json()) as { access_token?: string }
    if (typeof token !== 'string' || !token) return
    const prefix = env.AUTH0_ISSUER + '/'
    for (const { subject } of results) {
      const user = subject.startsWith(prefix) ? subject.slice(prefix.length) : ''
      let done = !user
      if (user) {
        const reply = await fetch(env.AUTH0_ISSUER + '/api/v2/users/' + encodeURIComponent(user), {
          method: 'DELETE', headers: { Authorization: 'Bearer ' + token },
        })
        // 404: already gone, for example after an earlier attempt.
        done = reply.ok || reply.status === 404
      }
      await db.prepare(done ? 'DELETE FROM provider_deletions WHERE subject=?'
        : 'UPDATE provider_deletions SET attempts=attempts+1 WHERE subject=?').bind(subject).run()
    }
  } catch {
    // The hourly job tries again.
  }
}

const seconds = () => Math.floor(Date.now() / 1000)
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url)
    if (url.origin !== env.ORIGIN) return empty(404)
    let response: Response
    try { response = await api(req, env, url, seconds()) }
    catch { response = empty(503) }
    const headers = response.headers
    headers.set('Cache-Control', 'private, no-store')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    headers.set('Vary', 'Origin')
    if (req.headers.get('Origin') === env.APP_ORIGIN) {
      headers.set('Access-Control-Allow-Origin', env.APP_ORIGIN)
      headers.set('Access-Control-Allow-Credentials', 'true')
      headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE')
      headers.set('Access-Control-Allow-Headers', 'Content-Type, X-Retwin, X-CSRF-Token')
    }
    return response
  },
  async scheduled(_event: unknown, env: Env) {
    const now = seconds()
    await env.DB.batch([
      env.DB.prepare('DELETE FROM account_logins WHERE expires_at<=?').bind(now),
      env.DB.prepare('DELETE FROM account_sessions WHERE expires_at<=?').bind(now),
    ])
    await deleteProviderUsers(env)
  },
}
