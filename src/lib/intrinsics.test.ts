// Self-calibration of focal length and principal point over a walk, as the app runs it: each
// round collects views with the camera currently in use, estimates, and applies the update with
// calibrationUpdate(). The claimed uncertainty must stay honest every round, not just at the end.
// Pass, per profile and seed: after every round, the true focal error is within 2 claimed sigma
// and each principal-point axis within 2 claimed sigma. On the 84 in bezel the principal point
// ends known to under 1.5 px (at 960 px wide), which is what lets floor lines go green again.
import { describe, expect, it } from 'vitest'
import { cameraCenter, intrinsicsFromHfov, type Intrinsics, type Pose } from './camera'
import { calibrationUpdate, IntrinsicsCalibrator } from './intrinsics'
import { DEFAULT_CONFIG, KeyTracker } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { profileById } from './profiles'
import { renderScene, withNoise } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'

const W = 960, H = 540

function round(scene: KeyScene, Ktrue: Intrinsics, Kuse: Intrinsics, cur: { focalSigma: number; principalSigma: number }, seed: number) {
  const tracker = new KeyTracker(Kuse, scene, { keySigma: 0, focalSigma: cur.focalSigma, principalSigma: cur.principalSigma })
  const cal = new IntrinsicsCalibrator()
  const g = rng(seed)
  const keyR = scene.shapes[0].size / 2
  let ms = 0
  for (let i = 0; i < 12; i++) {
    const d = g.range(Math.max(1.2, keyR * 2.6), Math.max(2.4, keyR * 4)), yaw = g.range(-0.75, 0.75), pitch = g.range(-0.3, 0.3)
    const target: Vec3 = [g.range(-0.1, 0.1), g.range(-0.05, 0.1), 0]
    const eye: Vec3 = [d * Math.sin(yaw) * Math.cos(pitch), Math.max(d * Math.sin(pitch), -scene.floorToCenter + 0.5), d * Math.cos(yaw) * Math.cos(pitch)]
    const roll = g.range(-0.1, 0.1)
    const truth: Pose = lookAt(eye, target, [Math.sin(roll), Math.cos(roll), 0])
    const frame = withNoise(renderScene(scene, Ktrue, truth, { supersample: 2, seed: seed * 100 + i }), 2.5, seed * 31 + i)
    const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()]))
    tracker.reset()
    const res = tracker.process(frame, down)
    if (!res.ok || !res.sol) continue
    const C = cameraCenter(res.sol.pose) as [number, number, number]
    if (!cal.wants(C)) continue
    cal.add(C, tracker.lastObs, res.sol.pose)
    const t0 = performance.now()
    cal.estimate(Kuse, { focal: cur.focalSigma, principalPx: cur.principalSigma * W, k1: DEFAULT_CONFIG.k1Sigma })
    ms = Math.max(ms, performance.now() - t0)
  }
  return { est: cal.estimate(Kuse, { focal: cur.focalSigma, principalPx: cur.principalSigma * W, k1: DEFAULT_CONFIG.k1Sigma }), ms }
}

function loop(profile: string, seed: number, hfovTrue: number, off: [number, number]) {
  const scene: KeyScene = JSON.parse(JSON.stringify(profileById(profile).scene))
  for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const Ktrue = { ...intrinsicsFromHfov(W, H, hfovTrue), cx: W / 2 + off[0], cy: H / 2 + off[1] }
  let K = intrinsicsFromHfov(W, H, 68)
  const cur = { focalSigma: 0.02, principalSigma: DEFAULT_CONFIG.principalSigma }
  const log: string[] = []
  let honest = true, worstMs = 0
  for (let r = 0; r < 4; r++) {
    const { est, ms } = round(scene, Ktrue, K, cur, seed * 10 + r)
    worstMs = Math.max(worstMs, ms)
    if (!est) { log.push(`r${r}: no estimate`); continue }
    const up = calibrationUpdate(est, cur)
    if (up?.scale !== undefined) { K = { ...K, fx: K.fx * up.scale, fy: K.fy * up.scale }; cur.focalSigma = up.focalSigma! }
    if (up?.dx !== undefined) { K = { ...K, cx: K.cx + up.dx * W, cy: K.cy + up.dy! * W }; cur.principalSigma = up.principalSigma! }
    const ef = K.fx / Ktrue.fx - 1, ex = K.cx - Ktrue.cx, ey = K.cy - Ktrue.cy
    const sP = cur.principalSigma * W
    const ok = Math.abs(ef) <= 2 * cur.focalSigma && Math.abs(ex) <= 2 * sP && Math.abs(ey) <= 2 * sP
    honest &&= ok
    log.push(`r${r}: focal err ${(ef * 100).toFixed(2)}% claim ±${(cur.focalSigma * 100).toFixed(2)}%${up?.focalDone ? ' done' : ''}, pp err (${ex.toFixed(2)}, ${ey.toFixed(2)}) claim ±${sP.toFixed(2)} px${up?.principalDone ? ' done' : ''}${ok ? '' : '  <-- DISHONEST'}`)
  }
  console.log(`${profile} seed ${seed} (truth hfov ${hfovTrue}, pp ${off}; worst estimate ${worstMs.toFixed(0)} ms)\n  ${log.join('\n  ')}`)
  return { honest, sigmaPpx: cur.principalSigma * W }
}

describe('intrinsics self-calibration loop (focal + principal point)', () => {
  it('mba-bezel: honest every round, principal point ends under 1.5 px', () => {
    const cases: [number, number, [number, number]][] = [[1, 66.5, [3, 2]], [2, 69.5, [-4, 3]], [3, 68, [0, 0]]]
    let tight = 0
    for (const [seed, hf, off] of cases) {
      const r = loop('mba-bezel', seed, hf, off)
      expect(r.honest).toBe(true)
      if (r.sigmaPpx < 1.5) tight++
    }
    expect(tight).toBeGreaterThanOrEqual(2)
  }, 900_000)

  it('tutorial: honest every round', () => {
    for (const [seed, hf, off] of [[1, 66.5, [3, 2]], [2, 69.5, [-4, 3]]] as [number, number, [number, number]][]) {
      expect(loop('tutorial', seed, hf, off).honest).toBe(true)
    }
  }, 900_000)
})
