// Opt in with `node fulfillment/check-products.mjs` alongside a built ../dmosh.
// Both real Workers run in process. All credentials, buyer data and replies are synthetic.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import dmosh from '../../dmosh/fulfillment/src/worker.mjs'
import { testDb } from '../src/lib/test/fieldDb.ts'
import retwin from './hosted/worker.ts'

// Bundle the browser verifier's extensionless imports in memory, without a dev server.
const { buildSync } = createRequire(import.meta.resolve('vite'))('esbuild')
const { outputFiles } = buildSync({
  entryPoints: [resolve(import.meta.dirname, '../src/lib/fieldAccess.ts')], bundle: true, write: false, format: 'esm',
})
const { verifyFieldLicense } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const desktop = resolve(import.meta.dirname, '../../dmosh')
const licctl = resolve(desktop, 'target/debug', process.platform === 'win32' ? 'licctl.exe' : 'licctl')
const { db, sqlite } = testDb()
const ledger = new DatabaseSync(':memory:')
ledger.exec(readFileSync(resolve(desktop, 'fulfillment/migrations/0001_deliveries.sql'), 'utf8'))

// dmosh uses numbered SQLite parameters. Node binds these by name.
const orders = {
  prepare(sql) {
    const statement = ledger.prepare(sql)
    return { bind(...values) {
      const args = Object.fromEntries(values.map((value, i) => ['?' + (i + 1), value]))
      return { first: async () => statement.get(args), run: async () => statement.run(args) }
    } }
  },
}

const products = ['retwin', 'dmosh']
const sink = 'delivered@resend.dev'
const secret = () => randomBytes(32).toString('base64url')
const fieldKey = generateKeyPairSync('ed25519'), desktopKey = generateKeyPairSync('ed25519')
const credentials = name => ({
  STRIPE_WEBHOOK_SECRET: 'whsec_' + secret(), STRIPE_SECRET_KEY: 'rk_test_fixture' + name,
  RESEND_API_KEY: 'fixture' + name, FROM_EMAIL: name + '@example.test',
})
const env = {
  retwin: {
    ...credentials('retwin'), DB: db, ENVIRONMENT: 'test', ORIGIN: 'https://field.example.test',
    MAIL_MODE: 'test', TEST_RECIPIENT: sink, PRODUCT_ID: 'prod_retwin', PRICE_ID: 'price_retwin', LINK_ID: 'plink_retwin',
    TOKEN_SECRET: secret(), SIGNING_KEY: fieldKey.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
    VERIFY_KEY: fieldKey.publicKey.export({ format: 'jwk' }).x,
  },
  dmosh: {
    ...credentials('dmosh'), ORDERS: orders, STRIPE_MODE: 'test', DMOSH_PRODUCT_ID: 'prod_dmosh',
    DMOSH_PRICE_ID: 'price_dmosh', DMOSH_PAYMENT_LINK_ID: 'plink_dmosh', DOWNLOAD_URL: 'https://desktop.example.test/',
    LICENSE_PRIVATE_KEY: desktopKey.privateKey.export({ format: 'jwk' }).d,
  },
}
function session(product) {
  return {
    object: 'checkout.session', id: 'cs_test_' + product, livemode: false, mode: 'payment', status: 'complete',
    payment_status: 'paid', payment_link: 'plink_' + product, payment_intent: 'pi_' + product, currency: 'usd',
    amount_total: product === 'retwin' ? 9900 : 1900, customer_details: { email: product === 'retwin' ? sink : 'buyer@example.test' },
    line_items: { has_more: false, data: [{ quantity: 1, price: { id: 'price_' + product, product: 'prod_' + product } }] },
  }
}

const mail = { retwin: [], dmosh: [] }
let unexpected = 0
async function provider(url, options) {
  const headers = new Headers(options.headers)
  const authorized = key => products.find(name => headers.get('Authorization') === 'Bearer ' + env[name][key])
  const sender = authorized('RESEND_API_KEY')
  if (sender && url === 'https://api.resend.com/emails' && options.method === 'POST') {
    mail[sender].push(JSON.parse(options.body))
    return Response.json({ id: 'receipt-' + sender + mail[sender].length })
  }
  const reader = authorized('STRIPE_SECRET_KEY')
  if (reader && url === 'https://api.stripe.com/v1/checkout/sessions/cs_test_' + reader + '?expand[]=line_items')
    return Response.json(session(reader))
  if (reader === 'retwin' && url === 'https://api.stripe.com/v1/payment_intents/pi_retwin?expand[]=latest_charge')
    return Response.json({
      object: 'payment_intent', id: 'pi_retwin', livemode: false, status: 'succeeded', currency: 'usd', amount_received: 9900,
      latest_charge: { object: 'charge', id: 'ch_retwin', payment_intent: 'pi_retwin', livemode: false,
        amount_captured: 9900, currency: 'usd', paid: true, amount_refunded: 0, disputed: false },
    })
  if (reader === 'retwin' && url === 'https://api.stripe.com/v1/refunds?payment_intent=pi_retwin&limit=100')
    return Response.json({ object: 'list', data: [], has_more: false })
  unexpected++
  throw Error('Unexpected request, including any cross-product lookup')
}

async function field(path, body, headers) {
  const tasks = []
  const request = new Request(env.retwin.ORIGIN + path, { method: 'POST', body, headers })
  const response = await retwin.fetch(request, env.retwin, { waitUntil: task => tasks.push(task) })
  await Promise.all(tasks)
  return response
}

async function webhook(product, destination, delayed = false, signer = destination) {
  const event = {
    object: 'event', id: 'evt_' + product + (delayed ? 'late' : ''), livemode: false, data: { object: session(product) },
    type: delayed ? 'checkout.session.async_payment_succeeded' : 'checkout.session.completed',
  }
  const body = JSON.stringify(event), time = Math.floor(Date.now() / 1000)
  const mac = createHmac('sha256', env[signer].STRIPE_WEBHOOK_SECRET).update(time + '.' + body).digest('hex')
  const headers = { 'stripe-signature': 't=' + time + ',v1=' + mac, 'content-type': 'application/json' }
  const result = destination === 'retwin' ? await field('/stripe', body, headers) :
    await dmosh.fetch(new Request('https://desktop.example.test/', { method: 'POST', body, headers }), env.dmosh)
  assert.equal(result.status, signer === destination ? 200 : 400, product + ' to ' + destination)
  if (product !== destination) assert.equal((await result.text()).toLowerCase(), 'ignored')
}

function bothProducts(delayed = false) {
  return Promise.all(products.flatMap(product => products.map(to => webhook(product, to, delayed))))
}

async function licenses() {
  const claim = (index, fields) => {
    const token = mail.retwin[index].text.match(/\/claim#([\w.-]+)/)?.[1]
    assert.ok(token, 'Missing Retwin claim link')
    return field('/claim', JSON.stringify({ token, ...fields }), { 'Content-Type': 'application/json', Origin: env.retwin.ORIGIN })
  }
  assert.equal((await claim(0, { email: sink })).status, 200)
  const { code } = await (await claim(1)).json()
  assert.ok(code && mail.retwin.length === 3 && mail.retwin[2].text.includes(code))
  const desktopCode = mail.dmosh[0].html.match(/<pre[^>]*>([^<]+)<\/pre>/)?.[1]
  assert.ok(desktopCode && mail.dmosh.length === 1)
  assert.equal(Buffer.from(desktopCode.split('.')[0], 'base64url').toString(), session('dmosh').customer_details.email)
  const issuer = { environment: 'test', publicKey: Buffer.from(env.retwin.VERIFY_KEY, 'base64url') }
  assert.ok(await verifyFieldLicense(code, issuer))
  assert.equal(await verifyFieldLicense(desktopCode, issuer), null)
  const key = desktopKey.publicKey.export({ format: 'jwk' }).x
  const verify = value => spawnSync(licctl, ['verify', key, value], { encoding: 'utf8', env: {} })
  const own = verify(desktopCode), other = verify(code)
  assert.ok(own.status === 0 && own.stdout.trim() === 'valid', 'Build licctl with cargo build -p licctl in ../dmosh')
  assert.ok(other.status !== 0 && /invalid/i.test(other.stderr + other.stdout))
}

const originalFetch = globalThis.fetch
try {
  globalThis.fetch = provider
  await webhook('retwin', 'retwin', false, 'dmosh')
  await webhook('dmosh', 'dmosh', false, 'retwin')
  // Original, two sequential replays, two concurrent replays, then delayed success.
  for (let i = 0; i < 3; i++) await bothProducts()
  await Promise.all([bothProducts(), bothProducts()])
  await bothProducts(true)
  assert.deepEqual(sqlite.prepare('SELECT id FROM orders').all().map(row => row.id), ['retwin:test:cs_test_retwin'])
  assert.deepEqual(ledger.prepare('SELECT order_id FROM dmosh_deliveries').all().map(row => row.order_id), ['dmosh/test/cs_test_dmosh'])
  assert.equal(sqlite.prepare('SELECT status FROM orders').get().status, 'paid')
  assert.ok(ledger.prepare('SELECT sent_at FROM dmosh_deliveries').get().sent_at)
  assert.equal(mail.retwin.length, 1)
  assert.equal(mail.dmosh.length, 1)
  assert.match(mail.retwin[0].subject, /Choose your field operator/)
  assert.match(mail.dmosh[0].subject, /dmosh desktop license key/)
  await licenses()
  assert.equal(unexpected, 0)
  console.log('24 signed deliveries, one order and one purchase email per product. No cross-fulfillment.')
  console.log('Retwin assignment and confirmation passed. Both apps rejected wrong signatures and each other’s license.')
} finally {
  globalThis.fetch = originalFetch
  sqlite.close()
  ledger.close()
}
