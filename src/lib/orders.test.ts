import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { openOrders } from '../../fulfillment/orders'
import { verifyFieldLicense } from './fieldAccess'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const issuer = { environment: 'test' as const, publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url') }
const order = { id: 'retwin:test:cs_test_example', scope: 'retwin.field.v1', email: 'buyer@example.invalid' }

it('keeps one offline-verifiable test license and one queued delivery across retries and restart', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'retwin-orders-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'orders.sqlite')
  const store = openOrders(path, privateKey)
  try {
    expect(store.record(order)).toBe(true)
    expect(store.record(order)).toBe(false)
  } finally { store.close() }
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o077).toBe(0)

  const reader = new DatabaseSync(path, { readOnly: true })
  onTestFinished(() => reader.close())
  const rows = reader.prepare('SELECT * FROM orders')
  const result = rows.all()
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ order_id: order.id, email: order.email, delivery: 'queued' })
  const code = String(result[0].code)
  const license = await verifyFieldLicense(code, issuer)
  expect(license).not.toBeNull()
  expect(await verifyFieldLicense(code, { ...issuer, environment: 'live' })).toBeNull()
  const claims = JSON.parse(Buffer.from(code.split('.')[0], 'base64url').toString())
  expect(claims).toEqual({ scope: order.scope, environment: 'test', operatorId: license!.operatorId, licenseId: license!.licenseId })
  expect(JSON.stringify(claims)).not.toMatch(/buyer|example|cs_test/)

  const reopened = openOrders(path, privateKey)
  try {
    expect(reopened.record({ ...order, email: 'other@example.invalid' })).toBe(false)
    expect(rows.all()).toEqual(result)
    expect(reopened.record({ ...order, id: order.id + '2' })).toBe(true)
    expect(rows.all()).toHaveLength(2)
  } finally { reopened.close() }
})

it('rejects wrong keys, foreign scopes, non-test sessions and invalid delivery addresses', () => {
  expect(() => openOrders(':memory:', publicKey)).toThrow(/signing key/)
  expect(() => openOrders(':memory:', generateKeyPairSync('x25519').privateKey)).toThrow(/signing key/)
  const store = openOrders(':memory:', privateKey)
  try {
    for (const patch of [
      { id: 'retwin:live:cs_live_example' }, { id: 'retwin:test:cs_live_example' }, { id: 'retwin:test:cs_test_' },
      { scope: 'dmosh' }, { email: '' }, { email: 'no-domain' }, { email: order.email + '\r\nBcc: another@example.invalid' },
    ]) expect(() => store.record({ ...order, ...patch })).toThrow(/Invalid Retwin test order/)
    expect(store.record(order)).toBe(true)
  } finally { store.close() }
})
