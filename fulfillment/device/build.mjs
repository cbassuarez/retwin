// Only the sandbox uses this isolated static site. No planner files or secrets are copied.
import { build } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = import.meta.dirname
const out = resolve(root, '../hosted/.sandbox-site')
const config = readFileSync(resolve(root, '../hosted/wrangler.toml'), 'utf8')
const key = /^VERIFY_KEY = "([\w-]{43})"$/m.exec(config)?.[1]
if (!key || !/^ENVIRONMENT = "test"$/m.test(config)) throw Error('Missing sandbox verification key')
await build({
  root, configFile: false, publicDir: false, envFile: false, base: '/device/', logLevel: 'warn',
  define: { __TEST_KEY__: JSON.stringify(key) },
  build: { outDir: resolve(out, 'device'), emptyOutDir: true, assetsInlineLimit: 0 },
})
writeFileSync(resolve(out, '_headers'), `/device/*
  X-Robots-Tag: noindex, nofollow, noarchive
  Cache-Control: private, no-store
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'
`)
