import { route } from './publicPages'

// Ordinary document links still work before hydration, in a new tab, and
// without JS. Reuse the mounted planner when moving between public pages.
export function followPages(open: (page: ReturnType<typeof route>) => void) {
  const home = new URL('./', location.href).pathname
  const guide = home + 'about.html'
  let last = location.href
  function navigate(event?: Event) {
    // A fragment jump dispatches popstate synchronously, before React
    // commits a newly opened session. Let hashchange handle it instead.
    if (event?.type === 'popstate' && new URL(last).pathname === location.pathname) return
    if (last === location.href) return
    last = location.href
    const page = location.pathname === guide ? 'about' : 'home'
    document.getElementById('root')!.dataset.page = page
    open(route())
  }
  function follow(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey || !(event.target instanceof Element)) return
    const link = event.target.closest<HTMLAnchorElement>('#root .welcome a[href]')
    if (!link || link.origin !== location.origin || link.hasAttribute('download') || link.target ||
        ![home, guide].includes(link.pathname) || link.pathname === location.pathname ||
        link.getAttribute('href')?.startsWith('#')) return
    event.preventDefault()
    history.pushState(null, '', link.href)
    navigate()
  }
  document.addEventListener('click', follow)
  window.addEventListener('popstate', navigate)
  window.addEventListener('hashchange', navigate)
  return () => {
    document.removeEventListener('click', follow)
    window.removeEventListener('popstate', navigate)
    window.removeEventListener('hashchange', navigate)
  }
}
