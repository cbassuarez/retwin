// Self-calibration of the camera intrinsics from the key, over the survey walk.
//
// One view of a flat key cannot tell a principal point a few pixels off-centre from the phone
// being turned a fraction of a degree: the pose absorbs it, the key still fits, and points away
// from the wall (the floor) move. Oblique views from different places separate them: each view
// of a plane gives two constraints on the intrinsics (Zhang 2000).
//
// Each distinct viewpoint contributes what it knows about the shared intrinsics with its own pose
// profiled out (the Schur complement the pose solver returns, and the matching gradient). Summed
// with Gaussian priors, that is one Gauss-Newton step of a MAP bundle adjustment of focal length,
// principal point and k1 around the intrinsics in use. The app applies the step once it is
// tight, and the next round re-linearises around the new values.

import type { Intrinsics, Pose } from './camera'
import { refinePose, type Observation } from './pose'

export interface IntrinsicsPrior {
  /** Relative focal-length sigma. */
  focal: number
  /** Principal-point sigma, px at this image size. */
  principalPx: number
  k1: number
}

export interface IntrinsicsEstimate {
  /** Best focal scale relative to the K in use, and its 1-sigma (relative). */
  scale: number
  sigma: number
  /** Best principal-point offset (px) and 1-sigma (px, the larger axis). */
  dx: number
  dy: number
  sigmaP: number
  /** Best k1 change and its 1-sigma. */
  dk1: number
  sigmaK1: number
  views: number
  /** Long side (px) of the image the estimate is for. */
  L: number
  /** Focal estimate tight enough to apply. */
  converged: boolean
  /** Principal-point estimate tight enough to apply. */
  principalConverged: boolean
}

/** Solve a small dense linear system (Gaussian elimination, partial pivoting). */
export function solveN(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((r, i) => [...r, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-300) return null
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((r, i) => r[n] / r[i])
}

function invN(A: number[][]): number[][] | null {
  const n = A.length
  const cols = A.map((_, j) => solveN(A, A.map((__, i) => (i === j ? 1 : 0))))
  if (cols.some((c) => !c)) return null
  return A.map((_, i) => A.map((__, j) => cols[j]![i]))
  void n
}

/** Intrinsics moved by a step [focal (relative), cx (px), cy (px), k1]. */
export function applyIntrinsics(K: Intrinsics, th: number[]): Intrinsics {
  const s = 1 + th[0]
  return { ...K, fx: K.fx * s, fy: K.fy * s, cx: K.cx + th[1], cy: K.cy + th[2], k1: K.k1 + th[3] }
}

interface View {
  C: [number, number, number]
  obs: Observation[]
  pose: Pose
}

export class IntrinsicsCalibrator {
  private views: View[] = []
  private cache: { key: string; est: IntrinsicsEstimate | null } | null = null
  /** Minimum camera move (m) between contributing views. */
  minMove = 0.15
  /** Most views kept (oldest dropped). */
  maxViews = 24
  /** Correlation inflation: static tape errors repeat across views. */
  inflate = 1.5
  minViews = 6
  /** Focal: converged below this relative sigma. */
  target = 0.006
  /** Principal point: converged below this sigma, as a fraction of the long side. */
  targetP = 0.0015
  /**
   * Gauss-Newton rounds (each re-solves every view's pose at the updated intrinsics). Convergence
   * comes from the app's re-detection rounds, not from these: mutation testing found 1 round gives
   * the same estimates as 6 at a quarter of the cost. 2 keeps a margin for large first steps.
   */
  rounds = 2

  reset() {
    this.views = []
    this.cache = null
  }

  get count() {
    return this.views.length
  }

  wants(C: [number, number, number]) {
    return this.views.every((v) => Math.hypot(v.C[0] - C[0], v.C[1] - C[1], v.C[2] - C[2]) > this.minMove)
  }

  /** Keep a view: its observations (image measurements, independent of K) and its pose. */
  add(C: [number, number, number], obs: Observation[], pose: Pose) {
    if (obs.length < 12) return
    this.views.push({ C, obs: obs.slice(), pose })
    if (this.views.length > this.maxViews) this.views.shift()
    this.cache = null
  }

  /**
   * MAP estimate of the intrinsics relative to K: iterated Gauss-Newton, each round re-solving
   * every view's pose at the current intrinsics and summing what the views say with the pose
   * profiled out. Robust weights saturate on the large residuals a wrong intrinsic causes, so a
   * single step falls short; iterating removes that.
   */
  estimate(K: Intrinsics, prior: IntrinsicsPrior): IntrinsicsEstimate | null {
    const key = `${this.views.length}|${K.fx}|${K.cx}|${K.cy}|${K.k1}|${prior.focal}|${prior.principalPx}|${prior.k1}`
    if (this.cache?.key === key) return this.cache.est
    const est = this.solve(K, prior)
    this.cache = { key, est }
    return est
  }

  private solve(K0: Intrinsics, prior: IntrinsicsPrior): IntrinsicsEstimate | null {
    if (this.views.length < 2) return null
    const L = Math.max(K0.width, K0.height)
    const P = [prior.focal, prior.principalPx, prior.principalPx, prior.k1].map((s) => 1 / (s * s))
    const th = [0, 0, 0, 0]
    const poses = this.views.map((v) => v.pose)
    let cov: number[][] | null = null
    let lastStep = Infinity
    for (let round = 0; round < this.rounds; round++) {
      const K = applyIntrinsics(K0, th)
      const S = [0, 1, 2, 3].map(() => [0, 0, 0, 0]), g = [0, 0, 0, 0]
      let used = 0
      this.views.forEach((v, vi) => {
        const sol = refinePose(v.obs, K, poses[vi], { iterations: 10 })
        if (!sol?.intrinsicInfo) return
        poses[vi] = sol.pose
        // Normalize by the view's own variance factor so one noisy frame cannot dominate.
        const c = Math.max(0.35 ** 2, sol.chi2 / Math.max(1, sol.dof)) * this.inflate ** 2
        for (let i = 0; i < 4; i++) {
          g[i] += sol.intrinsicInfo.g[i] / c
          for (let j = 0; j < 4; j++) S[i][j] += sol.intrinsicInfo.S[i][j] / c
        }
        used++
      })
      if (used < 2) return null
      const I = S.map((row, i) => row.map((x, j) => x + (i === j ? P[i] : 0)))
      const grad = g.map((x, i) => x + P[i] * th[i])
      const step = solveN(I, grad.map((x) => -x))
      cov = invN(I)
      if (!step || !cov) return null
      // Damped: never more than the prior's 2 sigma in one round.
      const lim = [prior.focal, prior.principalPx, prior.principalPx, prior.k1].map((s) => 2 * s)
      for (let i = 0; i < 4; i++) th[i] += Math.max(-lim[i], Math.min(lim[i], step[i]))
      lastStep = Math.hypot(step[0] / Math.sqrt(cov[0][0]), step[1] / Math.sqrt(cov[1][1]), step[2] / Math.sqrt(cov[2][2]))
      if (lastStep < 0.05) break
    }
    if (!cov || cov.some((r, i) => !(r[i] > 0))) return null
    // Keep the result inside a sane range; a bigger one means a bad lock, not a camera.
    const df = Math.max(-0.08, Math.min(0.08, th[0]))
    const dx = Math.max(-0.05 * L, Math.min(0.05 * L, th[1])), dy = Math.max(-0.05 * L, Math.min(0.05 * L, th[2]))
    const sigma = Math.sqrt(cov[0][0]), sigmaP = Math.sqrt(Math.max(cov[1][1], cov[2][2])), sigmaK1 = Math.sqrt(cov[3][3])
    const views = this.views.length, settled = views >= this.minViews && lastStep < 0.5
    return {
      scale: 1 + df, sigma, dx, dy, sigmaP, dk1: th[3], sigmaK1, views, L,
      converged: settled && sigma < this.target && Math.abs(df) < 0.06,
      principalConverged: settled && sigmaP < this.targetP * L && Math.hypot(dx, dy) < 0.03 * L,
    }
  }
}

/** What the app should change after a calibration round. Fractions are of the image long side. */
export interface CalibrationUpdate {
  /** Multiply the focal length by this. */
  scale?: number
  focalSigma?: number
  /** The focal step was within noise: calibrated. */
  focalDone?: boolean
  /** Add to the principal point (fractions of the long side). */
  dx?: number
  dy?: number
  principalSigma?: number
  principalDone?: boolean
}

/**
 * Turn an estimate into a change the app can apply, keeping the claimed uncertainty honest.
 *
 * Edge samples are found near where the current camera predicts them, so a round's estimate
 * falls short of the truth when the camera is far off, and each round closes part of the gap.
 * The round's own sigma does not know that. The size of the step does: a big step means "not
 * there yet", so the claimed sigma is never below twice the step. Steps beyond noise are always
 * applied (they move toward the truth); a step within noise is applied only when it tightens the
 * claim, and then marks the parameter calibrated.
 */
export function calibrationUpdate(
  e: IntrinsicsEstimate,
  cur: { focalSigma: number; principalSigma: number },
  lim = { focalMin: 0.003, focalMax: 0.03, principalMin: 0.0005, principalMax: 0.01 },
): CalibrationUpdate | null {
  if (e.views < 6) return null
  const out: CalibrationUpdate = {}
  const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
  const stepF = e.scale - 1
  if (Number.isFinite(e.sigma) && Math.abs(stepF) < 0.06) {
    const sig = Math.hypot(e.sigma, 2 * stepF)
    const significant = Math.abs(stepF) > 2 * e.sigma
    if (significant || sig < 0.7 * cur.focalSigma) {
      out.scale = e.scale
      out.focalSigma = clamp(sig, lim.focalMin, lim.focalMax)
      out.focalDone = !significant
    }
  }
  const sP = e.sigmaP / e.L, stepP = Math.hypot(e.dx, e.dy) / e.L
  if (Number.isFinite(sP) && stepP < 0.03) {
    const sig = Math.hypot(sP, 2 * stepP)
    const significant = stepP > 2.5 * sP
    // Focal length and optical centre were fit jointly. When applying a settled
    // focal step anyway, keep a converged centre correction that reduces the
    // actual reported uncertainty, even if it would not warrant a separate
    // camera reset. Retain both the step penalty and the usual noise floor.
    const nextSigma = clamp(sig, lim.principalMin, lim.principalMax)
    const joint = out.focalDone && e.principalConverged && nextSigma < cur.principalSigma
    if (significant || sig < 0.7 * cur.principalSigma || joint) {
      out.dx = e.dx / e.L
      out.dy = e.dy / e.L
      out.principalSigma = nextSigma
      out.principalDone = !significant
    }
  }
  return out.scale !== undefined || out.dx !== undefined ? out : null
}

