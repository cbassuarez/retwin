// Pro subscriptions through the App Store, in the retwin iPhone app only
// (native/clip/Shared/Store.swift). The App Clip cannot use in-app purchase.
//
//   page → app   await webkit.messageHandlers.retwinStore.postMessage({ type, … })
//   app → page   the 'retwin-store-changed' event after a purchase, renewal or refund
//
// The app checks the page's origin and verifies each transaction with StoreKit.
// The page only shows what the app reports.

export type StorePeriod = 'month' | 'year'
export type StorePlan = { id: string; name: string; description: string; price: string; period: StorePeriod }
export type StoreStatus = { pro: boolean; product?: string; expires?: number; willRenew?: boolean }
export type PurchaseResult = 'purchased' | 'pending' | 'cancelled' | 'failed'

type Handler = { postMessage(message: unknown): Promise<unknown> }
export type StoreHost = {
  __retwinNative?: { store?: unknown }
  webkit?: { messageHandlers?: { retwinStore?: Handler } }
}

const changedEvent = 'retwin-store-changed'
const host = () => globalThis as StoreHost

/** The iPhone app, with a build that sells Pro. Not the App Clip, not a browser. */
export function storeKit(h: StoreHost = host()) {
  return h.__retwinNative?.store === true && !!h.webkit?.messageHandlers?.retwinStore
}

async function call(message: Record<string, unknown>, h: StoreHost = host()) {
  const handler = h.webkit?.messageHandlers?.retwinStore
  if (!storeKit(h) || !handler) throw new Error('The App Store is not available here.')
  return handler.postMessage(message)
}

const text = (value: unknown, max = 200) => typeof value === 'string' && value.length <= max ? value : undefined

/** Only the two Pro products, each with its period, in the order monthly then yearly. */
export function readPlans(reply: unknown): StorePlan[] {
  if (!Array.isArray(reply)) return []
  const plans: StorePlan[] = []
  for (const item of reply) {
    const id = text(item?.id), name = text(item?.name), price = text(item?.price, 40)
    const period = item?.period === 'month' || item?.period === 'year' ? item.period as StorePeriod : undefined
    if (id && /^app\.retwin\.pro\.(monthly|yearly)$/.test(id) && name && price && period)
      plans.push({ id, name, price, period, description: text(item?.description) ?? '' })
  }
  return plans.sort((a, b) => (a.period === 'month' ? 0 : 1) - (b.period === 'month' ? 0 : 1))
}

export function readStatus(reply: unknown): StoreStatus {
  const r = reply as Record<string, unknown> | null
  if (!r || r.pro !== true) return { pro: false }
  const expires = typeof r.expires === 'number' && Number.isFinite(r.expires) ? r.expires : undefined
  return {
    pro: true, product: text(r.product), expires,
    willRenew: typeof r.willRenew === 'boolean' ? r.willRenew : undefined,
  }
}

export async function storePlans(h?: StoreHost) { return readPlans(await call({ type: 'products' }, h)) }
export async function storeStatus(h?: StoreHost) { return readStatus(await call({ type: 'status' }, h)) }

export async function buy(id: string, h?: StoreHost): Promise<PurchaseResult> {
  const reply = await call({ type: 'buy', id }, h)
  return reply === 'purchased' || reply === 'pending' || reply === 'cancelled' ? reply : 'failed'
}

/** Asks the App Store for this Apple Account's purchases again. */
export async function restore(h?: StoreHost) { return readStatus(await call({ type: 'restore' }, h)) }

/** Apple's own subscription sheet: change plan or cancel. */
export async function manage(h?: StoreHost) { await call({ type: 'manage' }, h) }

export function onStoreChange(listener: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(changedEvent, listener)
  return () => window.removeEventListener(changedEvent, listener)
}
