// Server-side decision only. Call after webhook signature verification and
// re-fetch the Checkout Session (including line_items) with the account's key.
// This module never grants access from a URL, a browser flag or event metadata.
export type Config = { live: boolean; link: string; price: string; product: string }
type EventRef = { type: string; livemode: boolean; data: { object: { id: string } } }
type Reference = string | { id: string }
const id = (ref: Reference | null) => typeof ref === 'string' ? ref : ref?.id
export type Session = {
  id: string; livemode: boolean; status: string | null; mode: string; payment_status: string
  payment_link: Reference | null; amount_total: number | null; currency: string | null
  amount_subtotal?: number | null
  total_details?: { amount_discount: number; amount_shipping: number | null; amount_tax: number } | null
  customer_details?: { email: string | null } | null
  line_items?: { has_more: boolean; data: {
    quantity: number | null; price: { id: string; product: Reference } | null
  }[] }
}

const subtotal = 9900

// Recheck this same offer when reconciling a later refund. Adaptive Pricing
// reports local presentment separately. Use only Stripe's USD integration amounts.
export function fieldTotal(session: Session, config: Config) {
  if (!config.price || !config.product || !config.link || !session.id) return null
  if (session.livemode !== config.live || id(session.payment_link) !== config.link) return null
  if (session.mode !== 'payment' || session.status !== 'complete' || session.payment_status !== 'paid') return null
  const items = session.line_items
  if (items?.has_more !== false || !Array.isArray(items.data) || items.data.length !== 1) return null
  const item = items.data[0]
  if (item?.quantity !== 1 || item.price?.id !== config.price || id(item.price.product) !== config.product) return null
  if (session.currency !== 'usd' || !Number.isSafeInteger(session.amount_total)) return null
  const details = session.total_details
  // Legacy untaxed sandbox sessions omit the breakdown. Live sessions always need it.
  if (!config.live && session.amount_subtotal == null && !details && session.amount_total === subtotal) return subtotal
  if (session.amount_subtotal !== subtotal || !details || details.amount_discount !== 0 ||
      (details.amount_shipping !== null && details.amount_shipping !== 0) ||
      !Number.isSafeInteger(details.amount_tax) || details.amount_tax < 0 ||
      session.amount_total !== subtotal + details.amount_tax) return null
  return session.amount_total
}

export function fieldPurchase(event: EventRef, session: Session, config: Config) {
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) return null
  if (event.livemode !== config.live || session.id !== event.data.object.id || fieldTotal(session, config) === null) return null
  const email = session.customer_details?.email?.trim()
  if (!email) throw new Error('Paid Retwin session has no delivery address')
  // Commit under a unique DB constraint before delivery. One purchase can produce multiple events.
  return { id: `retwin:${config.live ? 'live' : 'test'}:${session.id}`, scope: 'retwin.field.v1', email }
}
