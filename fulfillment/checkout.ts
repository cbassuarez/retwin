// Server-side decision only. Call after webhook signature verification and
// re-fetch the Checkout Session (including line_items) with the account's key.
// This module never grants access from a URL, a browser flag or event metadata.
type Config = { live: boolean; link: string; price: string; product: string }
type EventRef = { type: string; livemode: boolean; data: { object: { id: string } } }
type Session = {
  id: string; livemode: boolean; status: string | null; mode: string; payment_status: string
  payment_link: string | null; amount_total: number | null
  customer_details?: { email: string | null } | null
  line_items?: { has_more: boolean; data: {
    quantity: number | null; price: { id: string; product: string } | null
  }[] }
}

export function fieldPurchase(event: EventRef, session: Session, config: Config) {
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) return null
  if (!config.price || !config.product || !config.link || !session.id || session.id !== event.data.object.id) return null
  if (event.livemode !== config.live || session.livemode !== config.live || session.payment_link !== config.link) return null
  if (session.mode !== 'payment' || session.status !== 'complete' || session.payment_status !== 'paid' || !(Number(session.amount_total) > 0)) return null
  const items = session.line_items
  if (!items || items.has_more || items.data.length !== 1) return null
  const item = items.data[0]
  if (item.quantity !== 1 || item.price?.id !== config.price || item.price.product !== config.product) return null
  const email = session.customer_details?.email?.trim()
  if (!email) throw new Error('Paid Retwin session has no delivery address')
  // Commit under a unique DB constraint before delivery. One purchase can produce multiple events.
  return { id: `retwin:${config.live ? 'live' : 'test'}:${session.id}`, scope: 'retwin.field.v1', email }
}
