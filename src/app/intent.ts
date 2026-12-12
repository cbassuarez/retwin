import { predictAim, type Sample, type Spot } from '../lib/pointerAim'
import { screenAssets } from './screenAssets'

// Only warm shipped UI. The 3D controls opt in once a scan has already
// loaded Three. File pickers, project data and camera actions stay on click.
type Screen = keyof typeof screenAssets
type Key = Screen | 'home' | 'about'
const selector = '.welcome a[href], button[data-preload]'
const documents = { home: './', about: './about.html' }

function destination(el: Element): Key | undefined {
  if (el.matches(':disabled, [aria-disabled=true], [aria-pressed=true], [download], [target]') || el.closest('[inert]')) return
  if (el instanceof HTMLButtonElement) {
    const key = el.dataset.preload
    if (key && Object.hasOwn(screenAssets, key)) return key as Screen
  }
  if (!(el instanceof HTMLAnchorElement) || el.origin !== location.origin) return
  if (el.getAttribute('href') === '#start') return 'setup'
  // All fragments of a public page share one cache entry. A controlling
  // worker has already installed both pages in its offline shell.
  if (navigator.serviceWorker?.controller || el.search || el.pathname === location.pathname) return
  if (el.href.split('#')[0] === new URL(documents.about, location.href).href) return 'about'
  if (el.href.split('#')[0] === new URL(documents.home, location.href).href && !location.pathname.endsWith('/index.html')) return 'home'
}

function allowed() {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  return !document.hidden && navigator.onLine && !connection?.saveData && !connection?.effectiveType?.includes('2g')
}

// A failed import or preload can poison the browser's module map. On the
// network use disposable low-priority prefetches. Only compile a module
// ahead of time when we can verify the offline shell already has it.
async function hint(file: string) {
  const href = new URL(file, location.href).href
  if (performance.getEntriesByName(href, 'resource').length) return
  const style = file.endsWith('.css')
  const cached = navigator.serviceWorker?.controller && await window.caches?.match(href).catch(() => undefined)
  if (!allowed()) return
  const link = document.createElement('link')
  link.rel = cached?.ok ? (style ? 'preload' : 'modulepreload') : 'prefetch'
  link.as = style ? 'style' : 'script'
  link.crossOrigin = ''
  link.fetchPriority = 'low'
  link.href = href
  document.head.append(link)
}

export function installIntent() {
  const controller = new AbortController()
  const options = { signal: controller.signal, passive: true, capture: true }
  const attempted = new Set<Key>()
  const files: Partial<Record<Screen, string[]>> = JSON.parse(document.getElementById('screen-assets')?.textContent || '{}')
  const hinted = new Set<string>()
  const samples: Sample[] = []
  let frame = 0, timer = 0, hover: EventTarget | null = null

  function warm(key: Key, reason: 'aim' | 'rest' | 'focus' | 'press') {
    if (attempted.has(key) || !allowed()) return
    attempted.add(key)
    performance.mark('retwin:preload:' + reason + ':' + key)
    if (key === 'about' || key === 'home') {
      const link = document.createElement('link')
      link.rel = 'prefetch'
      link.href = documents[key]
      document.head.append(link)
    } else {
      const assets = import.meta.env.DEV ? ['./src/app/' + screenAssets[key] + '.tsx'] : files[key]
      for (const asset of assets ?? []) {
        if (hinted.has(asset)) continue
        hinted.add(asset)
        void hint(asset)
      }
    }
  }

  function direct(target: EventTarget | null, reason: 'press' | 'focus' | 'rest') {
    const el = target instanceof Element && target.closest(selector)
    if (!el || (reason === 'focus' && !el.matches(':focus-visible'))) return
    const key = destination(el)
    if (key) warm(key, reason)
  }

  function targets() {
    const spots: Spot<Key>[] = []
    for (const el of document.querySelectorAll(selector)) {
      const key = destination(el)
      if (!key || attempted.has(key)) continue
      const rect = el.getBoundingClientRect()
      const left = Math.max(0, rect.left), top = Math.max(0, rect.top)
      const right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom)
      if (right <= left || bottom <= top) continue
      // A dialog, sticky rail or scrolling panel may cover this control.
      if (!el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) continue
      spots.push({ key, box: { left, right, top, bottom } })
    }
    return spots
  }

  function reset() {
    samples.length = 0
    hover = null
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    frame = 0
  }

  function check() {
    frame = 0
    const last = samples.at(-1)
    if (!last || !allowed()) return
    const key = predictAim(samples, targets)
    if (key) warm(key, 'aim')
    const el = hover instanceof Element && hover.closest(selector)
    timer = window.setTimeout(() => {
      if (el && el.contains(document.elementFromPoint(last.x, last.y))) direct(el, 'rest')
      // A pause breaks the trajectory. Discard the samples even if the
      // pointer never moves again.
      samples.length = 0
      hover = null
    }, 90)
  }

  window.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' || !e.isPrimary || e.buttons || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !allowed()) return reset()
    clearTimeout(timer)
    hover = e.target
    const batch = e.getCoalescedEvents?.()
    for (const p of batch?.length ? batch : [e]) {
      const last = samples.at(-1)
      if (last && p.timeStamp < last.t) continue
      // Preserve the time window even on high-polling-rate mice.
      if (last && Math.floor(p.timeStamp) === Math.floor(last.t)) samples.pop()
      samples.push({ x: p.clientX, y: p.clientY, t: p.timeStamp })
    }
    while (samples.length && samples[0].t < e.timeStamp - 160) samples.shift()
    if (!frame) frame = requestAnimationFrame(check)
  }, options)
  window.addEventListener('pointerdown', e => {
    reset()
    if (e.isPrimary && !e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) direct(e.target, 'press')
  }, options)
  window.addEventListener('focusin', e => direct(e.target, 'focus'), options)
  window.addEventListener('pointerout', e => { if (!e.relatedTarget) reset() }, options)
  for (const event of ['scroll', 'resize', 'blur', 'pointercancel', 'pagehide', 'hashchange', 'visibilitychange']) {
    window.addEventListener(event, reset, options)
  }
  return () => { reset(); controller.abort() }
}
