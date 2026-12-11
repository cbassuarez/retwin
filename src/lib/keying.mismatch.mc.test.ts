// Monte Carlo with model mismatch: the frames come from a camera the solver does not model
// (lens distortion, off-centre optical axis, rolling shutter, motion blur, 4:2:0 colour, low
// light). The plain Monte Carlo renders with the solver's own ideal camera, so it cannot show
// what happens when that model is wrong.
//
// Pass, per case: among frames the app would show graded (no flags, consistency < 2, and the
// gyro not over 6°/s; above that the app draws lines ungraded, "hold still"), predicted 95% radii
// contain the true error at least 90% of the time. Realistic still cases must also lock (graded
// on at least 80% of frames). LIMIT cases are beyond the engine's prior for a single frame; only
// the calibration walk catches them (intrinsics.test.ts). They are reported, not asserted.
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Intrinsics, type Pose } from './camera'
import { GRADE_MAX_RATE } from './gravity'
import { DEFAULT_CONFIG, KeyTracker } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { INCH, profileById } from './profiles'
import { renderScene, withNoise, type Frame } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'
import { chroma420, pxPerSecond, renderMotionBlur, renderRollingShutter } from '../test/mismatch'

interface Case {
  name: string
  /** Realistic for an iPhone main camera in Safari; must still lock. */
  realistic: boolean
  /** The true camera, given the ideal one; may draw from the trial's random stream. */
  K?: (K: Intrinsics, g: ReturnType<typeof rng>) => Intrinsics
  motion?: { kind: 'rs' | 'blur'; pxPerS: number }
  chroma?: boolean
  exposure?: number
  noise?: number
  /** Trials as a multiple of MISMATCH_TRIALS (a borderline case needs more to decide). */
  trialsX?: number
}

const W = 960, H = 540
// Image motion at the centre for a turn at the grading limit (3% under it).
const LIMIT_PX = intrinsicsFromHfov(W, H, 68).fx * Math.tan((GRADE_MAX_RATE * Math.PI) / 180) * 0.97

export function runMismatch(profile: string, c: Case, trials: number, seed: number) {
  const prof = profileById(profile)
  const scene: KeyScene = JSON.parse(JSON.stringify(prof.scene))
  for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const g = rng(seed)
  const K0 = intrinsicsFromHfov(W, H, 68)
  const floorY = -scene.floorToCenter
  const pts: { X: Vec3; n: Vec3 }[] = [
    { X: [0.6, 0, 0], n: [0, 0, 1] },
    { X: [-1.2, 0.3, 0], n: [0, 0, 1] },
    { X: [2.44, 0, 0], n: [0, 0, 1] },
    { X: [0.5, floorY, 0.5], n: [0, 1, 0] },
    { X: [-1.2, floorY, 0.6], n: [0, 1, 0] },
    { X: [2.3, floorY, 0.8], n: [0, 1, 0] },
    { X: [-2.3, floorY, 0.8], n: [0, 1, 0] },
  ]
  let locks = 0, accepted = 0
  const acc: { err: number; r95: number }[] = []
  const all: { err: number; r95: number }[] = []
  const cons: number[] = []
  const flagCount = new Map<string, number>()
  for (let i = 0; i < trials; i++) {
    const keyR = (prof.scene.shapes[0].size / 2) * 1.2
    const d = g.range(Math.max(1.4, keyR * 2.2), Math.max(3.2, keyR * 4))
    const yaw = g.range(-0.6, 0.6), pitch = g.range(-0.25, 0.3)
    const target: Vec3 = [g.range(-0.08, 0.08), g.range(-0.05, 0.12), 0]
    const eye: Vec3 = [target[0] + d * Math.sin(yaw) * Math.cos(pitch), target[1] + d * Math.sin(pitch), d * Math.cos(yaw) * Math.cos(pitch)]
    eye[1] = Math.max(eye[1], floorY + 0.5)
    const roll = g.range(-0.08, 0.08)
    const truth: Pose = lookAt(eye, target, [Math.sin(roll), Math.cos(roll), 0])
    const Ktrue = c.K ? c.K(K0, g) : K0
    const ro = { supersample: 2, noise: 0, seed: seed * 1000 + i, exposure: c.exposure }
    let clean: Frame
    if (c.motion) {
      // Random direction of turn; speed given as image motion at the centre.
      const w = pxPerSecond(Ktrue, c.motion.pxPerS), a = g.range(0, 2 * Math.PI)
      const rate: [number, number] = [w * Math.cos(a), w * Math.sin(a)]
      clean = c.motion.kind === 'rs'
        ? renderRollingShutter(scene, Ktrue, truth, rate, 0.022, ro)
        : renderMotionBlur(scene, Ktrue, truth, rate, 0.016, ro)
    } else clean = renderScene(scene, Ktrue, truth, ro)
    if (c.chroma) clean = chroma420(clean)
    const frame = withNoise(clean, c.noise ?? 2.5, i * 7919 + 1)
    // The app assumes a centred pinhole with no distortion; focal known to 0.5%.
    const Kest = { ...K0 }
    const fe = 1 + 0.005 * g.gauss()
    Kest.fx *= fe; Kest.fy *= fe
    const tracker = new KeyTracker(Kest, scene, { keySigma: 0, focalSigma: 0.005 })
    const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()]))
    const res = tracker.process(frame, down)
    if (!res.ok || !res.sol) continue
    locks++
    cons.push(res.consistency)
    for (const f of res.flags) { const k = f.slice(0, 60); flagCount.set(k, (flagCount.get(k) ?? 0) + 1) }
    // The app's rule: above GRADE_MAX_RATE on the gyro, lines are drawn ungraded.
    const imuMoving = c.motion ? (pxPerSecond(Ktrue, c.motion.pxPerS) * 180) / Math.PI > GRADE_MAX_RATE : false
    const ok = res.flags.length === 0 && res.consistency < 2 && !imuMoving
    if (ok) accepted++
    for (const p of pts) {
      const u = project(Kest, res.sol.pose, p.X)
      if (!u || u[0] < 0 || u[1] < 0 || u[0] > W || u[1] > H) continue
      const phys = pixelToPlane(Ktrue, truth, u, p.n, v3.dot(p.n, p.X))
      if (!phys) continue
      const s = { err: v3.norm(v3.sub(phys, p.X)), r95: tracker.errorAt(p.X, p.n)!.r95 }
      all.push(s)
      if (ok) acc.push(s)
    }
  }
  const cov = (ss: { err: number; r95: number }[]) => (ss.length ? ss.filter((s) => s.err <= s.r95).length / ss.length : NaN)
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
  const q = (a: number[], f: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))]
  const out = {
    // Sharpness: the 95th percentile of true error over predicted radius. 1 = calibrated,
    // below 1 = bars wider than needed (coverage alone cannot see that), above 1 = overconfident.
    p95ratio: acc.length ? q(acc.map((s) => s.err / s.r95), 0.95) : NaN,
    locks, accepted, trials,
    covAll: cov(all), covAccepted: cov(acc),
    medErr: med(acc.map((s) => s.err)) / INCH, medR95: med(acc.map((s) => s.r95)) / INCH,
    consistency: med(cons),
    flags: [...flagCount.entries()].map(([k, n]) => `${n}× ${k}`),
  }
  console.log(
    `${profile} | ${c.name.padEnd(28)} | lock ${locks}/${trials} accepted ${accepted} | coverage accepted ${(out.covAccepted * 100).toFixed(0)}% all ${(out.covAll * 100).toFixed(0)}% | p95 err/r95 ${out.p95ratio.toFixed(2)} | ` +
      `median err ${out.medErr.toFixed(3)} in vs r95 ${out.medR95.toFixed(3)} in | consistency ${out.consistency?.toFixed(2)}` +
      (out.flags.length ? `\n    flags: ${out.flags.join(' | ')}` : ''),
  )
  return out
}

const shift = (dx: number, dy: number) => (K: Intrinsics) => ({ ...K, cx: K.cx + dx, cy: K.cy + dy })
const radial = (k1: number) => (K: Intrinsics) => ({ ...K, k1 })
// Draws from the engine's own priors (DEFAULT_CONFIG): if the propagation is right, these are covered.
const P_SIG = DEFAULT_CONFIG.principalSigma * W, K1_SIG = DEFAULT_CONFIG.k1Sigma
const drawn = (K: Intrinsics, g: ReturnType<typeof rng>) => ({ ...K, cx: K.cx + P_SIG * g.gauss(), cy: K.cy + P_SIG * g.gauss(), k1: K1_SIG * g.gauss() })

export const CASES: Case[] = [
  { name: 'control (ideal camera)', realistic: true },
  { name: '4:2:0 chroma', realistic: true, chroma: true },
  { name: 'intrinsics drawn from prior', realistic: true, K: drawn },
  { name: 'barrel k1 -0.01 (2σ)', realistic: true, K: radial(-0.01) },
  { name: 'pincushion k1 +0.01 (2σ)', realistic: true, K: radial(0.01) },
  { name: 'axis off-centre +6,-6 px (1.6σ)', realistic: true, K: shift(6, -6) },
  { name: 'LIMIT axis +12,-8 px (3σ)', realistic: false, K: shift(12, -8) },
  { name: 'hand tremor, rolling shutter 30 px/s', realistic: true, motion: { kind: 'rs', pxPerS: 30 } },
  { name: 'hand tremor, motion blur 30 px/s', realistic: true, motion: { kind: 'blur', pxPerS: 30 } },
  // The fastest turn the app still grades (GRADE_MAX_RATE), and one it must not grade.
  { name: 'at the grading limit, rolling shutter', realistic: true, motion: { kind: 'rs', pxPerS: LIMIT_PX }, trialsX: 2 },
  { name: 'slow turn, rolling shutter 70 px/s', realistic: false, motion: { kind: 'rs', pxPerS: 70 } },
  { name: 'pan, rolling shutter 150 px/s', realistic: false, motion: { kind: 'rs', pxPerS: 150 } },
  { name: 'pan, motion blur 150 px/s', realistic: false, motion: { kind: 'blur', pxPerS: 150 } },
  { name: 'low light (0.45, noise 7)', realistic: true, exposure: 0.45, noise: 7, chroma: true },
  { name: 'LIMIT barrel k1 -0.04 (8σ)', realistic: false, K: radial(-0.04) },
  { name: 'LIMIT axis off-centre 40 px (10σ)', realistic: false, K: shift(40, 0) },
]

const TRIALS = Number(process.env.MISMATCH_TRIALS ?? 14)

describe('keying under camera-model mismatch', () => {
  for (const profile of ['mba-bezel', 'tutorial']) {
    for (const c of CASES) {
      if (profile === 'tutorial' && c.name.startsWith('LIMIT')) continue
      it(`${profile}: ${c.name}`, () => {
        const r = runMismatch(profile, c, TRIALS * (c.trialsX ?? 1), 11 + CASES.indexOf(c))
        if (c.name.startsWith('LIMIT')) return
        // Never silently wrong: what the app grades must be honest.
        if (r.accepted >= 3) expect(r.covAccepted).toBeGreaterThanOrEqual(0.9)
        // When the camera really is drawn from the engine's prior, the bars must also be sharp:
        // no more than twice as wide as the errors they cover.
        if (c.name === 'intrinsics drawn from prior') expect(r.p95ratio).toBeGreaterThanOrEqual(0.5)
        // Realistic phone conditions must still lock.
        if (c.realistic) expect(r.accepted).toBeGreaterThanOrEqual(Math.ceil(TRIALS * (c.trialsX ?? 1) * 0.8))
      }, 600_000)
    }
  }
})
