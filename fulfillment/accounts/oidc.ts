import { base64url, createRemoteJWKSet, jwtVerify } from 'jose'

export type OidcConfig = { AUTH0_ISSUER: string; AUTH0_CLIENT_ID: string; ORIGIN: string }

const skew = 30
const maxAge = 300
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/

// The issuer and key set are selected by deployment configuration. A token
// cannot supply a different URL, even while the tenant rotates signing keys.
let cached: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined
function signingKeys(issuer: string) {
  if (cached?.issuer !== issuer) {
    cached = { issuer, keys: createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'), { timeoutDuration: 5000 }) }
  }
  return cached.keys
}

function tenant(config: OidcConfig) {
  const issuer = new URL(config.AUTH0_ISSUER)
  if (issuer.protocol !== 'https:' || issuer.origin !== config.AUTH0_ISSUER || !config.AUTH0_CLIENT_ID)
    throw Error('Invalid sign-in configuration')
  return issuer.origin
}

export async function authorizeURL(config: OidcConfig, state: string, nonce: string, verifier: string, fresh: boolean) {
  if (!state || !nonce || !verifierPattern.test(verifier)) throw Error('Invalid sign-in transaction')
  const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const url = new URL('/authorize', tenant(config))
  url.search = new URLSearchParams({
    client_id: config.AUTH0_CLIENT_ID, redirect_uri: config.ORIGIN + '/callback',
    response_type: 'code', scope: 'openid email', state, nonce,
    code_challenge_method: 'S256', code_challenge: base64url.encode(new Uint8Array(challenge)),
    ...(fresh ? { prompt: 'login', max_age: '0' } : {}),
  }).toString()
  return url.href
}

export async function exchangeCode(config: OidcConfig, code: string, verifier: string, nonce: string,
  now: number, fresh: boolean, startedAt?: number) {
  // Collapse provider and JOSE exceptions here. They can include token claims.
  const failure = Error('Unable to verify sign-in')
  try {
    const issuer = tenant(config)
    if (!code || !nonce || !verifierPattern.test(verifier)) throw failure
    const result = await fetch(issuer + '/oauth/token', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: config.AUTH0_CLIENT_ID,
        redirect_uri: config.ORIGIN + '/callback', code, code_verifier: verifier,
      }),
    })
    if (!result.ok) throw failure
    const { id_token } = await result.json() as { id_token?: unknown }
    if (typeof id_token !== 'string') throw failure
    const { payload } = await jwtVerify(id_token, signingKeys(issuer), {
      algorithms: ['RS256'], issuer: issuer + '/', audience: config.AUTH0_CLIENT_ID,
      requiredClaims: ['exp', 'sub', 'nonce', 'email'], maxTokenAge: maxAge,
      currentDate: new Date(now * 1000), clockTolerance: skew,
    })
    if (payload.nonce !== nonce || (payload.azp !== undefined && payload.azp !== config.AUTH0_CLIENT_ID) ||
        (Array.isArray(payload.aud) && payload.aud.length !== 1)) throw failure
    // prompt=login is a browser parameter. The signed auth_time confirms
    // the second login was recent enough to authorize account linking.
    if (fresh) {
      const earliest = Math.max(now - maxAge, (startedAt ?? 0) - skew)
      const time = payload.auth_time
      if (typeof time !== 'number' || !Number.isSafeInteger(time) || time < earliest || time > now + skew) throw failure
    }
    const sub = payload.sub
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
    if (typeof sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(sub) || email.length > 254 ||
        !/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[^\s@,;<>\x00-\x1f]+$/.test(email)) throw failure
    return { sub, email, emailVerified: payload.email_verified === true }
  } catch {
    throw failure
  }
}

// The caller supplies the fixed application URL registered for this client.
export function logoutURL(config: OidcConfig, returnTo: string) {
  const url = new URL('/v2/logout', tenant(config))
  url.search = new URLSearchParams({ client_id: config.AUTH0_CLIENT_ID, returnTo }).toString()
  return url.href
}
