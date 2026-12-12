import Stripe from 'stripe'
import { expect, it, onTestFinished, vi } from 'vitest'
import { processStripe, receiveStripe } from '../../fulfillment/hosted/stripe'
import type { Env } from '../../fulfillment/hosted/types'
import { testDb } from './test/fieldDb'

const now = 1828000000
function fixture(mode: 'test' | 'live' = 'test') {
  vi.spyOn(Date, 'now').mockReturnValue(now * 1000)
  const { db, sqlite } = testDb()
  onTestFinished(() => { sqlite.close(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const livemode = mode === 'live'
  const amount = livemode ? 10725 : 9900
  const env: Env = {
    DB: db, ENVIRONMENT: mode, ORIGIN: 'https://example.test', APP_ORIGIN: 'https://app.example.test',
    MAIL_MODE: 'off', FROM_EMAIL: '', PRODUCT_ID: 'prod_retwin', PRICE_ID: 'price_field', LINK_ID: 'plink_field',
    STRIPE_SECRET_KEY: 'rk_' + mode + '_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
    TOKEN_SECRET: '', SIGNING_KEY: '', VERIFY_KEY: '',
  }
  const pi = 'pi_own'
  const session = {
    object: 'checkout.session', id: 'cs_' + mode + '_field', livemode, mode: 'payment', status: 'complete',
    payment_status: 'paid', payment_link: { id: env.LINK_ID }, amount_total: amount, currency: 'usd',
    ...(livemode && {
      amount_subtotal: 9900, total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 825 },
      presentment_details: { presentment_currency: 'cad', presentment_amount: 15190 },
    }),
    payment_intent: pi, customer_details: { email: livemode ? 'buyer@example.test' : ' Delivered@Resend.dev ' },
    line_items: { has_more: false, data: [{ quantity: 1, price: { id: env.PRICE_ID, product: { id: env.PRODUCT_ID } } }] },
  }
  const charge = { object: 'charge', id: 'ch_own', livemode, payment_intent: pi, paid: true,
    currency: 'usd', amount_captured: amount, amount_refunded: 0, disputed: false }
  const intent = { object: 'payment_intent', id: pi, livemode, amount_received: amount,
    status: 'succeeded', currency: 'usd', latest_charge: charge }
  const refund = (amount: number, status: string, id = 're_fixture') => ({
    object: 'refund', id, amount, currency: 'usd', status, payment_intent: pi, charge: charge.id,
  })
  const refunds = { data: [] as ReturnType<typeof refund>[], has_more: false }
  const api = vi.fn(async (url: string, _init: RequestInit) => {
    const path = url.replace('https://api.stripe.com/v1/', '')
    if (path === 'checkout/sessions/' + session.id + '?expand[]=line_items') return Response.json(session)
    if (path === 'payment_intents/pi_own?expand[]=latest_charge') return Response.json(intent)
    if (path === 'refunds?payment_intent=pi_own&limit=100') return Response.json(refunds)
    throw new Error('Unexpected request')
  })
  vi.stubGlobal('fetch', api)
  const snapshot = { ...session, customer_details: { email: 'snapshot@example.test' } }
  const purchase = { object: 'event', type: 'checkout.session.completed', livemode, id: 'evt_first', data: { object: snapshot } }
  const notice = (type: string, object: unknown, id = 'evt_update') => ({ id, type, data: { object } })
  function send(patch = {}, tamper = '', timestamp = now) {
    const body = JSON.stringify({ ...purchase, ...patch }, null, 2)
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: env.STRIPE_WEBHOOK_SECRET, timestamp })
    return receiveStripe(new Request('https://example.test/stripe', {
      method: 'POST', body: body + tamper, headers: { 'Stripe-Signature': signature },
    }), env)
  }
  const run = (offset = 0) => processStripe(env, now + offset)
  const rows = (table: string) => sqlite.prepare('SELECT * FROM ' + table).all()
  const status = () => rows('orders')[0]?.status
  return { env, sqlite, session, charge, intent, refunds, refund, api, snapshot, notice, send, run, rows, status }
}

it('verifies raw bytes, account, sandbox, session and link before acknowledging a durable reference', async () => {
  const { api, env, snapshot, send, rows, notice } = fixture()
  expect((await send({}, ' ')).status).toBe(400)
  expect((await send({}, ' '.repeat(512 * 1024))).status).toBe(413)
  expect((await send({}, '', now - 600)).status).toBe(400)
  expect((await send({ data: { object: { ...snapshot, id: 'cs_live_wrong' } } })).status).toBe(400)
  for (const patch of [{ account: 'acct_other' }, { context: 'acct_other' }, { livemode: true },
    { type: 'payment_intent.succeeded' }, { data: { object: { ...snapshot, payment_link: 'plink_dmosh' } } },
    notice('refund.created', { object: 'refund', payment_intent: 'pi_dmosh' })]) expect((await send(patch)).ok).toBe(true)
  expect(rows('webhook_events')).toEqual([])
  await Promise.all([send(), send(), send()])
  expect(rows('webhook_events')).toEqual([{ id: 'evt_first', type: 'checkout.session.completed',
    ref: 'cs_test_field', last_error: null, status: 'queued', attempts: 0, created_at: now, available_at: now }])
  expect(api).not.toHaveBeenCalled()
  vi.spyOn(env.DB, 'batch').mockRejectedValueOnce(new Error('private details'))
  expect((await send()).status).toBe(503)
  for (const key of ['sk_test_full', 'rk_live_wrong']) {
    env.STRIPE_SECRET_KEY = key
    expect((await send()).status).toBe(503)
  }
})

it('uses fresh eligibility and one assignment for concurrent retries and delayed success', async () => {
  const { env, send, run, rows, api, session } = fixture()
  session.payment_status = 'unpaid'
  await send()
  await run()
  expect(rows('orders')).toEqual([])
  session.payment_status = 'paid'
  await send({ id: 'evt_late', type: 'checkout.session.async_payment_succeeded' })
  await send({ id: 'evt_repeat' })
  await Promise.all([run(), run()])
  await run(120)
  expect(rows('webhook_events').every(row => row.status === 'done')).toBe(true)
  expect(rows('orders')).toEqual([expect.objectContaining({
    id: 'retwin:test:cs_test_field', payment_intent: 'pi_own', status: 'paid', buyer_email: 'delivered@resend.dev',
    operator_id: expect.stringMatching(/^[a-f0-9-]{36}$/), license_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
  })])
  const [token] = rows('tokens')
  expect(rows('tokens')).toEqual([expect.objectContaining({ kind: 'assign', expires_at: now + 86400 })])
  expect(rows('outbox')).toEqual([expect.objectContaining({ id: token.id, token_id: token.id, kind: 'assign',
    email: 'delivered@resend.dev', status: 'queued' })])
  for (const [, options] of api.mock.calls) expect(options.headers).toEqual({
    Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': '2026-11-18.endive',
  })
  expect(api.mock.calls.every(([, options]) => options.redirect === 'manual')).toBe(true)
})

it('does not insert buyers for another product, price, link or environment', async () => {
  const { session, send, run, rows, api } = fixture()
  const [item] = session.line_items.data
  const changes = [{ payment_link: 'plink_dmosh' }, { livemode: true }, { amount_total: 1900 },
    { customer_details: { email: 'someone@example.test' } },
    ...[{ product: 'prod_dmosh' }, { id: 'price_dmosh' }].map(price => ({
      line_items: { has_more: false, data: [{ ...item, price: { ...item.price, ...price } }] },
    }))]
  for (const [i, change] of changes.entries()) {
    api.mockResolvedValueOnce(Response.json({ ...session, ...change }))
    await send({ id: 'evt_' + i })
    await run()
  }
  expect(rows('orders')).toEqual([])
  expect(rows('outbox')).toEqual([])
  expect(api).toHaveBeenCalledTimes(changes.length)
})

it('retries a paid mismatch on our own link without creating an order or queuing mail', async () => {
  const { session, send, run, rows } = fixture('live')
  session.amount_total = 9900
  await send()
  await run()
  expect(rows('webhook_events')[0]).toMatchObject({ status: 'queued', last_error: 'Paid checkout mismatch' })
  expect(rows('orders')).toEqual([])
  expect(rows('outbox')).toEqual([])
  session.amount_total = 10725
  await run(60)
  expect(rows('orders')[0]).toMatchObject({ id: 'retwin:live:cs_live_field', status: 'paid', buyer_email: 'buyer@example.test' })
  expect(rows('outbox')).toHaveLength(1)
})

it.each([
  { received: 9900, captured: 9900, currency: 'usd' },
  { received: 10725, captured: 9900, currency: 'usd' },
  { received: 10725, captured: 10725, currency: 'cad' },
  { received: 15190, captured: 15190, currency: 'usd' },
])('holds a mismatched taxed payment $received / $captured / $currency', async ({ received, captured, currency }) => {
  const { intent, charge, send, run, rows, status } = fixture('live')
  intent.amount_received = received
  charge.amount_captured = captured
  charge.currency = currency
  await send()
  await run()
  expect(status()).toBe('hold')
  expect(rows('webhook_events')[0]).toMatchObject({ status: 'queued', last_error: 'Unconfirmed payment' })
  expect(rows('tokens')).toEqual([])
  expect(rows('outbox')).toEqual([])
})

it('revalidates the original taxed session and payment for refunds including the tax', async () => {
  const { session, refund, refunds, charge, send, notice, run, rows, status } = fixture('live')
  await send()
  await run()
  expect(status()).toBe('paid')
  charge.amount_refunded = 9900
  refunds.data = [refund(9900, 'succeeded')]
  await send(notice('refund.created', refunds.data[0]))
  await run()
  expect(status()).toBe('hold')
  expect(rows('webhook_events')[1].status).toBe('done')

  charge.amount_refunded = 10725
  refunds.data.push(refund(825, 'succeeded', 're_tax'))
  await send(notice('charge.refunded', charge, 'evt_full'))
  session.payment_intent = 'pi_other'
  await run()
  expect(status()).toBe('hold')
  expect(rows('webhook_events')[2]).toMatchObject({ status: 'queued', last_error: 'Paid checkout mismatch' })
  session.payment_intent = charge.payment_intent
  await run(60)
  expect(status()).toBe('refunded')
  expect(rows('tokens')[0].used_at).toBe(now + 60)
  expect(rows('outbox')[0].status).toBe('canceled')
})

it('recovers a crashed lease and retries without partially committing paid access or tokens', async () => {
  const { sqlite, api, send, run, rows, status } = fixture()
  await send()
  sqlite.exec("UPDATE webhook_events SET status='processing',available_at=" + (now + 90))
  await run()
  expect(api).not.toHaveBeenCalled()
  api.mockResolvedValueOnce(new Response('private', { status: 500 }))
  await run(90)
  expect(rows('webhook_events')[0]).toMatchObject({
    status: 'queued', available_at: now + 150, last_error: 'checkout HTTP 500',
  })
  sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'busy'); END")
  await run(150)
  expect(status()).toBe('hold')
  expect(rows('tokens')).toEqual([])
  sqlite.exec('DROP TRIGGER fail')
  await run(270)
  expect(status()).toBe('paid')
  expect(rows('webhook_events')[0].last_error).toBeNull()
  expect(rows('outbox')).toHaveLength(1)
})

it('counts successful refunds only, holds partial and pending refunds, and permanently cancels after a full refund', async () => {
  const { refund, refunds, charge, send, notice, run, rows, status } = fixture()
  await send()
  await run()
  const first = refund(4000, 'pending')
  charge.amount_refunded = 4000
  refunds.data = [first, refund(5900, 'failed', 're_failed')]
  await send(notice('refund.created', first))
  expect(status()).toBe('hold')
  await run()
  expect(status()).toBe('hold')
  first.status = 'succeeded'
  await send(notice('refund.updated', first, 'evt_partial'))
  await run()
  expect(status()).toBe('hold')
  charge.amount_refunded = 9900
  refunds.data.push(refund(5900, 'succeeded', 're_success'))
  await send(notice('charge.refunded', charge, 'evt_full'))
  await run()
  expect(status()).toBe('refunded')
  expect(rows('tokens')[0].used_at).toBe(now)
  expect(rows('outbox')[0].status).toBe('canceled')
  refunds.data = []
  charge.amount_refunded = 0
  await send({ id: 'evt_late', type: 'checkout.session.async_payment_succeeded' })
  await run()
  expect(status()).toBe('refunded')
  expect(rows('outbox')).toHaveLength(1)
})

it('checks pre-existing refunds and refuses to issue from incomplete snapshots', async () => {
  const { refund, refunds, charge, send, notice, run, rows, status } = fixture()
  charge.amount_refunded = 9900
  refunds.data = [refund(9900, 'succeeded')]
  await send(notice('refund.created', refunds.data[0]))
  await send()
  refunds.has_more = true
  await run()
  expect(status()).toBe('hold')
  expect(rows('webhook_events')[0].status).toBe('queued')
  refunds.has_more = false
  await run(60)
  expect(status()).toBe('refunded')
  expect(rows('tokens')).toEqual([])
  expect(rows('outbox')).toEqual([])
})

it('fences a stale checkout read when a refund arrives while processing', async () => {
  const { api, session, intent, charge, refund, refunds, send, notice, run, rows, status } = fixture()
  api.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json(intent))
    .mockImplementationOnce(async () => {
      const stale = Response.json(refunds)
      charge.amount_refunded = 9900
      refunds.data = [refund(9900, 'succeeded')]
      await send(notice('charge.refunded', charge))
      await run()
      return stale
    })
  await send()
  await run()
  await run(60)
  expect(status()).toBe('refunded')
  expect(rows('outbox')).toEqual([])
})

it('restores a failed refund but leaves disputes for review despite later checkout events', async () => {
  const { send, notice, run, refund, refunds, rows, status } = fixture()
  await send()
  await run()
  refunds.data = [refund(9900, 'failed')]
  await send(notice('refund.failed', refunds.data[0]))
  await run()
  expect(status()).toBe('paid')
  const dispute = { object: 'dispute', livemode: false, payment_intent: 'pi_own' }
  await send(notice('charge.dispute.created', dispute, 'evt_review'))
  await run()
  await send({ id: 'evt_replay' })
  await run()
  expect(status()).toBe('disputed')
  expect(rows('outbox')).toHaveLength(1)
})

it('keeps a hold when a checkout replay overtakes a refund that is not visible yet', async () => {
  const { send, notice, refund, refunds, run, rows, status } = fixture()
  await send()
  await run()
  const update = notice('refund.created', refund(9900, 'pending'))
  await send(update)
  const revision = rows('orders')[0].revision
  await send(update)
  expect(rows('orders')[0].revision).toBe(revision)
  await run()
  await send({ id: 'evt_delayed', type: 'checkout.session.async_payment_succeeded' })
  await run()
  expect(status()).toBe('hold')
  refunds.data = [refund(9900, 'canceled')]
  await run(60)
  expect(status()).toBe('paid')
  expect(rows('tokens')).toHaveLength(1)
})
