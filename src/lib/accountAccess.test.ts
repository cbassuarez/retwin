import { readFileSync } from 'node:fs'
import { expect, it, onTestFinished, vi } from 'vitest'
import { exchangeCode } from '../../fulfillment/accounts/oidc'
import worker from '../../fulfillment/accounts/worker'
import { portableDesign } from './accountPlan'
import { newSession } from './session'
import { testDb } from './test/fieldDb'

vi.mock(import('../../fulfillment/accounts/oidc'), async original => ({
  ...await original(), exchangeCode: vi.fn(),
}))

const config = {
  ORIGIN: 'https://accounts.retwin.app', APP_ORIGIN: 'https://retwin.app',
  AUTH0_ISSUER: 'https://retwin.us.auth0.com', AUTH0_CLIENT_ID: 'unit-client',
}
const email = 'operator@example.test'
const password = { email, sub: 'auth0|one', emailVerified: true }
const google = { email, sub: 'google-oauth2|two', emailVerified: true }
const other = { ...google, email: 'another@example.test', sub: 'google-oauth2|three' }
const apple = { email, sub: 'apple|001234.four', emailVerified: true }
const sessionCookie = '__Host-retwin'
const transactionCookie = '__Host-retwin-login'
type Identity = typeof password
type Options = { csrf?: string; origin?: string; noMarker?: boolean; body?: string }

// The hosted fixture applies the real order schema and runs D1 batches atomically.
// Keep the Worker, redirects, cookies and authorization checks real, replacing
// only the external authorization-code exchange with a synthetic identity.
function fixture() {
  const { db, sqlite } = testDb()
  const env = { DB: db, ...config }
  const identities = new Map<string, Identity>()
  const exchange = vi.mocked(exchangeCode).mockReset().mockImplementation(async (_, code) => {
    const identity = identities.get(code)
    if (!identity) throw Error('Unknown authorization code')
    return identity
  })
  const network = vi.fn<typeof fetch>().mockRejectedValue(Error('Unexpected external request'))
  vi.stubGlobal('fetch', network)
  onTestFinished(() => {
    sqlite.close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    expect(network).not.toHaveBeenCalled()
  })
  for (const file of ['schema', 'designs'])
    sqlite.exec(readFileSync(new URL(`../../fulfillment/accounts/${file}.sql`, import.meta.url), 'utf8'))
  const order = sqlite.prepare(`INSERT INTO orders
    (id, payment_intent, buyer_email, operator_email, status, license_id, operator_id, code, created_at, updated_at)
    VALUES (?, ?, 'buyer@example.test', ?, 'paid', ?, ?, 'activated', 1, 1)`)
  order.run('order', 'pi', email, 'license', 'op')
  order.run('other', 'pi2', other.email, 'license2', 'op2')

  function browser() {
    const cookies = new Map<string, string>()
    async function request(path: string, { csrf, origin = config.APP_ORIGIN, noMarker, body }: Options = {}) {
      const headers = new Headers()
      const callback = path.startsWith('/callback?')
      if (!callback) {
        if (origin) headers.set('Origin', origin)
        if (!noMarker) headers.set('X-Retwin', '1')
        if (csrf) headers.set('X-CSRF-Token', csrf)
        if (body) headers.set('Content-Type', 'application/json')
      }
      if (cookies.size) headers.set('Cookie', [...cookies].map(pair => pair.join('=')).join('; '))
      const method = callback || (path === '/designs' && !body) || path === '/session' ? 'GET' : 'POST'
      const response = await worker.fetch(new Request(config.ORIGIN + path, { headers, method, body }), env)
      for (const cookie of response.headers.getSetCookie()) {
        const [name, value] = cookie.split(';')[0].split('=')
        expect(cookie).toMatch(/;\s*Secure/i)
        expect(cookie).toMatch(/;\s*HttpOnly/i)
        expect(cookie).toMatch(/;\s*SameSite=Lax/i)
        expect(cookie).toMatch(/;\s*Path=\/(?:;|$)/i)
        expect(cookie).not.toMatch(/;\s*Domain=/i)
        if (value && !/Max-Age=0\b/i.test(cookie)) cookies.set(name, value)
        else cookies.delete(name)
      }
      return response
    }
    async function start(csrf?: string, method = 'Username-Password-Authentication') {
      const response = await request(csrf ? '/link' : '/login', { csrf })
      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe(config.APP_ORIGIN)
      expect(response.headers.get('access-control-allow-credentials')).toBe('true')
      expect(cookies.get(transactionCookie)).toBeTruthy()
      return authorization((await response.json()).url, csrf ? method : null)
    }
    async function callback(state: string, identity: Identity) {
      const code = crypto.randomUUID()
      identities.set(code, identity)
      return request('/callback?' + new URLSearchParams({ state, code }))
    }
    async function session() {
      const response = await request('/session')
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      return response.json()
    }
    async function login(identity: Identity = password) {
      const response = await callback(await start(), identity)
      expect(response.status).toBe(303)
      expect(new URL(response.headers.get('location')!).origin).toBe(config.APP_ORIGIN)
      expect(cookies.has(transactionCookie)).toBe(false)
      return session()
    }
    return { cookies, request, start, callback, session, login }
  }
  return { sqlite, browser, exchange }
}

function authorization(url: string, connection: string | null) {
  const target = new URL(url)
  expect(target.origin + target.pathname).toBe(config.AUTH0_ISSUER + '/authorize')
  expect(target.searchParams.get('prompt')).toBe('login')
  expect(target.searchParams.get('connection')).toBe(connection)
  expect(target.searchParams.get('max_age')).toBe(connection ? '0' : null)
  const state = target.searchParams.get('state')
  expect(state).toBeTruthy()
  return state!
}

it('requires both fresh proofs to share the same paid library across sign-in methods', async () => {
  const { browser, exchange } = fixture()
  const client = browser()
  const { csrf } = await client.login()
  expect(await client.session()).toMatchObject({ paid: true, email, methods: ['password'], csrf: expect.any(String) })
  const job = newSession('wall', 'Entry')
  const y = -job.features.site.properties.floorToCenter
  job.features.layout.properties.lines.push({
    id: 'a', label: 'Floor', pts: [[0, y, 0], [1, y, 0]], plane: 'floor', source: 'manual',
  })
  const saved = await client.request('/designs', { csrf, body: JSON.stringify(portableDesign(job)) })
  expect(saved.status).toBe(201)
  const design = await saved.json()
  // A matching verified email alone must never grant access to an existing library.
  expect((await browser().login(google)).paid).toBe(false)
  const state = await client.start(csrf)
  const first = await client.callback(state, password)
  expect(first.status).toBe(303)
  const secondState = authorization(first.headers.get('location')!, 'google-oauth2')
  expect(secondState).not.toBe(state)
  expect((await client.session()).methods).toEqual(['password'])
  const second = await client.callback(secondState, google)
  expect(second.status).toBe(303)
  expect(second.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=linked#home')
  expect(exchange.mock.calls.map(call => call[5])).toEqual([false, false, true, true])
  const reopened = browser()
  const linked = await reopened.login(google)
  expect(linked.paid).toBe(true)
  expect(linked.methods.sort()).toEqual(['google', 'password'])
  const library = await reopened.request('/designs', { csrf: linked.csrf })
  expect(library.status).toBe(200)
  expect(await library.json()).toEqual({ designs: [design] })
})

it('can add a password to a Google account and rotates the session and CSRF token', async () => {
  const { browser } = fixture()
  const client = browser(), old = browser()
  const { csrf } = await client.login(google)
  old.cookies.set(sessionCookie, client.cookies.get(sessionCookie)!)
  const proof = await client.callback(await client.start(csrf, 'google-oauth2'), google)
  await client.callback(authorization(proof.headers.get('location')!, 'Username-Password-Authentication'), password)
  expect((await client.session()).methods.sort()).toEqual(['google', 'password'])
  expect((await client.request('/designs', { csrf })).status).toBe(403)
  expect(await old.session()).toEqual({ paid: false })
  expect((await browser().login(password)).paid).toBe(true)
})

it('links Apple as a third method, only the method asked for', async () => {
  const { browser } = fixture()
  const client = browser()
  const { csrf } = await client.login()
  // Linking the method already in use, or an unknown one, is refused before any sign-in.
  for (const method of ['password', 'github'])
    expect((await client.request('/link?method=' + method, { csrf })).status).toBe(400)
  const start = async (target: string) => {
    const response = await client.request('/link?method=' + target, { csrf: (await client.session()).csrf })
    expect(response.status).toBe(200)
    return authorization((await response.json()).url, 'Username-Password-Authentication')
  }
  // Apple was asked for, so a Google identity cannot complete the link.
  const proof = await client.callback(await start('apple'), password)
  const asked = authorization(proof.headers.get('location')!, 'apple')
  const wrong = await client.callback(asked, google)
  expect(wrong.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=mismatch#home')
  const again = await client.callback(await start('apple'), password)
  const linked = await client.callback(authorization(again.headers.get('location')!, 'apple'), apple)
  expect(linked.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=linked#home')
  const reopened = browser()
  const session = await reopened.login(apple)
  expect(session.paid).toBe(true)
  expect(session.methods.sort()).toEqual(['apple', 'password'])
  // The sign-in page can open Apple directly.
  const direct = await reopened.request('/login?method=apple')
  expect(new URL((await direct.json()).url).searchParams.get('connection')).toBe('apple')
})

it('binds a new account once when sign-ins race with the same verified email', async () => {
  const { browser, sqlite } = fixture()
  const sessions = await Promise.all([browser().login(password), browser().login(google)])
  expect(sessions.map(s => s.paid).sort()).toEqual([false, true])
  expect(sqlite.prepare('SELECT email FROM accounts').all()).toEqual([{ email }])
  expect(sqlite.prepare('SELECT subject FROM account_identities').all()).toHaveLength(1)
})

it('rejects foreign origins, missing request markers and missing or incorrect CSRF tokens', async () => {
  const client = fixture().browser()
  const { csrf } = await client.login()
  for (const path of ['/login', '/session', '/link', '/logout', '/designs']) {
    for (const options of [{ origin: 'https://elsewhere.example' }, { origin: '' }, { noMarker: true }]) {
      const response = await client.request(path, { csrf, ...options })
      expect(response.status).toBe(403)
    }
  }
  for (const path of ['/link', '/logout', '/designs']) {
    for (const token of [undefined, 'wrong']) expect((await client.request(path, { csrf: token })).status).toBe(403)
  }
  expect((await client.request('/designs', { csrf })).status).toBe(200)
})

it('limits access to verified, activated license operators, even for paid orders', async () => {
  const { sqlite, browser } = fixture()
  for (const identity of [{ ...password, emailVerified: false }, { ...password, email: 'buyer@example.test' },
    { ...password, email: 'unpaid@example.test' }]) {
    const client = browser()
    expect(await client.login(identity)).toEqual({ paid: false })
    expect(client.cookies.has(sessionCookie)).toBe(false)
  }
  sqlite.exec('UPDATE orders SET code=NULL')
  expect(await browser().login()).toEqual({ paid: false })
})

it('does not link a different first identity or a second paid operator', async () => {
  const { browser } = fixture()
  const client = browser()
  const { csrf } = await client.login()
  const wrong = await client.callback(await client.start(csrf), google)
  expect(wrong.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=mismatch#home')
  const first = await client.callback(await client.start(csrf), password)
  const second = await client.callback(authorization(first.headers.get('location')!, 'google-oauth2'), other)
  expect(second.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=mismatch#home')
  expect((await browser().login()).methods).toEqual(['password'])
  expect((await browser().login(other)).methods).toEqual(['google'])
})

it('binds linking to the starting session, even for two sessions of the same operator', async () => {
  const { browser } = fixture()
  const first = browser(), second = browser()
  const { csrf } = await first.login()
  await second.login()
  const proof = await first.callback(await first.start(csrf), password)
  second.cookies.set(transactionCookie, first.cookies.get(transactionCookie)!)
  const result = await second.callback(authorization(proof.headers.get('location')!, 'google-oauth2'), google)
  expect(result.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=mismatch#home')
  expect((await browser().login(google)).paid).toBe(false)
})

it('requires verification of the second email before linking', async () => {
  const { browser } = fixture()
  const client = browser()
  const { csrf } = await client.login()
  const first = await client.callback(await client.start(csrf), password)
  const state = authorization(first.headers.get('location')!, 'google-oauth2')
  const result = await client.callback(state, { ...google, emailVerified: false })
  expect(result.headers.get('location')).toBe(config.APP_ORIGIN + '/?account=verify#home')
  expect((await browser().login(google)).paid).toBe(false)
})

it('rejects a missing browser cookie and consumes callback state exactly once', async () => {
  const { browser, exchange } = fixture()
  const client = browser(), replay = browser()
  expect((await replay.callback(await client.start(), password)).status).toBe(400)
  expect(exchange).not.toHaveBeenCalled()
  const state = await client.start()
  replay.cookies.set(transactionCookie, client.cookies.get(transactionCookie)!)
  await client.callback(state, password)
  expect((await replay.callback(state, password)).status).toBe(400)
  expect(exchange).toHaveBeenCalledTimes(1)
  expect((await client.session()).paid).toBe(true)
  expect(await replay.session()).toEqual({ paid: false })
})

it('enforces transaction and session expiry even if the browser keeps old cookies', async () => {
  const { browser, sqlite, exchange } = fixture()
  const client = browser()
  const state = await client.start()
  sqlite.exec('UPDATE account_logins SET expires_at=0')
  await client.callback(state, password)
  expect(exchange).not.toHaveBeenCalled()
  const { csrf } = await client.login()
  sqlite.exec('UPDATE account_sessions SET expires_at=0')
  expect((await client.request('/designs', { csrf })).status).toBe(401)
  expect(await client.session()).toEqual({ paid: false })
})

it('rechecks paid status before serving designs and rejects a new login after refund', async () => {
  const { sqlite, browser } = fixture()
  const client = browser()
  const { csrf } = await client.login()
  expect((await client.request('/designs', { csrf })).status).toBe(200)
  sqlite.exec("UPDATE orders SET status='refunded' WHERE id='order'")
  expect((await client.request('/designs', { csrf })).status).toBe(403)
  expect((await client.request('/link', { csrf })).status).toBe(403)
  expect(await client.session()).toMatchObject({ paid: false, email })
  expect(await browser().login()).toEqual({ paid: false })
})

it('revokes the session server-side on logout and returns the fixed provider logout URL', async () => {
  const { browser } = fixture()
  const client = browser(), old = browser()
  const { csrf } = await client.login()
  old.cookies.set(sessionCookie, client.cookies.get(sessionCookie)!)
  const logout = await client.request('/logout', { csrf })
  expect(logout.status).toBe(200)
  const url = new URL((await logout.json()).url)
  expect(url.origin + url.pathname).toBe(config.AUTH0_ISSUER + '/v2/logout')
  expect(new URL(url.searchParams.get('returnTo')!).origin).toBe(config.APP_ORIGIN)
  expect(client.cookies.has(sessionCookie)).toBe(false)
  expect(await old.session()).toEqual({ paid: false })
  expect((await old.request('/designs', { csrf })).status).toBe(401)
})

it('lists only the retwin iPhone apps that may finish sign-in', async () => {
  const get = (extra: object) => worker.fetch(new Request(config.ORIGIN + '/.well-known/apple-app-site-association'),
    { ...config, ...extra } as Parameters<typeof worker.fetch>[1])
  expect((await get({})).status).toBe(404)
  const response = await get({ APPLE_APP_IDS: 'ABCDE12345.app.retwin, ABCDE12345.app.retwin.Clip,ABCDE12345.com.other' })
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Type')).toMatch(/^application\/json/)
  expect(await response.json()).toEqual({ webcredentials: { apps: ['ABCDE12345.app.retwin', 'ABCDE12345.app.retwin.Clip'] } })
})
