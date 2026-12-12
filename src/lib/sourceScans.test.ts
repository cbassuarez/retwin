// Private fixtures are optional. Pair the original mesh with the luminance
// extracted by meshSamples in a browser on that exact file and texture set.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Matrix4, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { trianglesInFrame } from './loaders'
import { compareCuts, cutCoverage, floorProbe } from './cutSensitivity'
import { floorHeights } from './floorHeights'
import { lineLength } from './layout'
import { prepare, type Placement } from './preparation'
import { compareSources, comparisonNeedsReview } from './sourceReview'
import { spans, suggestTriangle, type SourceDimensions } from './sourceDimensions'
import { scaleCandidate } from './sourceScale'
import { scaleSection } from './scaleSection'

async function analyze(path: string, name: string) {
  const file = join(path, name)
  const bytes = readFileSync(file + '.glb')
  const samples = readFileSync(file + '.samples.bin')
  const n = samples.readUInt32LE(0)
  expect(samples.length).toBe(4 + n * 8 * 4)
  const data = new Float32Array(samples.buffer.slice(samples.byteOffset + 4, samples.byteOffset + samples.length))
  const mesh = { P: data.slice(0, 3 * n), N: data.slice(3 * n, 6 * n), L: data.slice(6 * n, 7 * n), A: data.slice(7 * n) }
  // Textures have already been sampled on device. Keep the full glTF scene
  // transform and exact triangle order, without asking Node to decode JPEGs.
  const loader = new GLTFLoader().register(() => ({ name: 'pre-sampled', loadTexture: async () => new Texture() }))
  const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
  const placements = prepare(trianglesInFrame(scene), mesh)
  const rim = placements[0]
  if (!rim) return { placements }
  const { floor, cut, delta } = floorProbe(rim, { cut: .0508 })
  if (floor == null) throw Error('Missing estimated floor for ' + name)
  const pos = trianglesInFrame(scene, rim.toKey)
  const cuts = compareCuts({ pos, floor, cut, delta, contours: rim.contours, omit: [] })
  const grid = floorHeights({ pos, floor, contours: rim.contours })
  expect(grid?.size).toBe(.3)
  expect(grid?.squares.length).toBe(name.endsWith('-2') ? 7 : 12)
  const [a,b] = grid!.pair.map(i => grid!.squares[i])
  expect(Math.hypot(b.col - a.col,b.row - a.row)*grid!.size).toBeGreaterThanOrEqual(1)
  expect(1000*(b.height-a.height)).toBeCloseTo(name.endsWith('-2') ? 26.19 : 37.45, 2)
  // Negative control on real topology. Fabricate three perfectly consistent
  // readings. The new physical cut must independently preserve the outline.
  const points = suggestTriangle(rim.contours)!
  for (const factor of [.98, 1.02]) {
    const measured = spans.map(([a,b]) => Math.hypot(
      points[a][0]-points[b][0], points[a][1]-points[b][1]
    ) * factor) as SourceDimensions['measured']
    expect(scaleCandidate({ points, measured })).toBeCloseTo(factor, 10)
    let recut = false
    const adjusted = scaleSection(rim, cut, { points, measured }, m => {
      recut = true
      return trianglesInFrame(scene, m)
    })
    expect(recut).toBe(true)
    expect(adjusted).toBeUndefined()
  }
  return { placements, delta, cuts }
}

// Compare horizontal length in the file frame, independent of the chosen
// center. Full coverage alone does not rule out a split or duplicated run.
function inFile(p: Placement) {
  const inverse = new Matrix4().fromArray(p.toKey).transpose().invert()
  return p.contours.map(line => line.map(v => new Vector3(...v).applyMatrix4(inverse).toArray()))
}

function stableLength(p: Placement) {
  return p.contours.reduce((sum, line, i) => sum + lineLength(line) * p.source!.runs[i].stable, 0)
}

// Snapshots of the original archives and their sensitivity, not survey truth.
const dir = process.env.RETWIN_SOURCE_SCANS
it.skipIf(!dir)('compares the November archives, retains ambiguous edges and abstains on the other two files', async () => {
  const { placements: cave2, delta: shift2, cuts: cuts2 } = await analyze(dir!, '11_18_2026-2')
  const { placements: cave3, delta: shift3, cuts: cuts3 } = await analyze(dir!, '11_18_2026-3')
  expect((await analyze(dir!, '11_18_2026-1')).placements).toEqual([])
  expect((await analyze(dir!, '11_18_2026')).placements).toEqual([])
  for (const choices of [cave2, cave3]) {
    expect(choices.map(p => p.edge)).toEqual(['rim', 'face'])
    expect(choices.map(p => p.source?.alternatives)).toEqual([[1], [0]])
    expect(choices[1].keyFit?.feature).toMatch(/^face:/)
    for (const p of choices) {
      expect(p.source?.unstable).toHaveLength(p.contours.length)
      expect(p.source?.runs.some(r => r.segments.length > 0)).toBe(true)
      expect(p.source?.contactRuns).toEqual([])
      expect(p.source?.secondary).toEqual([])
    }
  }

  // Cave 2 has a split path. Its rim and face cover each other, but the
  // different run counts must still trigger review.
  expect(cave2.map(p => p.contours.length)).toEqual([16, 15])
  expect(cave2[0].keyFit?.radius).toBeCloseTo(1.066688, 5)
  expect(cave2[1].keyFit?.radius).toBeCloseTo(1.067935, 5)
  expect(cave2[0].keyFit?.floorY).toBeCloseTo(-1.487728, 5)
  expect(stableLength(cave2[0])).toBeCloseTo(2.025, 3)
  const [rim2, face2] = cave2.map(inFile)
  expect(cutCoverage(rim2, face2).retained).toBe(1)
  expect(cutCoverage(face2, rim2).retained).toBe(1)
  expect(shift2).toBe(.021)
  expect(cuts2?.lower).toMatchObject({ runs: 17, lost: 4, changed: true })
  expect(cuts2?.higher).toMatchObject({ runs: 14, lost: 2, changed: true })
  expect(cuts2?.lower.retained).toBeCloseTo(.34018, 4)
  expect(cuts2?.higher.retained).toBeCloseTo(.37478, 4)

  // Cave 3's face misses a whole return despite covering over 99% of the rim.
  expect(cave3.map(p => p.contours.length)).toEqual([22, 21])
  expect(cave3[0].warning).toContain('differ in size')
  expect(cave3[0].keyFit?.radius).toBeCloseTo(1.066110, 5)
  expect(cave3[1].keyFit?.radius).toBeCloseTo(1.091974, 5)
  expect(cave3[0].keyFit?.floorY).toBeCloseTo(-1.503289, 5)
  expect(stableLength(cave3[0])).toBeCloseTo(2.752, 3)
  const [rim3, face3] = cave3.map(inFile)
  const overlap = cutCoverage(rim3, face3)
  expect(overlap.retained).toBeCloseTo(.99299, 4)
  expect(overlap.lost).toBe(1)
  expect(shift3).toBe(.029)
  expect(cuts3?.lower).toMatchObject({ runs: 21, lost: 7, changed: true })
  expect(cuts3?.higher).toMatchObject({ runs: 26, lost: 5, changed: true })
  expect(cuts3?.lower.retained).toBeCloseTo(.20856, 4)
  expect(cuts3?.higher.retained).toBeCloseTo(.30982, 4)

  const result = compareSources(cave2[0], cave3[0])
  expect(result.aligned).toBe(true)
  expect(result.agreement).toBeCloseTo(.05073, 4)
  expect(result.floorDifference).toBeCloseTo(.015562, 5)
  expect(result.different).toHaveLength(16)
  expect(result.other).toHaveLength(22)
  expect(result.distanceCapped).toBe(true)
  expect(comparisonNeedsReview(result)).toBe(true)
}, 120_000)
