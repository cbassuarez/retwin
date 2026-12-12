// Run on the developer's machine only. The Stripe CLI owns authentication and
// forwards signed snapshots over loopback. No Stripe credentials go into Vite.
import { execFile, spawn } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { openOrders } from './orders.ts'
import { events, sandboxWebhook } from './webhook.ts'

// Non-secret IDs of the dedicated Retwin sandbox. Never fall back to a default account.
const account = 'acct_1UlkLAJcY4lN52jq'
const offer = {
  live: false, product: 'prod_VnL2v4sLW74tJ3', price: 'price_1UlkMCJcY4lN52jq69m2s8Jk',
  link: 'plink_1UlkMYJcY4lN52jq9M4FwyEx',
} as const
const dir = join(homedir(), '.config', 'retwin', 'stripe-test')
const binary = join(homedir(), '.local', 'share', 'retwin', 'bin', 'stripe')
const cli = existsSync(binary) ? binary : 'stripe'
const args = ['--config', join(dir, 'retwin.toml'), '--color', 'off']
const run = promisify(execFile)
async function stripe(...command: string[]) {
  const { stdout } = await run(cli, [...args, ...command], { timeout: 10000 })
  return stdout.trim()
}

class SetupError extends Error {}

async function listen() {
  if (process.env.STRIPE_API_KEY) throw new SetupError('Unset STRIPE_API_KEY and use the Retwin profile.')
  const current = JSON.parse(await stripe('whoami', '--format', 'json'))
  if (current.authorized !== true || current.account_id !== account || current.mode !== 'test' ||
      current.authorized_accounts?.length !== 1) throw new SetupError('Authorize the Retwin sandbox only.')
  const link = JSON.parse(await stripe('get', '/v1/payment_links/' + offer.link, '--expand', 'line_items'))
  const item = link.line_items?.data?.[0]
  if (link.livemode !== false || !link.active || link.id !== offer.link ||
      link.line_items?.has_more !== false || link.line_items.data.length !== 1 || item?.quantity !== 1 ||
      item.price?.id !== offer.price || item.price.product !== offer.product || item.price.type !== 'one_time' ||
      item.price.unit_amount !== 9900 || item.price.currency !== 'usd') throw new SetupError('Wrong Stripe offer')

  const secret = await stripe('listen', '--skip-update', '--print-secret')
  if (!/^whsec_[A-Za-z0-9_]+$/.test(secret)) throw new SetupError('Missing signing secret')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const key = join(dir, 'field-test.pem')
  if (!existsSync(key)) {
    if (existsSync(join(dir, 'orders.sqlite'))) throw new SetupError('Missing original signing key')
    const { privateKey } = generateKeyPairSync('ed25519')
    writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  }
  const orders = openOrders(join(dir, 'orders.sqlite'), createPrivateKey(readFileSync(key)))
  const server = sandboxWebhook({
    secret, offer,
    async retrieve(id) {
      return JSON.parse(await stripe('get', '/v1/checkout/sessions/' + id, '--expand', 'line_items'))
    },
    record(order) {
      const queued = orders.record(order)
      console.log(queued ? 'Test license queued locally.' : 'Duplicate checkout ignored.')
      return queued
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new SetupError('Missing loopback port')
  const forwarder = spawn(cli, [...args, 'listen', '--skip-update', '--events-from', '@self',
    '--events', events.join(','), '--forward-to', `http://127.0.0.1:${address.port}/stripe`],
  { stdio: ['ignore', 'pipe', 'pipe'] })
  // The CLI prints the signing secret on startup. Emit only fixed status messages.
  for (const input of [forwarder.stdout, forwarder.stderr]) {
    createInterface({ input }).on('line', line => {
      if (line.includes('Ready!')) console.log('Listening locally. Hosted sandbox emails go only to the Resend simulator.')
      if (/\[[45]\d\d\]/.test(line)) console.error('Webhook rejected or failed. Check the sandbox session before retrying.')
    })
  }
  const stop = () => forwarder.kill('SIGTERM')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const [code] = await once(forwarder, 'exit')
    if (code) throw new SetupError('Stripe listener exited')
  } finally {
    server.close(() => orders.close())
  }
}

listen().catch(error => {
  // execFile failures can contain the full API response and credential details.
  console.error('Retwin sandbox listener stopped.', error instanceof SetupError ? error.message : 'Check CLI login, connectivity and local storage.')
  process.exitCode = 1
})
