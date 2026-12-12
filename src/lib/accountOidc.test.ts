import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, expect, it, vi } from 'vitest'
import { authorizeURL, exchangeCode, logoutURL } from '../../fulfillment/accounts/oidc'

const config = {
  AUTH0_ISSUER: 'https://tenant.example.test',
  AUTH0_CLIENT_ID: 'public-client',
  ORIGIN: 'https://accounts.example.test',
}
const now = 1_800_000_000
const claims = {
  sub: 'auth0|operator', email: 'Operator@EXAMPLE.TEST', email_verified: true,
  iss: config.AUTH0_ISSUER + '/', aud: config.AUTH0_CLIENT_ID, nonce: 'nonce',
  iat: now, exp: now + 300, auth_time: now - 3,
}
// RFC 7636, Appendix B
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const pair = await generateKeyPair('RS256')
const key = { ...await exportJWK(pair.publicKey), alg: 'RS256', use: 'sig', kid: 'test' }

afterEach(() => { vi.unstubAllGlobals() })

function provider(token: () => Response) {
  const request = vi.fn<typeof fetch>(async (input, options) => {
    if (input === config.AUTH0_ISSUER + '/oauth/token' && options?.method === 'POST') return token()
    if (input === config.AUTH0_ISSUER + '/.well-known/jwks.json' && options?.method === 'GET')
      return Response.json({ keys: [key] })
    throw Error('Unexpected external request')
  })
  vi.stubGlobal('fetch', request)
  return request
}

async function signed(overrides: Record<string, unknown> = {}, privateKey = pair.privateKey) {
  const id_token = await new SignJWT({ ...claims, ...overrides })
    .setProtectedHeader({ alg: 'RS256', kid: key.kid }).sign(privateKey)
  return provider(() => Response.json({ id_token, access_token: 'discard' }))
}

const exchange = (fresh = false) => exchangeCode(config, 'one-use-code', verifier, claims.nonce, now, fresh, now - 15)

it('uses a PKCE challenge, a fixed callback and only the required scopes', async () => {
  const url = new URL(await authorizeURL(config, 'state', claims.nonce, verifier, false))
  expect(url.origin + url.pathname).toBe(config.AUTH0_ISSUER + '/authorize')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: config.AUTH0_CLIENT_ID, response_type: 'code', redirect_uri: config.ORIGIN + '/callback',
    scope: 'openid email', state: 'state', nonce: claims.nonce, code_challenge_method: 'S256',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  })
  const fresh = new URL(await authorizeURL(config, 'state', claims.nonce, verifier, true))
  expect(fresh.searchParams.get('max_age')).toBe('0')
  expect(fresh.searchParams.get('prompt')).toBe('login')
  await expect(authorizeURL(config, 'state', claims.nonce, 'short', false)).rejects.toThrow()
  await expect(authorizeURL({ ...config, AUTH0_ISSUER: 'http://tenant.example.test' }, 'state', claims.nonce, verifier, false)).rejects.toThrow()
})

it('sends the verifier only in the token request and returns the validated identity', async () => {
  const request = await signed()
  await expect(exchange(true)).resolves.toEqual({ sub: claims.sub, email: 'operator@example.test', emailVerified: true })
  const [url, options] = request.mock.calls[0]
  expect(url).toBe(config.AUTH0_ISSUER + '/oauth/token')
  expect(options?.redirect).toBe('manual')
  expect(options?.signal).toBeInstanceOf(AbortSignal)
  expect(Object.fromEntries(options?.body as URLSearchParams)).toEqual({
    client_id: config.AUTH0_CLIENT_ID, grant_type: 'authorization_code',
    code: 'one-use-code', code_verifier: verifier, redirect_uri: config.ORIGIN + '/callback',
  })
})

it('keeps an unverified operator distinct from a verified one', async () => {
  for (const email_verified of [undefined, false, 'true']) {
    await signed({ email_verified })
    await expect(exchange()).resolves.toMatchObject({ emailVerified: false })
  }
})

it('requires a recent signed auth_time for linking even when the token itself is new', async () => {
  for (const auth_time of [undefined, now - 400, now - 50, now + 60, String(now)]) {
    await signed({ auth_time })
    await expect(exchange(true)).rejects.toThrow('Unable to verify sign-in')
  }
  await signed({ auth_time: undefined, sub: 'google-oauth2|operator' })
  await expect(exchange()).resolves.toMatchObject({ sub: 'google-oauth2|operator' })
})

it('rejects an invalid signature or inconsistent claims without returning the token', async () => {
  await signed({}, (await generateKeyPair('RS256')).privateKey)
  await expect(exchange()).rejects.toThrow('Unable to verify sign-in')
  for (const values of [
    { iss: 'https://other.example.test/' }, { aud: 'other' }, { azp: 'other' }, { aud: [claims.aud, 'other'] },
    { nonce: 'unrelated' }, { sub: '' }, { iat: now - 3600 }, { iat: now + 60 }, { exp: now - 60 },
    { exp: undefined }, { email: 'missing-at-sign' },
  ]) {
    await signed(values)
    await expect(exchange()).rejects.toThrow('Unable to verify sign-in')
  }
})

it('does not use provider error bodies or an access token as an identity', async () => {
  for (const response of [
    Response.json({ error_description: 'sensitive data' }, { status: 400 }),
    Response.json({ access_token: 'discard' }),
    Response.redirect('https://unrelated.example.test'),
  ]) {
    const request = provider(() => response)
    await expect(exchange()).rejects.toThrow('Unable to verify sign-in')
    expect(request).toHaveBeenCalledTimes(1)
  }
})

it('ends the Auth0 session without signing out of the external social provider', () => {
  const returnTo = 'https://app.example.test/#home'
  const url = new URL(logoutURL(config, returnTo))
  expect(url.origin + url.pathname).toBe(config.AUTH0_ISSUER + '/v2/logout')
  expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: config.AUTH0_CLIENT_ID, returnTo })
})
