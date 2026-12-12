// Public test configuration only. Build outside dist so an ordinary deploy stays free.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, preview } from 'vite'

Object.assign(process.env, {
  VITE_FIELD_ENV: 'test',
  VITE_FIELD_CHECKOUT: 'https://buy.stripe.com/test_7sY14oaNW326dmbaWj0gw00',
  VITE_FIELD_API: 'https://retwin-licenses-sandbox.cbassuarez.workers.dev',
  VITE_FIELD_PUBLIC_KEY: 'mCdID4RODMedLZPPbrpJV9-t7jog_p6kk6iJ0sAYasM',
})
const outDir = mkdtempSync(join(tmpdir(), 'retwin-sandbox-'))
process.on('exit', () => rmSync(outDir, { recursive: true, force: true }))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0))
const config = { build: { outDir, emptyOutDir: false }, logLevel: 'warn' }
await build(config)
const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 57932 } })
console.log('Retwin sandbox · Test cards and delivered@resend.dev only')
console.log(server.resolvedUrls.local[0] + 'about.html#files')
