import { createServer } from 'node:http'
import Stripe from 'stripe'
import { fieldPurchase, type Config, type Session } from './checkout.ts'

export const events = ['checkout.session.completed', 'checkout.session.async_payment_succeeded']
type Dependencies = {
  secret: string
  offer: Config & { live: false }
  retrieve: (id: string) => Promise<Session>
  record: (order: NonNullable<ReturnType<typeof fieldPurchase>>) => boolean
}

// Local Stripe CLI forwarding only. Keep both event data and license codes out of logs.
export function sandboxWebhook({ secret, offer, retrieve, record }: Dependencies) {
  if (!secret.startsWith('whsec_') || secret.length <= 6 || offer.live !== false ||
      !offer.product || !offer.price || !offer.link) throw new Error('Missing Stripe sandbox configuration')
  return createServer(async (req, res) => {
    const finish = (status: number, result: string) => res.writeHead(status).end(result)
    if (req.url !== '/stripe' || req.method !== 'POST') return finish(404, 'Not found')
    let event: Stripe.Event
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 512 * 1024) return finish(413, 'Too large')
        chunks.push(chunk)
      }
      event = Stripe.webhooks.constructEvent(Buffer.concat(chunks), req.headers['stripe-signature'] ?? '', secret)
    } catch {
      return finish(400, 'Invalid webhook')
    }
    if (event?.livemode !== false || event.account || !events.includes(event.type)) return finish(200, 'Ignored')
    const ref = event.data?.object
    if (ref?.object !== 'checkout.session' || typeof ref.id !== 'string' || !/^cs_test_[A-Za-z0-9_-]+$/.test(ref.id))
      return finish(400, 'Invalid session')
    try {
      // The snapshot identifies the session. Only the current Stripe response decides fulfillment.
      const session = await retrieve(ref.id)
      if (!session.line_items || session.id !== ref.id) throw new Error('Incomplete Stripe response')
      const order = fieldPurchase({ type: event.type, livemode: false, data: { object: ref } }, session, offer)
      if (!order) return finish(200, 'Ignored')
      return finish(200, record(order) ? 'Queued' : 'Duplicate')
    } catch {
      return finish(503, 'Retry later')
    }
  })
}
