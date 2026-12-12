import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import Stripe from 'stripe'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Session } from '../../fulfillment/checkout'
import { openOrders } from '../../fulfillment/orders'
import { sandboxWebhook } from '../../fulfillment/webhook'

const secret = 'whsec_local_fixture'
const offer = { live: false, product: 'prod_retwin', price: 'price_field', link: 'plink_field' } as const
const paid: Session = {
  id: 'cs_test_local', livemode: false, mode: 'payment', status: 'complete', payment_status: 'paid',
  amount_total: 9900, currency: 'usd', payment_link: { id: offer.link }, customer_details: { email: 'buyer@example.invalid' },
  line_items: { has_more: false, data: [{ quantity: 1, price: { id: offer.price, product: { id: offer.product } } }] },
}
const snapshot = { ...paid, object: 'checkout.session', customer_details: { email: 'snapshot@example.invalid' } }
const payload = (overrides = {}) => JSON.stringify({
  object: 'event', id: 'evt_completed', type: 'checkout.session.completed', livemode: false, data: { object: snapshot }, ...overrides,
}, null, 2)
const signature = (body: string, timestamp?: number) =>
  Stripe.webhooks.generateTestHeaderString({ payload: body, secret, timestamp })

async function listen() {
  const store = openOrders(':memory:', generateKeyPairSync('ed25519').privateKey)
  const record = vi.fn(store.record)
  const retrieve = vi.fn<(id: string) => Promise<Session>>().mockResolvedValue(paid)
  const server = sandboxWebhook({ secret, offer, record, retrieve })
  onTestFinished(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    store.close()
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing local listener')
  const url = `http://127.0.0.1:${address.port}/stripe`
  async function post(body = payload(), header: string | null = signature(body)) {
    const response = await fetch(url, {
      method: 'POST', body, headers: header ? { 'stripe-signature': header } : {},
    })
    return `${response.status} ${await response.text()}`
  }
  return { post, retrieve, record }
}

it('verifies the original signed bytes and rejects stale or unsigned deliveries before retrieval', async () => {
  const { post, retrieve } = await listen()
  const body = payload()
  expect(await post(body, null)).toBe('400 Invalid webhook')
  expect(await post(body + ' ', signature(body))).toBe('400 Invalid webhook')
  expect(await post(body, signature(body, Math.floor(Date.now() / 1000) - 600))).toBe('400 Invalid webhook')
  expect(await post(' '.repeat(512 * 1024 + 1))).toBe('413 Too large')
  expect(retrieve).not.toHaveBeenCalled()
})

it('does not fetch live, connected-account, irrelevant or malformed session events', async () => {
  const { post, retrieve } = await listen()
  for (const patch of [{ livemode: true }, { account: 'acct_other' }, { type: 'checkout.session.expired' }])
    expect(await post(payload(patch))).toBe('200 Ignored')
  for (const patch of [{ object: 'charge' }, { id: 'cs_live_other' }, { id: 'cs_test_../other' }, { id: [paid.id] }])
    expect(await post(payload({ data: { object: { ...snapshot, ...patch } } }))).toBe('400 Invalid session')
  expect(retrieve).not.toHaveBeenCalled()
})

it('uses the current Stripe session for eligibility and recipient, then deduplicates concurrent and delayed success', async () => {
  const { post, retrieve, record } = await listen()
  for (const patch of [{ payment_link: 'plink_dmosh' }, { amount_total: 99 }, { payment_status: 'unpaid' }]) {
    retrieve.mockResolvedValueOnce({ ...paid, ...patch })
    expect(await post()).toBe('200 Ignored')
  }
  expect(record).not.toHaveBeenCalled()
  const delayed = payload({ id: 'evt_delayed', type: 'checkout.session.async_payment_succeeded' })
  expect((await Promise.all([post(delayed), post(delayed), post()])).sort())
    .toEqual(['200 Duplicate', '200 Duplicate', '200 Queued'])
  expect(retrieve).toHaveBeenCalledWith(paid.id)
  expect(record).toHaveBeenCalledWith({ id: 'retwin:test:' + paid.id, scope: 'retwin.field.v1', email: 'buyer@example.invalid' })
})

it('requests a retry without disclosing Stripe or storage errors and accepts the next good attempt', async () => {
  const { post, retrieve, record } = await listen()
  retrieve.mockRejectedValueOnce(new Error(secret))
    .mockResolvedValueOnce({ ...paid, line_items: undefined })
    .mockResolvedValueOnce({ ...paid, id: 'cs_test_unrelated' })
  record.mockImplementationOnce(() => { throw new Error('buyer@example.invalid') })
  for (let i = 0; i < 4; i++) expect(await post()).toBe('503 Retry later')
  expect(await post()).toBe('200 Queued')
})
