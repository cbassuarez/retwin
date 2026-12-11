// Where each real MBA scan lands in the key frame: which side of the wall it fills, and where its
// own floor is relative to the bezel centre. Local only (skips without local-twins/).
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { m3, v3, type Vec3 } from './linalg'
import { profileById, INCH } from './profiles'
import { datumFromCircle, floorLevel, massSideOf, proposeCircles, proposePlanes, scoreCircle, type MeshSamples } from './twinfit'

function load(name: string): MeshSamples | null {
  const p = `local-twins/${name}.samples.bin`
  if (!existsSync(p)) return null
  const buf = readFileSync(p)
  const n = buf.readUInt32LE(0)
  const f = new Float32Array(buf.buffer.slice(buf.byteOffset + 4, buf.byteOffset + 4 + n * 8 * 4))
  return { P: f.slice(0, n * 3), N: f.slice(n * 3, n * 6), L: f.slice(n * 6, n * 7), A: f.slice(n * 7, n * 8) }
}

const SCANS = [
  { name: '11_18_2026-1', room: false, note: 'gallery face' },
  { name: '11_18_2026-2', room: true, note: 'cave' },
  { name: '11_18_2026-3', room: true, note: 'cave' },
]

describe.each(SCANS)('$name ($note) in the key frame', ({ name, room }) => {
  const m = load(name)
  it.skipIf(!m)('proper rotation; room side found or reported as unknown; floor agrees with the plane fit', () => {
    const prior = profileById('mba-bezel').priors.find((p) => p.id === 'bezel')!
    const planes = proposePlanes(m!, { tol: 0.02, max: 8 })
    const feats = planes.filter((p) => p.orientation === 'vertical').slice(0, 3)
      .flatMap((pl) => proposeCircles(m!, pl, prior.expected! / 2, prior.sizeTol! * 2.5).map((c) => scoreCircle(prior, c, 4)))
      .sort((a, b) => b.score - a.score)
    const c = feats[0].circle!
    const { side, balance } = massSideOf(m!, c.center, c.normal)
    const { R, t } = datumFromCircle(c, v3.scale(c.normal, side))
    const n = m!.A.length
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3)
    let front = 0, back = 0
    for (let i = 0; i < n; i++) {
      const X = v3.add(m3.mulVec(R, [m!.P[i * 3], m!.P[i * 3 + 1], m!.P[i * 3 + 2]] as Vec3), t)
      const Nn = m3.mulVec(R, [m!.N[i * 3], m!.N[i * 3 + 1], m!.N[i * 3 + 2]] as Vec3)
      P.set(X, i * 3); N.set(Nn, i * 3)
      if (v3.norm(X) > 4) continue
      if (X[2] > 0.05) front += m!.A[i]; else if (X[2] < -0.05) back += m!.A[i]
    }
    const floor = floorLevel(P, N, m!.A)
    const planeFloor = planes.filter((p) => p.orientation === 'horizontal' && p.area > 0.5)
      .map((p) => m3.mulVec(R, p.centroid)[1] + t[1]).filter((y) => y < -0.3).sort((a, b) => a - b)[0]
    console.log(`${name}: det ${m3.det(R).toFixed(4)}, balance ${balance.toFixed(2)}, in front ${((front / (front + back)) * 100).toFixed(0)}%, ` +
      `floor ${floor ? (floor.y / INCH).toFixed(2) + ' in (' + floor.area.toFixed(2) + ' m²)' : 'none'}, plane fit ${planeFloor !== undefined ? (planeFloor / INCH).toFixed(2) + ' in' : 'none'}`)
    expect(m3.det(R)).toBeCloseTo(1, 6)
    if (room) {
      // A room scan: clearly one-sided, the room lands in front of the wall, and two floor
      // estimators (surfel histogram, RANSAC plane) agree within 1 in.
      expect(balance).toBeGreaterThan(0.5)
      expect(front).toBeGreaterThan(4 * back)
      expect(floor).not.toBeNull()
      expect(Math.abs(floor!.y - planeFloor!)).toBeLessThan(1 * INCH)
    } else {
      // The wall face alone: the side cannot be known, and must be reported as unknown.
      expect(balance).toBeLessThan(0.3)
    }
  })
})
