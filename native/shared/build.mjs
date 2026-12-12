import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
const outfile = dir + 'generated/registration.js'
const verify = process.argv.includes('--verify')
const result = await build({
  entryPoints: [dir + 'bridge.ts'],
  outfile, format: 'iife', globalName: 'RetwinRegistration',
  target: 'es2019', bundle: true, platform: 'neutral', minify: true, legalComments: 'none',
  write: !verify,
})
if (verify && result.outputFiles[0].text !== await readFile(outfile, 'utf8')) {
  throw Error('The native registration bundle is out of date. Run npm run build:registration and repeat the package checks.')
}
