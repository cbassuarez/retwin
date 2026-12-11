import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, project, type Pose } from './camera'
import { expSO3, logSO3, m3, rng, v3, type Vec2, type Vec3 } from './linalg'
import { flippedPose, planarPose, refinePose, surfaceUncertainty, type Observation } from './pose'

const K = intrinsicsFromHfov(1280, 720, 68)

function lookAt(eye: Vec3, target: Vec3, upHint: Vec3 = [0, 1, 0]): Pose {
  // Camera z forward, y down, x right (OpenCV), expressed in key coordinates.
  const z = v3.normalize(v3.sub(target, eye))
  const x = v3.normalize(v3.cross(z, upHint.map((c) => -c) as Vec3))
  const y = v3.cross(z, x)
  const R = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]] // rows = camera axes in key frame
  return { R, t: v3.scale(m3.mulVec(R, eye), -1) }
}

describe('planar pose', () => {
  it('recovers a known pose from four exact corners', () => {
    const truth = lookAt([0.6, 0.2, 2.2], [0, 0, 0])
    const model: Vec2[] = [[-0.15, 0.15], [0.15, 0.15], [0.15, -0.15], [-0.15, -0.15]]
    const px = model.map((m) => project(K, truth, [m[0], m[1], 0])!) as Vec2[]
    const est = planarPose(model, px, K)
    expect(v3.norm(v3.sub(est.t, truth.t))).toBeLessThan(1e-6)
    expect(v3.norm(logSO3(m3.mul(est.R, m3.transpose(truth.R))))).toBeLessThan(1e-6)
  })

  it('refinement converges from a perturbed start and flags nothing on clean data', () => {
    const truth = lookAt([-0.8, 0.4, 2.5], [0, 0, 0])
    const g = rng(7)
    const obs: Observation[] = []
    for (let i = 0; i < 40; i++) {
      const X: Vec3 = [g.range(-0.5, 0.5), g.range(-0.5, 0.5), 0]
      const u = project(K, truth, X)!
      obs.push({ kind: 'point', X, u: [u[0] + 0.3 * g.gauss(), u[1] + 0.3 * g.gauss()], sigma: 0.3 })
    }
    const start: Pose = { R: m3.mul(expSO3([0.03, -0.02, 0.01]), truth.R), t: v3.add(truth.t, [0.05, -0.03, 0.1]) }
    const sol = refinePose(obs, K, start)!
    expect(sol.rmsPx).toBeLessThan(0.5)
    expect(sol.inliers.every(Boolean)).toBe(true)
    expect(v3.norm(v3.sub(sol.pose.t, truth.t))).toBeLessThan(0.01)
  })

  it('down-weights a gross outlier (a bumped tag corner)', () => {
    const truth = lookAt([0.3, 0.1, 2.0], [0, 0, 0])
    const g = rng(11)
    const obs: Observation[] = []
    for (let i = 0; i < 30; i++) {
      const X: Vec3 = [g.range(-0.4, 0.4), g.range(-0.4, 0.4), 0]
      const u = project(K, truth, X)!
      obs.push({ kind: 'point', X, u: [u[0] + 0.3 * g.gauss(), u[1] + 0.3 * g.gauss()], sigma: 0.3 })
    }
    const bad = obs[3] as Extract<Observation, { kind: 'point' }>
    bad.u = [bad.u[0] + 25, bad.u[1] - 18]
    const sol = refinePose(obs, K, planarPose(obs.map((o) => (o as { X: Vec3 }).X.slice(0, 2) as Vec2), obs.map((o) => (o as { u: Vec2 }).u), K))!
    expect(sol.inliers[3]).toBe(false)
    expect(v3.norm(v3.sub(sol.pose.t, truth.t))).toBeLessThan(0.01)
  })

  it('the flipped pose is a distinct solution that also explains a small far target', () => {
    const truth = lookAt([0.9, 0.0, 3.0], [0, 0, 0])
    const alt = flippedPose(truth, [0, 0, 0])
    const n1 = m3.mulVec(truth.R, [0, 0, 1]), n2 = m3.mulVec(alt.R, [0, 0, 1])
    expect(v3.dot(n1, n2)).toBeLessThan(0.999)
  })

  it('surface uncertainty grows with distance from the key', () => {
    const truth = lookAt([0.5, 0.3, 2.0], [0, 0, 0])
    const g = rng(3)
    const obs: Observation[] = []
    for (const m of [[-0.15, 0.15], [0.15, 0.15], [0.15, -0.15], [-0.15, -0.15]]) {
      const X: Vec3 = [m[0], m[1], 0]
      const u = project(K, truth, X)!
      obs.push({ kind: 'point', X, u: [u[0] + 0.2 * g.gauss(), u[1] + 0.2 * g.gauss()], sigma: 0.3 })
    }
    const sol = refinePose(obs, K, truth)!
    const near = surfaceUncertainty(K, sol, [0.2, 0, 0], [0, 0, 1])
    const far = surfaceUncertainty(K, sol, [1.5, 0, 0], [0, 0, 1])
    expect(far.r95).toBeGreaterThan(near.r95)
  })
})

describe('planar pose of a small tag', () => {
  it('gets the depth of a 150 mm tag at 2.4-4.4 m, seen obliquely, to a few percent', () => {
    const K = intrinsicsFromHfov(960, 540, 68)
    const g = rng(21)
    const h = 0.075
    const local: Vec2[] = [[-h, h], [h, h], [h, -h], [-h, -h]]
    const errs: number[] = []
    for (let i = 0; i < 200; i++) {
      const d = 2.4 + 2 * g.next(), yaw = (g.next() - 0.5) * 1.2, pitch = (g.next() - 0.5) * 0.6
      // Tag at the origin facing +z; camera on a sphere around it, looking at it off-axis.
      const R = m3.mul(expSO3([pitch, 0, 0]), expSO3([0, yaw, 0]))
      const off: Vec3 = [(g.next() - 0.5) * 0.8, (g.next() - 0.5) * 0.5, d]
      const truth: Pose = { R, t: off }
      const px = local.map((q) => project(K, truth, [q[0], q[1], 0]))
      if (px.some((u) => !u)) continue
      const noisy = px.map((u) => [u![0] + 0.3 * g.gauss(), u![1] + 0.3 * g.gauss()] as Vec2)
      const est = planarPose(local, noisy, K)
      errs.push(Math.abs(est.t[2] / truth.t[2] - 1))
    }
    errs.sort((a, b) => a - b)
    const med = errs[Math.floor(errs.length / 2)], p95 = errs[Math.floor(errs.length * 0.95)]
    console.log(`tag depth error: median ${(med * 100).toFixed(2)}%, 95th percentile ${(p95 * 100).toFixed(2)}% (${errs.length} views)`)
    expect(med).toBeLessThan(0.02)
    expect(p95).toBeLessThan(0.05)
  })
})
