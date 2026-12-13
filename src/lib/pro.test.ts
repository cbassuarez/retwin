import { afterEach, describe, expect, it, vi } from 'vitest'
import { slotAllows, slotDays, slotTakenUntil, takeSlot } from './freeSlot'
import { readPlans, readStatus, storeKit, type StoreHost } from './nativeStore'
import { canUsePro, onProOpen, openPro, proState, refreshPro, resetPro, startPro } from './pro'
import { floorPlanTools, setFloorPlanTools } from './proFeatures'

const day = 24 * 60 * 60 * 1000

function memory() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, data }
}

function app(reply: (message: { type: string }) => unknown): StoreHost {
  return {
    __retwinNative: { store: true },
    webkit: { messageHandlers: { retwinStore: { postMessage: async (m: unknown) => reply(m as { type: string }) } } },
  }
}

afterEach(() => {
  resetPro()
  vi.unstubAllGlobals()
})

describe('the App Store bridge', () => {
  it('exists only in the app build that sells Pro', () => {
    expect(storeKit({})).toBe(false)
    // The App Clip and older app builds have the shell, but no store.
    expect(storeKit({ __retwinNative: {} })).toBe(false)
    expect(storeKit({ __retwinNative: { store: true } })).toBe(false)
    expect(storeKit(app(() => null))).toBe(true)
  })

  it('accepts only the two Pro products, monthly first', () => {
    const plans = readPlans([
      { id: 'app.retwin.pro.yearly', name: 'Pro Yearly', price: '$109.99', period: 'year' },
      { id: 'app.retwin.other', name: 'Other', price: '$1', period: 'month' },
      { id: 'app.retwin.pro.monthly', name: 'Pro Monthly', price: '$9.99', period: 'month', description: 'All Pro tools' },
      { id: 'app.retwin.pro.monthly', name: 'No period', price: '$9.99' },
    ])
    expect(plans.map(p => [p.id, p.price, p.period])).toEqual([
      ['app.retwin.pro.monthly', '$9.99', 'month'],
      ['app.retwin.pro.yearly', '$109.99', 'year'],
    ])
    expect(readPlans('not a list')).toEqual([])
  })

  it('counts only an explicit true as Pro', () => {
    expect(readStatus({ pro: true, product: 'app.retwin.pro.yearly', expires: 5, willRenew: false }))
      .toEqual({ pro: true, product: 'app.retwin.pro.yearly', expires: 5, willRenew: false })
    expect(readStatus({ pro: 'yes' })).toEqual({ pro: false })
    expect(readStatus(null)).toEqual({ pro: false })
  })
})

describe('the Pro check', () => {
  it('gates nothing where Pro is not sold: the web and the App Clip', () => {
    vi.stubGlobal('localStorage', memory())
    startPro({})
    expect(proState().gated).toBe(false)
    expect(canUsePro()).toBe(true)
    expect(openPro('tools')).toBe(false)
    setFloorPlanTools(true)
    expect(floorPlanTools()).toBe(true)
    setFloorPlanTools(false)
  })

  it('in the app, opens the Pro sheet instead of the floor plan tools until Pro is active', async () => {
    vi.stubGlobal('localStorage', memory())
    vi.stubGlobal('window', new EventTarget())
    let pro = false
    const host = app(m => m.type === 'status' ? { pro } : null)
    startPro(host)
    expect(canUsePro()).toBe(false)
    await refreshPro(host)
    expect(proState()).toMatchObject({ gated: true, ready: true, pro: false })

    const opened: string[] = []
    const stop = onProOpen(reason => opened.push(reason))
    setFloorPlanTools(true)
    expect(opened).toEqual(['tools'])
    expect(floorPlanTools()).toBe(false)

    pro = true
    await refreshPro(host)
    expect(canUsePro()).toBe(true)
    setFloorPlanTools(true)
    expect(floorPlanTools()).toBe(true)
    expect(opened).toEqual(['tools'])

    // When the subscription ends, the tools close again.
    pro = false
    await refreshPro(host)
    expect(floorPlanTools()).toBe(false)
    stop()
    setFloorPlanTools(false)
  })

  it('keeps the last answer when the store does not reply', async () => {
    let fail = false
    const host = app(m => {
      if (fail) throw new Error('offline')
      return m.type === 'status' ? { pro: true } : null
    })
    startPro(host)
    await refreshPro(host)
    expect(proState().pro).toBe(true)
    fail = true
    await refreshPro(host)
    expect(proState().pro).toBe(true)
  })
})

describe('the free scan slot', () => {
  const now = Date.UTC(2026, 11, 12)

  it('allows one new scan each 30 days, and the months do not add up', () => {
    const store = memory()
    expect(slotAllows(undefined, now, store)).toBe(true)
    expect(takeSlot('layout-a', now, store)).toBe(true)
    expect(slotAllows(undefined, now + day, store)).toBe(false)
    expect(takeSlot('layout-b', now + day, store)).toBe(false)
    expect(slotTakenUntil(now + day, store)).toBe(now + slotDays * day)
    // The layout that holds the slot saves again without a second slot.
    expect(takeSlot('layout-a', now + day, store)).toBe(true)
    expect(slotTakenUntil(now + day, store)).toBe(now + slotDays * day)

    const free = now + slotDays * day
    expect(slotAllows(undefined, free, store)).toBe(true)
    // Unused time does not add up: after 90 days there is still one slot.
    expect(takeSlot('layout-b', now + 90 * day, store)).toBe(true)
    expect(slotAllows(undefined, now + 90 * day + 1, store)).toBe(false)
  })

  it('cannot be held longer than 30 days by a clock set back', () => {
    const store = memory()
    takeSlot('layout-a', now + 365 * day, store)
    expect(slotTakenUntil(now, store)).toBe(now + slotDays * day)
  })

  it('counts a damaged record as no record', () => {
    const store = memory()
    store.setItem('retwin.pro.slot', '{bad')
    expect(slotAllows(undefined, now, store)).toBe(true)
  })
})
