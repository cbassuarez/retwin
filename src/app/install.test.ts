import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createInstallStore, isStandalone, useInstall, useStandalone } from './install'

const iphone = 'iPhone OS 18_4 like Mac OS X Version/18.4 Mobile/15E148 Safari/604.1'
const mac = 'Macintosh; Intel Mac OS X 10_15_7 Version/17.5 Safari/605.1.15'
const android = 'Android 12; Mobile Chrome/130.0.0.0 Mobile Safari/537.36'
const desktop = 'X11; Linux x86_64 Chrome/130.0.0.0 Safari/537.36'

function browser(userAgent = desktop, overrides = {}) {
  const display = Object.assign(new EventTarget(), { matches: false })
  const fullscreen = Object.assign(new EventTarget(), { matches: false })
  const tab = new EventTarget()
  const storage = new Map<string, string>()
  const host = Object.assign(tab, {
    isSecureContext: true, top: tab, location: new URL('https://retwin.app/'),
    navigator: { userAgent, maxTouchPoints: 0, platform: '' },
    sessionStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    matchMedia: (media: string) => media === '(display-mode: fullscreen)' ? fullscreen : display,
  }, overrides) as unknown as Window
  const store = createInstallStore(host)
  function offer(prompt = vi.fn(), userChoice?: Promise<{ outcome: string }>) {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice })
    host.dispatchEvent(event)
    return event
  }
  return { host, display, fullscreen, store, offer }
}

describe('install and standalone lifecycle', () => {
  it('prerenders the normal public page without an install action', () => {
    function State() {
      return useInstall().mode + ' ' + useStandalone()
    }
    expect(renderToStaticMarkup(createElement(State))).toBe('hidden false')
    expect(isStandalone()).toBe(false)
  })

  it('offers the appropriate manual route, including desktop-mode iPad', () => {
    expect(browser(iphone).store.mode()).toBe('ios')
    expect(browser(mac, { navigator: { userAgent: mac, maxTouchPoints: 5, platform: 'MacIntel' } }).store.mode()).toBe('ios')
    expect(browser(mac).store.mode()).toBe('mac')
    expect(browser(mac.replace('17.5', '16.4')).store.mode()).toBe('hidden')
    expect(browser(android).store.mode()).toBe('android')
    expect(browser('Android 14; Mobile Firefox/150').store.mode()).toBe('android')
    expect(browser().store.mode()).toBe('hidden')
  })

  it('ignores insecure pages, frames, in-app views and non-web shells', () => {
    for (const { store, offer } of [
      browser(android, { isSecureContext: false }), browser(iphone, { top: {} }),
      browser(android + '; wv)'), browser(iphone + ' Instagram'), browser('iPhone OS 18_4 AppleWebKit Mobile'),
      browser(mac, { location: new URL('file:///index.html') }),
    ]) {
      expect(offer().defaultPrevented).toBe(false)
      expect(store.mode()).toBe('hidden')
    }
  })

  it('captures before any subscriber mounts, invokes on tap, and consumes the event exactly once', async () => {
    const { offer, store } = browser(android)
    const event = offer(vi.fn().mockResolvedValue({ outcome: 'accepted' }))
    expect(event.defaultPrevented).toBe(true)
    expect(store.mode()).toBe('native')
    expect(event.prompt).not.toHaveBeenCalled()
    const result = store.install()
    expect(event.prompt).toHaveBeenCalledOnce()
    expect(store.mode()).toBe('hidden')
    expect(await store.install()).toBe('failed')
    expect(await result).toBe('accepted')
    expect(store.mode()).toBe('hidden')
    expect(event.prompt).toHaveBeenCalledOnce()
  })

  it('respects dismissal in this tab, including legacy userChoice and later events', async () => {
    const { offer, store, host } = browser(android)
    offer(vi.fn(), Promise.resolve({ outcome: 'dismissed' }))
    expect(await store.install()).toBe('dismissed')
    const repeat = offer()
    expect(store.mode()).toBe('hidden')
    expect(repeat.prompt).not.toHaveBeenCalled()
    store.dispose()
    expect(createInstallStore(host).mode()).toBe('hidden')
    expect(browser(android).store.mode()).toBe('android')
  })

  it('drops failed offers but can use a later browser prompt, even with storage blocked', async () => {
    const { store, offer } = browser(android, { sessionStorage: null })
    offer(vi.fn().mockRejectedValue(new Error('expired')))
    expect(await store.install()).toBe('failed')
    expect(store.mode()).toBe('android')
    offer(vi.fn().mockResolvedValue({ outcome: 'accepted' }))
    expect(await store.install()).toBe('accepted')
    expect(store.mode()).toBe('hidden')
  })

  it('retires stale prompts on back navigation or external installation', async () => {
    const { store, host, offer } = browser(android)
    offer()
    host.dispatchEvent(new Event('pagehide'))
    host.dispatchEvent(new Event('pageshow'))
    expect(store.mode()).toBe('android')
    offer()
    host.dispatchEvent(new Event('appinstalled'))
    expect(await store.install()).toBe('failed')
    expect(store.mode()).toBe('hidden')
  })

  it('keeps the previous home when either a tab or an installed window goes fullscreen', () => {
    for (const installed of [false, true]) {
      const { display, fullscreen, store } = browser()
      display.matches = installed
      display.dispatchEvent(new Event('change'))
      fullscreen.matches = true
      display.matches = false
      fullscreen.dispatchEvent(new Event('change'))
      display.dispatchEvent(new Event('change'))
      expect(store.isStandalone()).toBe(installed)
    }
  })

  it('updates display mode while mounted and never offers to install inside the app', () => {
    const apple = browser(iphone, { navigator: { userAgent: iphone, standalone: true } })
    expect(apple.store.isStandalone()).toBe(true)
    expect(apple.store.mode()).toBe('hidden')
    const { display, store, offer } = browser(android)
    offer()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    display.matches = true
    display.dispatchEvent(new Event('change'))
    expect(listener).toHaveBeenCalledOnce()
    expect(store.mode()).toBe('hidden')
    expect(store.isStandalone()).toBe(true)
    offer()
    unsubscribe()
    display.matches = false
    display.dispatchEvent(new Event('change'))
    expect(listener).toHaveBeenCalledOnce()
    expect(store.mode()).toBe('android')
    store.dispose()
    expect(offer().defaultPrevented).toBe(false)
  })
})
