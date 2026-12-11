// Soak: a long walk through the same loop the app runs (sequential frames, settling, the lock
// state machine), with a camera whose focal length and optical centre are not what the app
// assumes. Counts what a person taping would be misled by:
//   - false locks: frames shown "locked" where a floor point's true error is outside its own band
//   - green lies: points drawn green whose true error is over the green tolerance
//   - flicker: grade changes per point while the phone is held still
// Pass: false locks under 5% of locked point-frames, no green lies, flicker under 1 change per
// point per 10 still frames.
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Pose } from './camera'
import { DEFAULT_CONFIG, KeyTracker } from './keying'
import { gradeSticky as sticky, type Grade } from './layout'
import { m3, rng, v3, type Vec3 } from './linalg'
import { INCH, profileById } from './profiles'
import { renderScene, withNoise } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'

const W = 960, H = 540


function soak(profile: string, seed: number, frames: number) {
  const prof = profileById(profile)
  const scene: KeyScene = JSON.parse(JSON.stringify(prof.scene))
  for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const g = rng(seed)
  // The phone: 1.2% longer focal than assumed, optical centre (+3, -2) px. Unknown to the app.
  const Kapp = intrinsicsFromHfov(W, H, 68)
  const Ktrue = { ...Kapp, fx: Kapp.fx * 1.012, fy: Kapp.fy * 1.012, cx: Kapp.cx + 3, cy: Kapp.cy - 2 }
  const tracker = new KeyTracker(Kapp, scene, { focalSigma: 0.02, principalSigma: DEFAULT_CONFIG.principalSigma })
  const tol = { green: 0.25 * INCH, yellow: 0.75 * INCH }
  const floorY = -scene.floorToCenter
  const pts: { X: Vec3; n: Vec3 }[] = [
    { X: [0.4, floorY, 0.4], n: [0, 1, 0] }, { X: [-0.8, floorY, 0.9], n: [0, 1, 0] }, { X: [1.2, floorY, 1.6], n: [0, 1, 0] },
    { X: [-1.1, 0.25, 0], n: [0, 0, 1] }, { X: [1.3, -0.4, 0], n: [0, 0, 1] },
  ]
  const keyR = scene.shapes[0].size / 2
  const d0 = Math.max(1.5, keyR * 3)
  let goodRun = 0, locked = 0, lockedPts = 0, falseLock = 0, greenLie = 0, stillPts = 0, flips = 0, maxErrGreen = 0
  const prevGrade: (Grade | undefined)[] = pts.map(() => undefined)
  let yaw = 0, pitch = 0.1, still = 0
  for (let i = 0; i < frames; i++) {
    // Walk: move for a while, then hold still to tape (as a person does).
    const moving = Math.floor(i / 12) % 2 === 0
    if (moving) { yaw += 0.035 * (Math.floor(i / 48) % 2 ? -1 : 1); pitch += 0.01 * Math.sin(i / 7) }
    still = moving ? 0 : still + 1
    const shake = moving ? 0.004 : 0.0012
    const eye: Vec3 = [d0 * Math.sin(yaw), Math.max(d0 * Math.sin(pitch), floorY + 0.6) + shake * g.gauss(), d0 * Math.cos(yaw)]
    const target: Vec3 = [shake * 4 * g.gauss(), -0.1 + shake * 4 * g.gauss(), 0]
    const truth: Pose = lookAt(eye, target)
    const frame = withNoise(renderScene(scene, Ktrue, truth, { supersample: 1, noise: 0, seed: seed * 7 + i }), 2.5, seed * 1000 + i)
    const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()]))
    const res = tracker.process(frame, down)
    goodRun = res.ok && res.flags.length === 0 && res.consistency < 2 ? goodRun + 1 : 0
    if (!res.ok || !res.sol) continue
    const sol = tracker.settle(res.sol, moving).sol
    if (goodRun < 5) continue
    locked++
    pts.forEach((p, k) => {
      const u = project(Kapp, sol.pose, p.X)
      if (!u || u[0] < 0 || u[1] < 0 || u[0] > W || u[1] > H) return
      const phys = pixelToPlane(Ktrue, truth, u, p.n, v3.dot(p.n, p.X))
      const e = tracker.errorAt(p.X, p.n)
      if (!phys || !e) return
      const err = v3.norm(v3.sub(phys, p.X))
      lockedPts++
      if (err > e.r95) falseLock++
      const gr = sticky(e.r95, tol, prevGrade[k])
      if (gr === 'ok') { maxErrGreen = Math.max(maxErrGreen, err); if (err > tol.green) greenLie++ }
      if (still > 3) { stillPts++; if (prevGrade[k] !== undefined && gr !== prevGrade[k]) flips++ }
      prevGrade[k] = gr
    })
  }
  const out = { locked, lockedPts, falseLockRate: falseLock / Math.max(1, lockedPts), greenLie, flickerPer10: (10 * flips) / Math.max(1, stillPts), maxErrGreen: maxErrGreen / INCH }
  console.log(`${profile} seed ${seed}: ${frames} frames, locked ${locked}, false locks ${(out.falseLockRate * 100).toFixed(1)}% of ${lockedPts} point-frames, green lies ${greenLie} (worst green ${out.maxErrGreen.toFixed(3)} in), flicker ${out.flickerPer10.toFixed(2)} per 10 still frames`)
  return out
}

describe('soak: long walk with an unknown camera', () => {
  for (const profile of ['mba-bezel', 'tutorial']) {
    it(`${profile}: no confident wrong answers`, () => {
      const r = soak(profile, 5, Number(process.env.SOAK_FRAMES ?? 144))
      expect(r.locked).toBeGreaterThan(20)
      expect(r.falseLockRate).toBeLessThan(0.05)
      expect(r.greenLie).toBe(0)
      expect(r.flickerPer10).toBeLessThan(1)
    }, Math.max(900_000, Number(process.env.SOAK_FRAMES ?? 144) * 2000))
  }
})
