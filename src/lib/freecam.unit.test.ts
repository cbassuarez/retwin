// Building blocks of free-camera tracking, each against ground truth.
import { describe, expect, it } from 'vitest'
import { cameraCenter, intrinsicsFromHfov, project, toCamera, unproject, type Pose } from './camera'
import { buildPyramid, fastCorners, lkTrackFB } from './features'
import { anchorTransport, GyroAligner } from './freecam'
import { expSO3, logSO3, m3, rng, v3, type Mat3, type Vec2, type Vec3 } from './linalg'
import { hitSurface, renderScene, type Room } from './render'
import type { KeyScene } from './scene'
import { blur, toGray } from './vision'
import { lookAt } from '../test/lookAt'

const scene: KeyScene = { shapes: [], tags: [], floorToCenter: 1.2 }
const room: Room = { halfWidth: 2.5, depth: 5, height: 2.6 }

describe('pyramidal LK on the textured room (labelled stand-in for a real wall)', () => {
  it('tracks FAST corners to their true positions under camera motion', () => {
    const K = intrinsicsFromHfov(640, 360, 66)
    const A = lookAt([1.2, 0.1, 2.5], [2.5, 0, 1.2])
    // 3 cm step and ~1.7° turn: more than a frame at walking speed.
    const Cb: Vec3 = v3.add(cameraCenter(A), [0.02, 0.01, -0.02])
    const B = lookAt(Cb, [2.5, 0.05, 1.25])
    const fa = renderScene(scene, K, A, { room, noise: 2, seed: 1, supersample: 2 })
    const fb = renderScene(scene, K, B, { room, noise: 2, seed: 2, supersample: 2 })
    const ga = blur(toGray(fa.data, fa.width, fa.height), 0.8), gb = blur(toGray(fb.data, fb.width, fb.height), 0.8)
    const pa = buildPyramid(ga, 4), pb = buildPyramid(gb, 4)
    const corners = fastCorners(ga, { cell: 40, perCell: 2, threshold: 14 })
    expect(corners.length).toBeGreaterThan(60)
    const errs: number[] = []
    let lost = 0
    for (const c of corners) {
      const d = m3.mulVec(m3.transpose(A.R), unproject(K, c.u))
      const hit = hitSurface(cameraCenter(A), d, -scene.floorToCenter, room)
      if (!hit) continue
      const X = v3.add(cameraCenter(A), v3.scale(d, hit.s))
      const truth = project(K, B, X)
      if (!truth || truth[0] < 8 || truth[1] < 8 || truth[0] > K.width - 8 || truth[1] > K.height - 8) continue
      const u = lkTrackFB(pa, pb, c.u, c.u)
      if (!u) { lost++; continue }
      errs.push(Math.hypot(u[0] - truth[0], u[1] - truth[1]))
    }
    errs.sort((a, b) => a - b)
    const med = errs[Math.floor(errs.length / 2)], p95 = errs[Math.floor(errs.length * 0.95)]
    console.log(`LK: ${errs.length} tracked, ${lost} rejected; error median ${med.toFixed(3)} px, 95% ${p95.toFixed(3)} px`)
    expect(errs.length).toBeGreaterThan(0.7 * (errs.length + lost))
    expect(med).toBeLessThan(0.25)
    expect(p95).toBeLessThan(1.0)
  })
})

describe('anchor covariance transport', () => {
  it('matches composing the map error into the current camera (first order)', () => {
    const R0 = rng(3), r = () => R0.next()
    for (let trial = 0; trial < 20; trial++) {
      const a = lookAt([r() * 2 - 1, r() - 0.5, 1.5 + r()], [0, 0, 0])
      const c = lookAt([3 * (r() - 0.5), r() - 0.5, 1 + 3 * r()], [2 * (r() - 0.5), 0, 2 * r()])
      const d = [0, 1, 2, 3, 4, 5].map(() => 1e-5 * (r() - 0.5))
      // Anchor believed with error d (solver convention). The map built from it: X' = Ta'^-1 Ta X.
      const aErr: Pose = { R: m3.mul(expSO3([d[0], d[1], d[2]]), a.R), t: v3.add(a.t, [d[3], d[4], d[5]]) }
      // The current camera solved against that map: Tc' = Tc Ta^-1 Ta'.
      const Rca = m3.mul(c.R, m3.transpose(a.R))
      const tca = v3.sub(c.t, m3.mulVec(Rca, a.t))
      const cErr: Pose = { R: m3.mul(Rca, aErr.R), t: v3.add(m3.mulVec(Rca, aErr.t), tca) }
      const w = logSO3(m3.mul(cErr.R, m3.transpose(c.R)))
      const tau = v3.sub(cErr.t, c.t)
      const J = anchorTransport(a, c)
      const pred = J.map((row) => row.reduce((s, x, k) => s + x * d[k], 0))
      const got = [...w, ...tau]
      for (let i = 0; i < 6; i++) expect(Math.abs(pred[i] - got[i])).toBeLessThan(1e-9 + 1e-4 * Math.hypot(...got))
    }
  })

  it('is the identity at the anchor itself', () => {
    const a = lookAt([0.3, 0.2, 2], [0, 0, 0])
    const J = anchorTransport(a, a)
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) expect(J[i][j]).toBeCloseTo(i === j ? 1 : 0, 12)
  })
})

describe('gyro axes learned against the camera', () => {
  it('finds the device-to-camera signed permutation from noisy turns, and refuses noise', () => {
    const R0 = rng(9), r = () => R0.next()
    const M: Mat3 = [0, -1, 0, 0, 0, 1, -1, 0, 0] // some device-to-camera map, det = -1 included
    const Mt = m3.transpose(M)
    const g = new GyroAligner()
    for (let i = 0; i < 60; i++) {
      const v: Vec3 = [0.03 * (r() - 0.5), 0.05 * (r() - 0.5), 0.02 * (r() - 0.5)]
      const dev = m3.mulVec(Mt, v)
      g.add([dev[0] + 0.001 * R0.gauss(), dev[1] + 0.001 * R0.gauss(), dev[2] + 0.001 * R0.gauss()] as Vec3, v)
    }
    expect(g.map).toEqual(M)
    const noise = new GyroAligner()
    for (let i = 0; i < 60; i++) noise.add([r() - 0.5, r() - 0.5, r() - 0.5].map((x) => 0.03 * x) as Vec3, [r() - 0.5, r() - 0.5, r() - 0.5].map((x) => 0.03 * x) as Vec3)
    expect(noise.map).toBeNull()
  })
})

// Keep the helpers referenced (lint), and assert toCamera/Vec2 shapes stay what the tracker uses.
void toCamera
void ([0, 0] as Vec2)
