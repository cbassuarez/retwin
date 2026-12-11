// Self-calibration check: the phone's real focal length differs from the assumed one by ~4%.
// Pass: the estimate lands within 2 sigma of the truth and sigma is under 1%, over several seeds.
import { describe, expect, it } from 'vitest'
import { cameraCenter, intrinsicsFromHfov, type Pose } from './camera'
import { FocalCalibrator, FOCAL_SCALES } from './focal'
import { KeyTracker } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { profileById } from './profiles'
import { renderScene, withNoise } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'

function run(seed: number) {
  const scene: KeyScene = JSON.parse(JSON.stringify(profileById('tutorial').scene))
  for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const W = 960, H = 540
  const Ktrue = intrinsicsFromHfov(W, H, 66)
  const Kassumed = intrinsicsFromHfov(W, H, 68)
  const tracker = new KeyTracker(Kassumed, scene, { keySigma: 0 })
  const cal = new FocalCalibrator()
  const g = rng(seed)
  for (let i = 0; i < 14; i++) {
    const d = g.range(1.2, 2.4), yaw = g.range(-0.75, 0.75), pitch = g.range(-0.3, 0.35)
    const target: Vec3 = [g.range(-0.1, 0.1), g.range(-0.05, 0.1), 0]
    const eye: Vec3 = [d * Math.sin(yaw) * Math.cos(pitch), d * Math.sin(pitch), d * Math.cos(yaw) * Math.cos(pitch)]
    const truth: Pose = lookAt(eye, target)
    const frame = withNoise(renderScene(scene, Ktrue, truth, { supersample: 2, seed: seed * 100 + i }), 2.5, seed * 31 + i)
    const down = v3.normalize(m3.mulVec(truth.R, [0, -1, 0]))
    tracker.reset()
    const res = tracker.process(frame, down)
    if (!res.ok || !res.sol) continue
    const C = cameraCenter(res.sol.pose) as [number, number, number]
    if (!cal.wants(C)) continue
    const curve = tracker.focalProbe(FOCAL_SCALES)
    if (curve) cal.add(C, curve, res.sol.dof)
  }
  const est = cal.estimate()!
  const truthScale = Ktrue.fx / Kassumed.fx
  return { est, truthScale }
}

describe('focal self-calibration', () => {
  it('recovers a 4% focal error from the 1 ft square', () => {
    let within = 0
    const seeds = [1, 2, 3, 4]
    for (const s of seeds) {
      const { est, truthScale } = run(s)
      const z = (est.scale - truthScale) / est.sigma
      console.log(`seed ${s}: views ${est.views}, scale ${est.scale.toFixed(4)} ± ${(est.sigma * 100).toFixed(2)}% vs truth ${truthScale.toFixed(4)} (z ${z.toFixed(2)}), converged ${est.converged}`)
      expect(est.sigma).toBeLessThan(0.01)
      if (Math.abs(z) <= 2) within++
    }
    expect(within).toBeGreaterThanOrEqual(seeds.length - 1)
  })
})
