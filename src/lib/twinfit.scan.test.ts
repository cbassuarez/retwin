// Runs the bezel finder on the real MBA scans. The scans never leave this machine: samples are
// extracted into the gitignored local-twins/ folder, and these tests skip when it is absent.
import { rimSearch } from './search'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { profileById, INCH } from './profiles'
import { proposeCircles, proposePlanes, scoreCircle, type MeshSamples } from './twinfit'

function load(name: string): MeshSamples | null {
  const p = `local-twins/${name}.samples.bin`
  if (!existsSync(p)) return null
  const buf = readFileSync(p)
  const n = buf.readUInt32LE(0)
  const f = new Float32Array(buf.buffer.slice(buf.byteOffset + 4, buf.byteOffset + 4 + n * 8 * 4))
  return { P: f.slice(0, n * 3), N: f.slice(n * 3, n * 6), L: f.slice(n * 6, n * 7), A: f.slice(n * 7, n * 8) }
}

function findBezel(m: MeshSamples) {
  const prior = profileById('mba-bezel').priors.find((p) => p.id === 'bezel')!
  const t0 = performance.now()
  const planes = proposePlanes(m, { tol: 0.02, max: 6 })
  const feats = []
  const ordered=rimSearch(m,planes,prior.expected!)
  for (const pl of ordered.slice(0,3)) {
    for (const c of proposeCircles(m, pl, prior.expected! / 2, prior.sizeTol! * 2.5)) feats.push(scoreCircle(prior, c, 4))
  }
  feats.sort((a, b) => b.score - a.score)
  return { planes, ordered, feats, ms: performance.now() - t0 }
}

const SCANS = [
  { name: '11_18_2026-1', side: 'front (gallery)' },
  { name: '11_18_2026-2', side: 'cave scan 2' },
  { name: '11_18_2026-3', side: 'cave scan 3' },
]

describe.each(SCANS)('bezel on $name ($side)', ({ name }) => {
  const m = load(name)
  it.skipIf(!m)('finds an 84 in circle within 1%', () => {
    const { planes, ordered, feats, ms } = findBezel(m!)
    console.log(`${name}: ${planes.length} planes [${planes.map((p) => `${p.orientation} ${p.area.toFixed(2)}m²`).join(', ')}], ${ms.toFixed(0)} ms`)
    for (const f of feats.slice(0, 3)) console.log(`  ${f.score.toFixed(3)}  ${f.label}  ${f.note}  centre ${f.circle!.center.map((x) => x.toFixed(3)).join(',')}  n ${f.circle!.normal.map((x) => x.toFixed(3)).join(',')}`)
    // The ranker must send the real surface to the search first.
    if(name.endsWith('-1'))expect(ordered[0].centroid[0]).toBeCloseTo(0.38,1)
    if(name.endsWith('-2'))expect(ordered[0].centroid[0]).toBeLessThan(-0.7)
    if(name.endsWith('-3'))expect(ordered[0].centroid[2]).toBeLessThan(-0.6)
    expect(feats.length).toBeGreaterThan(0)
    // Diameter alone passed on the wrong wall. These are checks of the
    // surface identity from the two scans, not surveyed centre coordinates.
    if (name.endsWith('-2')) expect(feats[0].circle!.center[0]).toBeLessThan(-0.7)
    if (name.endsWith('-3')) expect(feats[0].circle!.center[2]).toBeLessThan(-0.6)
    const d = (feats[0].circle!.radius * 2) / INCH
    expect(Math.abs(d - 84) / 84).toBeLessThan(0.01)
  })
})
