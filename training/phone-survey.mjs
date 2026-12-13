// Optional, offline MuSHRoom comparisons. See docs/phone-survey.md.
// Run the same importer and section review as a geometry-only OBJ in Setup.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

if (!process.argv[2]) throw Error('Usage: node training/phone-survey.mjs /path/to/room [honka|koivu]')
const dir = resolve(process.argv[2])
const room = process.argv[3] || 'honka'
if (!['honka','koivu'].includes(room)) throw Error('Choose honka or koivu.')
const bytes = readFileSync(resolve(dir, room + '.obj'))
const expected = room === 'koivu'
  ? '79cfd017b9c88dca840c8ec969208a93593b03f600303d70cc6777b7c55438a1'
  : '0265f74e5625afad2eb04f117b34fcd783a1e2efe273d0d1017464a76cbe6588'
if (createHash('sha256').update(bytes).digest('hex') !== expected)
  throw Error('Expected the original long-capture Polycam OBJ for ' + room)

const built = await build({
  stdin: { contents: `
    export { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
    export { wallCandidates } from './src/lib/walls'
    export { prepare } from './src/lib/preparation'
    export { trianglesInFrame, meshSamples } from './src/lib/loaders'
    export { floorProbe } from './src/lib/cutSensitivity'
    export { floorHeights } from './src/lib/floorHeights'
    export { floorContours } from './src/lib/footprint'
    export { solve } from './src/lib/linalg'
    export { Matrix4, Quaternion, Vector3 } from 'three'
    export { reviewGeometry } from './src/lib/sourceGeometry'
    export { lineLength } from './src/lib/layout'
    export { limit } from './src/lib/sourceReview'
  `, resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  platform: 'node', bundle: true, write: false, format: 'esm',
})
const { OBJLoader, wallCandidates, prepare, trianglesInFrame, meshSamples, floorProbe, floorHeights, reviewGeometry,
  floorContours, solve, Matrix4, Quaternion, Vector3, lineLength, limit } =
  await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'))

const header = bytes.toString('utf8')
const scene = new OBJLoader().parse(header)
const vertices = trianglesInFrame(scene)
const [choice] = prepare(vertices, meshSamples(scene), { format: 'obj', header: header.slice(0,8192) })

function runSurvey(job) {
  const result = spawnSync(process.env.PYTHON || 'python3', [
    fileURLToPath(new URL('phone-survey.py', import.meta.url)), resolve(dir, 'gt_pd.ply'),
  ], {
    input: JSON.stringify({ ...job, room, limit, vertices: Buffer.from(vertices.buffer).toString('base64') }),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

function koivu() {
  // No wall clears the import checks. Keep that refusal and study only
  // the floor sampler in the OBJ's original axes, without inventing a pose.
  const { walls, floorMeasured, floorSpread } = wallCandidates(vertices)
  if (choice || !floorMeasured || !walls.length) throw Error('Koivu import changed. Review the raw floor experiment.')
  const floor = walls[0].start[1], cut = .0508
  const contours = floorContours(vertices, floor, floor, cut)
  const grid = floorHeights({ pos: vertices, floor, contours })
  if (!grid) throw Error('Insufficient floor support.')
  const scan = { triangles: vertices.length/9, automaticPlacement: false, floorM: floor,
    spreadM: floorSpread, longestCandidateM: Math.max(...walls.map(w => w.span)) }
  return { scan, grid, toKey: new Matrix4().toArray(), floor, cut }
}

function honka() {
  if (!choice?.wallFit || choice.source.floorMissing || choice.source.alternatives.length || !choice.source.unitless)
    throw Error('The expected unscaled wall selection changed. Inspect the import before comparing.')
  const { contours, toKey, wallFit, wallFloorSpread } = choice
  const { floor, cut, delta } = floorProbe(choice, { cut: .0508 })
  const pos = trianglesInFrame(scene, toKey)
  // Freeze the production grid and selected pair before any survey data is read.
  const grid = floorHeights({ pos, floor, contours })

  // Counterfactual for this OBJ only. The band was identified on the phone
  // before inspecting the survey. Never rotate a user's model on this evidence.
  function levelingTrial() {
    const faces = []
    for (let i = 0; i < vertices.length; i += 9) {
      const a = new Vector3().fromArray(vertices, i)
      const b = new Vector3().fromArray(vertices, i+3)
      const c = new Vector3().fromArray(vertices, i+6)
      const center = a.clone().add(b).add(c).divideScalar(3)
      if (Math.abs(center.y + 1.165) >= .08) continue
      const normal = b.sub(a).cross(c.sub(a))
      if (normal.y > .95 * normal.length())
        faces.push({ basis: [1, center.x, center.z], y: center.y, area: normal.length()/2 })
    }
    // Initial area-weighted plane, then ten Huber reweightings.
    let plane
    for (let k = 0; k <= 10; k++) {
      const matrix = [[0,0,0],[0,0,0],[0,0,0]], rhs = [0,0,0]
      for (const { basis, y, area } of faces) {
        const error = plane ? y - (plane[0] + plane[1]*basis[1] + plane[2]*basis[2]) : 0
        const weight = area * limit / Math.max(limit, Math.abs(error))
        for (let r = 0; r < 3; r++) {
          rhs[r] += weight * basis[r] * y
          for (let c = 0; c < 3; c++) matrix[r][c] += weight * basis[r] * basis[c]
        }
      }
      plane = solve(matrix, rhs)
      if (!plane) throw Error('Insufficient floor support for the Honka tilt trial.')
    }
    const [y, dx, dz] = plane
    const normal = new Vector3(-dx, 1, -dz).normalize()
    const turn = new Quaternion().setFromUnitVectors(normal, new Vector3(0,1,0))
    const frame = new Matrix4().fromArray(toKey).transpose()
      .multiply(new Matrix4().makeTranslation(0,y,0))
      .multiply(new Matrix4().makeRotationFromQuaternion(turn))
      .multiply(new Matrix4().makeTranslation(0,-y,0))
    const section = floorContours(trianglesInFrame(scene,frame), y + toKey[7], floor, cut)
    return { faces: faces.length, tiltDeg: Math.acos(normal.y)*180/Math.PI, contours: section }
  }
  const leveled = levelingTrial()
  const lengths = contours.map(line => lineLength(line))
  const total = lengths.reduce((sum, n) => sum + n, 0)
  function review(source) {
    const stable = lengths.reduce((sum, n, i) => sum + n * source.runs[i].stable, 0)
    return { affectedRuns: source.unstable.length, sensitiveLengthM: total - stable }
  }
  // Replay the previous narrow probe against the identical candidates.
  const narrow = reviewGeometry(pos, choice, floor, false, true, 0)
  // Carry the actual zero-based segments used for amber highlights. A warning
  // elsewhere on the same run does not count at a survey station.
  const segments = {
    fixed5mm: narrow.runs.map(run => run.segments),
    measured: choice.source.runs.map(run => run.segments),
    localized: choice.source.runs.map(run => run.gaps ?? run.segments.map(i => [i,0,1])),
  }
  const scan = {
    triangles: vertices.length / 9, runs: contours.length, totalLengthM: total,
    floorM: wallFit.start[1], spreadM: wallFloorSpread, probeM: delta,
    fixed5mm: review(narrow), measured: review(choice.source),
  }
  return { scan, toKey, contours, segments, grid, leveled, floor, cut }
}

runSurvey(room === 'koivu' ? koivu() : honka())
