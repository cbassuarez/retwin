// Keying a twin must be a rotation, never a mirror. The shop stands in for the inside of the cave
// and looks at the wall from the opposite side to the gallery, so it sees the installation
// left-right reversed. That reversal has to come from standing on the other side (a 180° turn),
// never from flipping the geometry, which would put every asymmetric feature on the wrong side.
//
// A synthetic cave with a pillar on the left (seen from inside, facing the wall) is placed in a
// random scanner frame, and the circle fitter's arbitrary normal sign is randomized. Keying must
// recover the true key frame exactly; mirroring the scan must mirror the result; flipping side
// must turn it 180°.
import { describe, expect, it } from 'vitest'
import { m3, rng, v3, type Mat3, type Vec3 } from './linalg'
import { datumFromCircle, floorLevel, massSideOf, type CircleFit } from './twinfit'

const FLOOR = -1.55
const PILLAR: Vec3 = [-0.6, -0.9, 0.8]

/** Surfels of a cave in key coordinates: floor, back wall, side walls and a pillar on the left. */
function cave(): { P: number[]; N: number[]; A: number[] } {
  const P: number[] = [], N: number[] = [], A: number[] = []
  const add = (p: Vec3, n: Vec3, a = 0.01) => { P.push(...p); N.push(...n); A.push(a) }
  for (let x = -1; x <= 1; x += 0.1) for (let z = 0.1; z <= 1.5; z += 0.1) add([x, FLOOR, z], [0, 1, 0])
  for (let x = -1; x <= 1; x += 0.1) for (let y = FLOOR; y <= 0.8; y += 0.1) add([x, y, 1.5], [0, 0, -1])
  for (let z = 0.1; z <= 1.5; z += 0.1) for (let y = FLOOR; y <= 0.8; y += 0.1) { add([-1, y, z], [1, 0, 0]); add([1, y, z], [-1, 0, 0]) }
  for (let a = 0; a < 2 * Math.PI; a += 0.3) for (let y = FLOOR; y <= -0.25; y += 0.1) add([PILLAR[0] + 0.1 * Math.cos(a), y, PILLAR[2] + 0.1 * Math.sin(a)], [Math.cos(a), 0, Math.sin(a)])
  return { P, N, A }
}

/** A scanner frame: gravity is up (scanners keep it), heading and origin are arbitrary. */
function scannerFrame(g: ReturnType<typeof rng>, mirror: boolean): { M: Mat3; o: Vec3 } {
  const h = g.range(0, 2 * Math.PI), c = Math.cos(h), s = Math.sin(h)
  const Rz: Mat3 = [c, 0, s, 0, 1, 0, -s, 0, c]
  const M = mirror ? m3.mul(Rz, [-1, 0, 0, 0, 1, 0, 0, 0, 1]) : Rz
  return { M, o: [g.range(-5, 5), g.range(-2, 2), g.range(-5, 5)] }
}

function keyed(mirror: boolean, flip: boolean, seed: number) {
  const g = rng(seed)
  const { M, o } = scannerFrame(g, mirror)
  const toNative = (X: Vec3) => v3.add(m3.mulVec(M, X), o)
  const src = cave()
  const P = new Float32Array(src.P.length), N = new Float32Array(src.N.length)
  for (let i = 0; i < src.A.length; i++) {
    P.set(toNative([src.P[i * 3], src.P[i * 3 + 1], src.P[i * 3 + 2]]), i * 3)
    N.set(m3.mulVec(M, [src.N[i * 3], src.N[i * 3 + 1], src.N[i * 3 + 2]]), i * 3)
  }
  // The fitter's normal sign is arbitrary.
  const sign = g.next() < 0.5 ? -1 : 1
  const circle: CircleFit = { center: toNative([0, 0, 0]), normal: v3.scale(m3.mulVec(M, [0, 0, 1]), sign), radius: 1.0668, rms: 0.001, maxGapDeg: 10, coverageDeg: 350, points: 400 }
  const { side, balance } = massSideOf({ P, A: Float32Array.from(src.A) }, circle.center, circle.normal)
  const { R, t } = datumFromCircle(circle, v3.scale(circle.normal, side * (flip ? -1 : 1)))
  const toKey = (X: Vec3) => v3.add(m3.mulVec(R, X), t)
  const Pk = new Float32Array(P.length), Nk = new Float32Array(N.length)
  for (let i = 0; i < src.A.length; i++) {
    Pk.set(toKey([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]), i * 3)
    Nk.set(m3.mulVec(R, [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]), i * 3)
  }
  return { R, balance, pillar: toKey(toNative(PILLAR)), floor: floorLevel(Pk, Nk, src.A) }
}

const close = (a: Vec3, b: Vec3) => v3.norm(v3.sub(a, b)) < 1e-6

describe('twin keying is a rotation, never a mirror', () => {
  it('recovers the true key frame from any scanner frame and either normal sign', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const k = keyed(false, false, seed)
      expect(m3.det(k.R)).toBeCloseTo(1, 9)
      expect(k.balance).toBeGreaterThan(0.9)
      expect(close(k.pillar, PILLAR)).toBe(true)
      expect(k.floor!.y).toBeCloseTo(FLOOR, 3)
    }
  })

  it('a mirrored scan gives a mirrored result (keying adds no reflection of its own)', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const k = keyed(true, false, seed)
      expect(m3.det(k.R)).toBeCloseTo(1, 9)
      expect(close(k.pillar, [-PILLAR[0], PILLAR[1], PILLAR[2]])).toBe(true)
    }
  })

  it('flip side turns the twin 180° about vertical: the cave goes behind the wall, left becomes right', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const k = keyed(false, true, seed)
      expect(m3.det(k.R)).toBeCloseTo(1, 9)
      expect(close(k.pillar, [-PILLAR[0], PILLAR[1], -PILLAR[2]])).toBe(true)
      // The floor is still the floor.
      expect(k.floor!.y).toBeCloseTo(FLOOR, 3)
    }
  })
})
