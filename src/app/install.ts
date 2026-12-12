import { useSyncExternalStore } from 'react'

export type InstallMode = 'native' | 'ios' | 'android' | 'mac' | 'hidden'
type Choice = { outcome: 'accepted' | 'dismissed' }
type InstallEvent = Event & {
  prompt(): Promise<Choice | void>
  userChoice?: Promise<Choice>
}

// Web views may expose a Share action without an installation target.
// Unrecognized desktop browsers can still supply a native prompt.
function instructions(nav: Navigator): InstallMode | undefined {
  const ua = nav.userAgent
  if (/\bwv\b|FBAN|FBAV|Instagram|MicroMessenger|Line\/|GSA\/|Electron\//i.test(ua)) return
  if (/iPhone|iPad|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)) {
    return /Safari\/|CriOS\/|FxiOS\/|EdgiOS\//.test(ua) ? 'ios' : undefined
  }
  if (/Android/.test(ua) && /Chrome\/|Firefox\//.test(ua)) return 'android'
  // Safari masks the macOS version. The guide specifies Sonoma or newer.
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome\/|Chromium\//.test(ua) &&
      Number(ua.match(/Version\/(\d+)/)?.[1]) >= 17) return 'mac'
  return 'hidden'
}

const sessionKey = 'retwin.install.closed'

export function createInstallStore(host?: Window) {
  // A browser tab can also go fullscreen. Only switch Home for app windows.
  const display = host?.matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)')
  const fullscreen = host?.matchMedia('(display-mode: fullscreen)')
  const nav = host?.navigator
  let appWindow = !!display?.matches
  const isStandalone = () => !!(appWindow || (nav && 'standalone' in nav && nav.standalone))
  const fallback = host?.isSecureContext && host.top === host && /^https?:$/.test(host.location.protocol)
    ? instructions(host.navigator) : undefined
  const browser = fallback ? host : undefined
  const changes = new Set<() => void>()
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let pending: InstallEvent | undefined
  let busy = false
  let closed = false

  function subscribe(listener: () => void) {
    changes.add(listener)
    return () => { changes.delete(listener) }
  }
  function notify() {
    for (const listener of changes) listener()
  }
  function mode(): InstallMode {
    if (closed || busy || isStandalone()) return 'hidden'
    return pending ? 'native' : fallback ?? 'hidden'
  }
  function close() {
    pending = undefined
    closed = true
    // A native dismissal lasts for this tab, including a trip to About.
    // Reading Share instructions on iOS never marks the app as installed.
    try { browser?.sessionStorage.setItem(sessionKey, '1') } catch { /* Storage can be blocked. */ }
    notify()
  }
  function refresh() {
    // Fullscreen temporarily masks the underlying window's display mode.
    if (!fullscreen?.matches) appWindow = !!display?.matches
    try { closed ||= browser?.sessionStorage.getItem(sessionKey) === '1' } catch { /* Use in-memory state. */ }
    if (isStandalone() || closed) pending = undefined
    notify()
  }
  refresh()
  display?.addEventListener('change', refresh, options)
  fullscreen?.addEventListener('change', refresh, options)
  browser?.addEventListener('pageshow', refresh, options)
  browser?.addEventListener('pagehide', () => { pending = undefined }, options)
  browser?.addEventListener('appinstalled', close, options)
  browser?.addEventListener('beforeinstallprompt', event => {
    const offer = event as InstallEvent
    if (typeof offer.prompt !== 'function') return
    event.preventDefault()
    if (closed || busy || isStandalone()) return
    pending = offer
    notify()
  }, options)

  async function install(): Promise<Choice['outcome'] | 'failed'> {
    if (!pending || mode() !== 'native') return 'failed'
    const offer = pending
    pending = undefined
    busy = true
    try {
      // Preserve transient user activation. No work can be awaited before prompt().
      const result = offer.prompt()
      notify()
      const choice = await result ?? await offer.userChoice
      if (!choice) return 'failed'
      close()
      return choice.outcome
    } catch {
      return 'failed'
    } finally {
      busy = false
      notify()
    }
  }

  return { mode, isStandalone, subscribe, install, dispose: () => controller.abort() }
}

// Capture the prompt before React mounts, including during a lazy route.
const store = createInstallStore(typeof window === 'undefined' ? undefined : window)
if (import.meta.hot) import.meta.hot.dispose(store.dispose)

export const isStandalone = store.isStandalone

export function useStandalone() {
  return useSyncExternalStore(store.subscribe, isStandalone, () => false)
}

export function useInstall() {
  const mode = useSyncExternalStore(store.subscribe, store.mode, () => 'hidden' as const)
  return { mode, install: store.install }
}
