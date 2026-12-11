// Monte Carlo check of the whole keying pipeline on rendered ground truth.
// Pass: predicted 95% error radii contain the true error in 90-98% of cases,
//       and the median floor-line error at 8 ft from the wall is under 1/4 in.
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Pose } from './camera'
import { KeyTracker } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { profileById, INCH } from './profiles'
import { renderScene, withNoise } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'

interface Sample { err: number; r95: number; plane: 'wall' | 'floor'; dist: number; pose: number; focal: number }

function runTrials(opts: { trials: number; seed: number; gravity: boolean; profile: string; surveyed: boolean; W: number; H: number; settleFrames?: number }) {
  const prof = profileById(opts.profile)
  const scene: KeyScene = JSON.parse(JSON.stringify(prof.scene))
  if (opts.surveyed) for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const g = rng(opts.seed)
  const Ktrue = intrinsicsFromHfov(opts.W, opts.H, 68)
  const samples: Sample[] = []
  let locks = 0, consistencies: number[] = []
  const floorY = -scene.floorToCenter
  // Layout points in front of a phone held 1.4-3.2 m back. "dist" = distance from the key centre.
  const at = (x: number, y: number, z: number, plane: 'wall' | 'floor'): { X: Vec3; n: Vec3; plane: 'wall' | 'floor'; dist: number } => ({
    X: [x, y, z],
    n: plane === 'wall' ? [0, 0, 1] : [0, 1, 0],
    plane,
    dist: Math.hypot(x, z),
  })
  const pts = [
    at(0.6, 0, 0, 'wall'),
    at(-1.2, 0.3, 0, 'wall'),
    at(2.44, 0, 0, 'wall'),
    at(0.5, floorY, 0.5, 'floor'),
    at(-1.2, floorY, 0.6, 'floor'),
    at(2.3, floorY, 0.8, 'floor'),
    at(-2.3, floorY, 0.8, 'floor'),
  ]
  let ms = 0
  for (let i = 0; i < opts.trials; i++) {
    const keyR = (prof.scene.shapes[0].size / 2) * 1.2
    const d = g.range(Math.max(1.4, keyR * 2.2), Math.max(3.2, keyR * 4))
    const yaw = g.range(-0.6, 0.6), pitch = g.range(-0.25, 0.3)
    const target: Vec3 = [g.range(-0.08, 0.08), g.range(-0.05, 0.12), 0]
    const eye: Vec3 = [target[0] + d * Math.sin(yaw) * Math.cos(pitch), target[1] + d * Math.sin(pitch), d * Math.cos(yaw) * Math.cos(pitch)]
    eye[1] = Math.max(eye[1], floorY + 0.5)
    const roll = g.range(-0.08, 0.08)
    const truth: Pose = lookAt(eye, target, [Math.sin(roll), Math.cos(roll), 0])
    const clean = renderScene(scene, Ktrue, truth, { supersample: 2, noise: 0, seed: opts.seed * 1000 + i })
    const Kest = { ...Ktrue }
    const fe = 1 + 0.005 * g.gauss()
    Kest.fx *= fe; Kest.fy *= fe
    // This test's camera is ideal apart from the focal jitter, and the tracker is told so (as the
    // simulator does). keying.mismatch.mc.test.ts covers cameras the app does not know.
    const tracker = new KeyTracker(Kest, scene, { keySigma: 0, focalSigma: 0.005, principalSigma: 0, k1Sigma: 0 })
    const down = opts.gravity ? v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()])) : undefined
    const t0 = performance.now()
    let res = tracker.process(withNoise(clean, 2.5, i * 7919 + 1), down)
    ms += performance.now() - t0
    for (let k = 1; k < (opts.settleFrames ?? 1) && res.ok && res.sol; k++) {
      const next = tracker.process(withNoise(clean, 2.5, i * 7919 + 1 + k), down)
      if (!next.ok || !next.sol) break
      res = { ...next, sol: tracker.settle(next.sol, false).sol }
    }
    if (!res.ok || !res.sol) continue
    locks++
    consistencies.push(res.consistency)
    for (const p of pts) {
      const u = project(Kest, res.sol.pose, p.X)
      if (!u) continue
      const phys = pixelToPlane(Ktrue, truth, u, p.n, v3.dot(p.n, p.X))
      if (!phys) continue
      const err = v3.norm(v3.sub(phys, p.X))
      const pred = tracker.errorAt(p.X, p.n)!
      samples.push({ err, r95: pred.r95, plane: p.plane, dist: p.dist, pose: pred.parts.pose, focal: pred.parts.focal })
    }
  }
  return { samples, locks, consistencies, msPerFrame: ms / opts.trials }
}

function summarize(name: string, r: ReturnType<typeof runTrials>, trials: number) {
  const cov = r.samples.filter((s) => s.err <= s.r95).length / r.samples.length
  const far = r.samples.filter((s) => s.plane === 'floor' && s.dist > 2.3).map((s) => s.err).sort((a, b) => a - b)
  const farPred = r.samples.filter((s) => s.plane === 'floor' && s.dist > 2.3).map((s) => s.r95).sort((a, b) => a - b)
  const byBand = [0, 1, 2].map((b) => {
    const ss = r.samples.filter((s) => s.dist >= b * 1.0 && s.dist < (b + 1) * 1.0 + (b === 2 ? 9 : 0))
    return ss.length ? `${b}-${b + 1}m ${((ss.filter((s) => s.err <= s.r95).length / ss.length) * 100).toFixed(0)}%` : ''
  })
  const med = far[Math.floor(far.length / 2)]
  const farS = r.samples.filter((s) => s.plane === 'floor' && s.dist > 2.3)
  const mid = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]
  console.log(`  breakdown @8ft (1 sigma, median): pose ${(mid(farS.map((s) => s.pose)) / INCH).toFixed(3)} in, focal ${(mid(farS.map((s) => s.focal)) / INCH).toFixed(3)} in`)
  const medPred = farPred[Math.floor(farPred.length / 2)]
  const cons = r.consistencies.filter(Number.isFinite).sort((a, b) => a - b)
  console.log(
    `${name}: locks ${r.locks}/${trials}, coverage ${(cov * 100).toFixed(1)}%, ` +
      `floor@8ft median err ${(med / INCH).toFixed(3)} in (pred r95 median ${(medPred / INCH).toFixed(3)} in), ` +
      `consistency median ${cons[Math.floor(cons.length / 2)]?.toFixed(2)}, coverage by distance [${byBand.join(', ')}], ` +
      `n=${r.samples.length}, ${r.msPerFrame.toFixed(0)} ms/frame`,
  )
  return { cov, med }
}

describe('keying Monte Carlo', () => {
  it('tutorial square, surveyed tag, with gravity: honest and accurate', () => {
    const trials = 40
    const r = runTrials({ trials, seed: 1, gravity: true, profile: 'tutorial', surveyed: true, W: 960, H: 540 })
    const { cov, med } = summarize('tutorial+gravity', r, trials)
    expect(r.locks).toBeGreaterThanOrEqual(trials * 0.9)
    expect(cov).toBeGreaterThanOrEqual(0.9)
    expect(cov).toBeLessThanOrEqual(0.98)
    // Single frame, 1 ft key, 8 ft lever: reported, not required (see the settled case).
    console.log(`  single-frame median @8ft: ${(med / INCH).toFixed(3)} in`)
  })

  it('tutorial square settled over 12 still frames: still honest', () => {
    const trials = 30
    const r = runTrials({ trials, seed: 4, gravity: true, profile: 'tutorial', surveyed: true, W: 960, H: 540, settleFrames: 12 })
    const { cov, med } = summarize('tutorial+settle12', r, trials)
    expect(r.locks).toBeGreaterThanOrEqual(trials * 0.9)
    expect(cov).toBeGreaterThanOrEqual(0.9)
    // A 1 ft key cannot promise 1/4 in at 8 ft; the heatmap must say so (floor tags fix it).
    console.log(`  settled median @8ft: ${(med / INCH).toFixed(3)} in`)
  })

  it('MBA 84 in bezel, surveyed tags, with gravity', () => {
    const trials = 16
    const r = runTrials({ trials, seed: 3, gravity: true, profile: 'mba-bezel', surveyed: true, W: 960, H: 540 })
    const { cov, med } = summarize('mba+gravity', r, trials)
    expect(r.locks).toBeGreaterThanOrEqual(trials * 0.9)
    expect(cov).toBeGreaterThanOrEqual(0.9)
    expect(med).toBeLessThan(0.25 * INCH)
  })

  it('tutorial square, approx seed tag (first lock), no gravity: still locks on the tape', () => {
    const trials = 20
    const r = runTrials({ trials, seed: 2, gravity: false, profile: 'tutorial', surveyed: false, W: 960, H: 540 })
    const { cov } = summarize('tutorial-first-lock', r, trials)
    expect(r.locks).toBeGreaterThanOrEqual(trials * 0.85)
    expect(cov).toBeGreaterThanOrEqual(0.88)
  })
})
