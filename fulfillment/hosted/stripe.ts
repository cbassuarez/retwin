import { payload } from './body.ts'
import Stripe from 'stripe'
import { fieldPurchase, type Session } from '../checkout.ts'
import type { Env, Order, Statement } from './types.ts'

type Job = { id: string; type: string; ref: string; attempts: number }
type Ref = string | { id: string } | null
const id = (value: Ref) => typeof value === 'string' ? value : value?.id
const valid = (value: unknown, prefix: string): value is string =>
  typeof value === 'string' && value.startsWith(prefix) && /^[a-zA-Z0-9_-]{1,220}$/.test(value.slice(prefix.length))
const configured = (env: Env) => ['test', 'live'].includes(env.ENVIRONMENT) &&
  valid(env.STRIPE_SECRET_KEY, 'rk_' + env.ENVIRONMENT + '_') && valid(env.STRIPE_WEBHOOK_SECRET, 'whsec_') &&
  valid(env.LINK_ID, 'plink_') && valid(env.PRICE_ID, 'price_') && valid(env.PRODUCT_ID, 'prod_')
const seconds = () => Math.floor(Date.now() / 1000)

export async function receiveStripe(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (!configured(env)) return new Response('Unavailable', { status: 503 })
  const ignored = () => new Response('Ignored')
  const invalid = () => new Response('Invalid webhook', { status: 400 })
  let event: Stripe.Event
  try {
    const raw = await payload(req, 512 * 1024)
    if (!raw) return new Response('Too large', { status: 413 })
    event = await Stripe.webhooks.constructEventAsync(raw, req.headers.get('stripe-signature') ?? '',
      env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider())
  } catch {
    return invalid()
  }
  if (event?.object !== 'event' || !valid(event.id, 'evt_') || !event.data?.object) return invalid()
  if (event.account != null || event.context != null || event.livemode !== (env.ENVIRONMENT === 'live')) return ignored()

  const object = event.data.object
  let ref: string | undefined
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (object.object !== 'checkout.session' || object.livemode !== event.livemode ||
          !valid(object.id, 'cs_' + env.ENVIRONMENT + '_')) return invalid()
      if (id(object.payment_link) !== env.LINK_ID) return ignored()
      ref = object.id
      break
    case 'refund.created':
    case 'refund.updated':
    case 'refund.failed':
      // Stripe Refund snapshots have no livemode field.
      if (object.object !== 'refund') return invalid()
      ref = id(object.payment_intent)
      break
    case 'charge.refunded':
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
      if ((object.object !== 'charge' && object.object !== 'dispute') ||
          (event.type === 'charge.refunded') !== (object.object === 'charge') || object.livemode !== event.livemode)
        return invalid()
      ref = id(object.payment_intent)
      break
    default:
      return ignored()
  }
  const checkout = event.type.startsWith('checkout.')
  if (!ref || (!checkout && !valid(ref, 'pi_'))) return ignored()
  const now = seconds()
  try {
    // Unrelated account payments never enter this inbox. If a refund beats the
    // order insert, the checkout worker still checks Stripe *after* that insert.
    const jobs = [env.DB.prepare(`INSERT INTO webhook_events (id,type,ref,available_at,created_at,status)
      SELECT ?,?,?,?,?,? WHERE ? OR EXISTS(SELECT 1 FROM orders WHERE payment_intent=?)
      ON CONFLICT(id) DO NOTHING`).bind(event.id, event.type, ref, now, now, checkout ? 'queued' : 'new', Number(checkout), ref)]
    if (!checkout) {
      const status = event.type.startsWith('charge.dispute.') ? 'disputed' : 'hold'
      jobs.push(env.DB.prepare(`UPDATE orders SET status=?,revision=revision+1,updated_at=?
        WHERE payment_intent=? AND status IN ('paid','hold')
          AND EXISTS(SELECT 1 FROM webhook_events WHERE id=? AND ref=? AND status='new')`)
        .bind(status, now, ref, event.id, ref))
      // Only a new notification fences an in-flight read. Replays have no side effects.
      jobs.push(env.DB.prepare("UPDATE webhook_events SET status='queued' WHERE id=? AND status='new'").bind(event.id))
    }
    await env.DB.batch(jobs)
    return new Response('Accepted')
  } catch {
    return new Response('Retry later', { status: 503 })
  }
}

// Only persist our own fixed reasons. Stripe and D1 error bodies may contain private data.
class Retry extends Error {}

async function read<T>(env: Env, path: string): Promise<T> {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': '2026-11-18.endive' },
    redirect: 'manual', signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Retry(path.split('/')[0] + ' HTTP ' + response.status)
  }
  return await response.json() as T
}

// A newly verified buyer starts on hold. An interruption cannot expose a paid
// entitlement before the payment and its refunds have been checked.
async function checkout(env: Env, job: Job, now: number) {
  const live = env.ENVIRONMENT === 'live'
  if (!valid(job.ref, 'cs_' + env.ENVIRONMENT + '_')) throw new Retry('Invalid session')
  const session = await read<Session & { object: string; payment_intent: Ref }>(
    env, 'checkout/sessions/' + job.ref + '?expand[]=line_items')
  if (session.object !== 'checkout.session' || session.id !== job.ref || !session.line_items)
    throw new Retry('Incomplete checkout')
  const order = fieldPurchase({ type: job.type, livemode: live, data: { object: { id: job.ref } } }, session,
    { live, link: env.LINK_ID, price: env.PRICE_ID, product: env.PRODUCT_ID })
  if (!order) return null
  // Discard non-simulator sandbox checkouts before retaining the buyer address.
  if (!live && order.email.toLowerCase() !== 'delivered@resend.dev') return null
  const pi = id(session.payment_intent)
  if (!valid(pi, 'pi_') || !/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+$/.test(order.email))
    throw new Retry('Incomplete order')
  await env.DB.prepare(`INSERT INTO orders (id,payment_intent,buyer_email,status,license_id,operator_id,created_at,updated_at)
    VALUES (?,?,?,'hold',?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(order.id, pi, order.email.toLowerCase(), crypto.randomUUID(), crypto.randomUUID(), now, now).run()
  return pi
}

async function paymentStatus(env: Env, order: Order, job: Job): Promise<Order['status']> {
  const pi = order.payment_intent
  if (!valid(pi, 'pi_')) throw new Retry('Invalid payment')
  const intent = await read<Stripe.PaymentIntent>(env, 'payment_intents/' + pi + '?expand[]=latest_charge')
  const charge = intent.latest_charge
  if (intent.object !== 'payment_intent' || intent.id !== pi || intent.livemode !== (env.ENVIRONMENT === 'live') ||
      intent.status !== 'succeeded' || intent.currency !== 'usd' || intent.amount_received !== 9900 ||
      !charge || typeof charge === 'string' || charge.object !== 'charge' || charge.livemode !== intent.livemode ||
      id(charge.payment_intent) !== pi || charge.paid !== true || charge.amount_captured !== intent.amount_received ||
      charge.currency !== intent.currency || typeof charge.disputed !== 'boolean') throw new Retry('Unconfirmed payment')

  const refunds = await read<Stripe.ApiList<Stripe.Refund>>(env, 'refunds?payment_intent=' + pi + '&limit=100')
  if (!Array.isArray(refunds.data) || refunds.has_more !== false ||
      (!refunds.data.length && (job.type.startsWith('refund.') || job.type === 'charge.refunded')))
    throw new Retry('Incomplete refunds')
  let returned = 0, pending = false
  const seen = new Set<string>()
  for (const refund of refunds.data) {
    if (!valid(refund.id, 're_') || seen.has(refund.id) || id(refund.payment_intent) !== pi ||
        id(refund.charge) !== charge.id || refund.currency !== intent.currency ||
        !Number.isSafeInteger(refund.amount) || refund.amount <= 0) throw new Retry('Invalid refund')
    seen.add(refund.id)
    if (refund.status === 'succeeded') returned += refund.amount
    else if (refund.status !== 'failed' && refund.status !== 'canceled') pending = true
  }
  if (returned > intent.amount_received || (!pending && charge.amount_refunded !== returned))
    throw new Retry('Inconsistent refund totals')
  if (returned === intent.amount_received) return 'refunded'
  if (charge.disputed || order.status === 'disputed') return 'disputed'
  return pending || returned > 0 ? 'hold' : 'paid'
}

async function reconcile(env: Env, job: Job, now: number) {
  const pi = job.type.startsWith('checkout.') ? await checkout(env, job, now) : job.ref
  if (!pi) return
  const db = env.DB
  const order = await db.prepare('SELECT * FROM orders WHERE payment_intent=?').bind(pi).first<Order>()
  if (!order || order.status === 'refunded') return
  const status = await paymentStatus(env, order, job)
  // A second checkout event may overtake an earlier failed refund lookup.
  // Only reconciliation of that payment can lift its hold.
  if (status === 'paid' && job.type.startsWith('checkout.') && order.status === 'hold' &&
      await db.prepare("SELECT 1 FROM webhook_events WHERE ref=? AND status!='done' LIMIT 1").bind(pi).first()) return
  // Fence both a newer lease and new refund/dispute notifications that arrived
  // while Stripe requests were in flight. A stale read must never restore access.
  const updates: Statement[] = [db.prepare(`UPDATE orders SET status=?,revision=revision+1,updated_at=?
    WHERE id=? AND revision=? AND status!='refunded' AND EXISTS(
      SELECT 1 FROM webhook_events WHERE id=? AND attempts=? AND status='processing')`)
    .bind(status, now, order.id, order.revision, job.id, job.attempts)]
  if (status === 'paid') {
    const token = crypto.randomUUID()
    updates.push(
      db.prepare(`INSERT INTO tokens (id,order_id,kind,email,expires_at)
        SELECT ?,id,'assign',buyer_email,? FROM orders WHERE id=? AND status='paid' AND operator_email IS NULL
        AND NOT EXISTS(SELECT 1 FROM tokens WHERE order_id=? AND kind='assign')`)
        .bind(token, now + 86400, order.id, order.id),
      db.prepare(`INSERT INTO outbox (id,order_id,kind,token_id,email,available_at,created_at)
        SELECT id,order_id,kind,id,email,?,? FROM tokens WHERE id=?`).bind(now, now, token),
    )
  } else if (status === 'refunded') {
    const refunded = "order_id=? AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='refunded')"
    updates.push(
      db.prepare(`UPDATE tokens SET used_at=? WHERE used_at IS NULL AND ${refunded}`).bind(now, order.id, order.id),
      db.prepare(`UPDATE outbox SET status='canceled' WHERE status!='sent' AND ${refunded}`).bind(order.id, order.id),
    )
  }
  const [update] = await db.batch(updates)
  if (!update.meta.changes) throw new Retry('Order changed')
}

export async function processStripe(env: Env, now = seconds()): Promise<void> {
  if (!configured(env)) return
  const started = seconds()
  const due = "status IN ('queued','processing') AND available_at<=?"
  const jobs = await env.DB.prepare(`SELECT id,type,ref,attempts FROM webhook_events WHERE ${due}
    ORDER BY available_at,id LIMIT 5`).bind(now).all<Job>()
  for (const job of jobs.results) {
    const time = now + seconds() - started
    const claim = await env.DB.prepare(`UPDATE webhook_events SET status='processing',attempts=attempts+1,available_at=?
      WHERE id=? AND attempts=? AND ${due}`).bind(time + 90, job.id, job.attempts, time).run()
    if (!claim.meta.changes) continue
    const delay = Math.min(3600, 60 * 2 ** job.attempts)
    job.attempts++
    let failure: string | null = null
    try { await reconcile(env, job, time) }
    catch (error) {
      failure = error instanceof Retry ? error.message :
        error instanceof Error && error.message.startsWith('D1_') ? 'Database error' : 'Request failed'
    }
    await env.DB.prepare(`UPDATE webhook_events SET status=?,available_at=?,last_error=?
      WHERE id=? AND attempts=? AND status='processing'`)
      .bind(failure ? 'queued' : 'done', time + delay, failure, job.id, job.attempts).run()
  }
}
