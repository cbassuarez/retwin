// Optional, offline MuSHRoom Honka comparison. See docs/phone-survey.md.
// Run the same importer and section review as a geometry-only OBJ in Setup.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

if (!process.argv[2]) throw Error('Usage: node training/phone-survey.mjs /path/to/honka')
const dir = resolve(process.argv[2])
const bytes = readFileSync(resolve(dir, 'honka.obj'))
if (createHash('sha256').update(bytes).digest('hex') !== '0265f74e5625afad2eb04f117b34fcd783a1e2efe273d0d1017464a76cbe6588')
  throw Error('Expected the original Honka long-capture Polycam OBJ.')

const built = await build({
  stdin: { contents: `
    export { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
    export { prepare } from './src/lib/preparation'
    export { trianglesInFrame, meshSamples } from './src/lib/loaders'
    export { floorProbe } from './src/lib/cutSensitivity'
    export { reviewGeometry } from './src/lib/sourceGeometry'
    export { lineLength } from './src/lib/layout'
    export { limit } from './src/lib/sourceReview'
  `, resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  platform: 'node', bundle: true, write: false, format: 'esm',
})
const { OBJLoader, prepare, trianglesInFrame, meshSamples, floorProbe, reviewGeometry, lineLength, limit } =
  await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'))

const header = bytes.toString('utf8')
const scene = new OBJLoader().parse(header)
const vertices = trianglesInFrame(scene)
const [choice] = prepare(vertices, meshSamples(scene), { format: 'obj', header })
if (!choice?.wallFit || choice.source.floorMissing || choice.source.alternatives.length || !choice.source.unitless)
  throw Error('The expected unscaled wall selection changed. Inspect the import before comparing.')
const { contours, toKey, wallFit, wallFloorSpread } = choice
const { floor, cut, delta } = floorProbe(choice, { cut: .0508 })
const lengths = contours.map(line => lineLength(line))
const total = lengths.reduce((sum, n) => sum + n, 0)
function review(source) {
  const stable = lengths.reduce((sum, n, i) => sum + n * source.runs[i].stable, 0)
  return { affectedRuns: source.unstable.length, sensitiveLengthM: total - stable }
}
// Replay the previous narrow probe against the identical candidates.
const narrow = reviewGeometry(trianglesInFrame(scene, toKey), choice, floor, false, true, 0)
const scan = {
  triangles: vertices.length / 9, runs: contours.length, totalLengthM: total,
  floorM: wallFit.start[1], spreadM: wallFloorSpread, probeM: delta,
  fixed5mm: review(narrow), measured: review(choice.source),
}
const result = spawnSync(process.env.PYTHON || 'python3', [
  fileURLToPath(new URL('phone-survey.py', import.meta.url)), resolve(dir, 'gt_pd.ply'),
], {
  input: JSON.stringify({ scan, toKey, contours, cut, limit, vertices: Buffer.from(vertices.buffer).toString('base64') }),
  stdio: ['pipe', 'inherit', 'inherit'],
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
