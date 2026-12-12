import { expect, it } from 'vitest'
import { fieldPurchase } from '../../fulfillment/checkout'

const config = { live: false, price: 'price_field', link: 'plink_field', product: 'prod_retwin' }
const event = { type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_test_example' } } }
const item = { quantity: 1, price: { id: config.price, product: config.product } }
const session = { id: event.data.object.id, mode: 'payment', status: 'complete', payment_status: 'paid', livemode: false,
  payment_link: config.link, currency: 'usd', amount_total: 9900, customer_details: { email: 'test@example.invalid' }, line_items: { has_more: false, data: [item] } }

it('assigns a paid Retwin order one stable fulfillment ID across retries and delayed success', () => {
  const order = fieldPurchase(event, session, config)
  expect(order).toMatchObject({ id: 'retwin:test:cs_test_example', scope: 'retwin.field.v1' })
  expect(fieldPurchase({ ...event, type: 'checkout.session.async_payment_succeeded' }, session, config)).toEqual(order)
  expect(fieldPurchase(event, { ...session, payment_link: { id: config.link },
    line_items: { has_more: false, data: [{ quantity: 1, price: { id: config.price, product: { id: config.product } } }] },
  }, config)).toEqual(order)
})
it('ignores other products, modes, links, prices, unpaid, incomplete, mismatched or mixed orders', () => {
  for (const patch of [
    { payment_link: 'plink_dmosh' }, { payment_status: 'unpaid' }, { amount_total: 0 }, { mode: 'subscription' },
    { currency: 'eur' }, { amount_total: 100 }, { amount_total: 9901 }, { amount_total: null },
    { line_items: { has_more: false, data: [{ ...item, quantity: 2 }] } },
    { id: 'another' }, { status: 'open' }, { livemode: true }, { line_items: undefined },
    { line_items: { has_more: true, data: [item] } }, { line_items: { has_more: false, data: [item, item] } },
    ...[{ product: 'prod_dmosh' }, { id: 'price_other' }].map((p) =>
      ({ line_items: { has_more: false, data: [{ ...item, price: { ...item.price, ...p } }] } })),
  ]) expect(fieldPurchase(event, { ...session, ...patch }, config)).toBeNull()
  expect(fieldPurchase({ ...event, livemode: true }, session, config)).toBeNull()
  expect(fieldPurchase({ ...event, type: 'checkout.session.expired' }, session, config)).toBeNull()
  expect(() => fieldPurchase(event, { ...session, customer_details: null }, config)).toThrow(/delivery address/)
})
