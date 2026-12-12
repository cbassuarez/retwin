const origin = 'https://accounts.retwin.app'
const issuer = 'https://retwin.us.auth0.com'
// Enable only after the account backend and real sign-in have been verified.
// An isolated browser test can enable the same build flag and intercept the API.
export const accountsEnabled = import.meta.env.VITE_RETWIN_ACCOUNTS === '1'

export function accountReturn() {
  if (!accountsEnabled) return
  const status = new URL(location.href).searchParams.get('account')
  if (!status || !/^(signed-in|linked|unpaid|verify|original|mismatch|canceled|error)$/.test(status)) return
  let layout: string | null = null
  try { layout = sessionStorage.getItem('retwin.returnLayout') } catch { /* Use the latest session. */ }
  return { status, layout }
}

export function accountRequest(path: string, init: RequestInit = {}, csrf?: string) {
  const headers = new Headers(init.headers)
  headers.set('X-Retwin', '1')
  if (csrf) headers.set('X-CSRF-Token', csrf)
  return fetch(origin + path, {
    ...init, credentials: 'include', cache: 'no-store', redirect: 'error', headers, referrerPolicy: 'no-referrer',
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(12000),
  })
}

export function leaveForAuth(url: string, layout?: string) {
  const target = new URL(url)
  if (target.origin !== issuer || !['/authorize', '/v2/logout'].includes(target.pathname)) throw Error()
  try {
    if (layout) sessionStorage.setItem('retwin.returnLayout', layout)
    else sessionStorage.removeItem('retwin.returnLayout')
  } catch { /* Use the latest session. */ }
  location.assign(target.href)
}
