// Focal-length self-calibration from the key itself. Each distinct viewpoint contributes a chi2
// curve over focal scales; the sum is fitted with a parabola. Frontal views give flat curves and
// add nothing; oblique views pin the focal length. No checkerboard needed.

export const FOCAL_SCALES = [0.94, 0.97, 1, 1.03, 1.06]

export interface FocalEstimate {
  /** Best focal scale relative to the K the curves were measured with. */
  scale: number
  /** 1-sigma relative uncertainty of the scale (inflated for frame correlation). */
  sigma: number
  views: number
  /** True once the estimate is tight enough to apply. */
  converged: boolean
}

export class FocalCalibrator {
  private sum = FOCAL_SCALES.map(() => 0)
  private views: [number, number, number][] = []
  /** Minimum camera move (m) between contributing views. */
  minMove = 0.15
  /** Correlation inflation: static tape errors repeat across views. */
  inflate = 1.5
  minViews = 6
  target = 0.006

  reset() {
    this.sum = FOCAL_SCALES.map(() => 0)
    this.views = []
  }

  /** Is this viewpoint far enough from previous ones to count as new evidence? */
  wants(C: [number, number, number]) {
    return this.views.every((v) => Math.hypot(v[0] - C[0], v[1] - C[1], v[2] - C[2]) > this.minMove)
  }

  add(C: [number, number, number], chi2: number[], dof: number) {
    // Normalize by this frame's own variance factor so one noisy frame cannot dominate.
    const s0sq = Math.max(0.35 ** 2, chi2[2] / Math.max(1, dof))
    chi2.forEach((c, i) => (this.sum[i] += c / s0sq))
    this.views.push(C)
  }

  estimate(): FocalEstimate | null {
    if (this.views.length < 2) return null
    // Least-squares parabola y = a x^2 + b x + c on x = scale - 1.
    const xs = FOCAL_SCALES.map((s) => s - 1)
    let S0 = 0, S1 = 0, S2 = 0, S3 = 0, S4 = 0, T0 = 0, T1 = 0, T2 = 0
    xs.forEach((x, i) => {
      const y = this.sum[i]
      S0 += 1; S1 += x; S2 += x * x; S3 += x ** 3; S4 += x ** 4
      T0 += y; T1 += x * y; T2 += x * x * y
    })
    const M = [[S4, S3, S2], [S3, S2, S1], [S2, S1, S0]]
    const v = [T2, T1, T0]
    const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    const D = det(M)
    if (Math.abs(D) < 1e-18) return null
    const col = (k: number) => M.map((row, r) => row.map((x, c) => (c === k ? v[r] : x)))
    const a = det(col(0)) / D, b = det(col(1)) / D
    if (a <= 0) return { scale: 1, sigma: Infinity, views: this.views.length, converged: false }
    const x0 = Math.max(-0.08, Math.min(0.08, -b / (2 * a)))
    const sigma = this.inflate / Math.sqrt(a)
    return { scale: 1 + x0, sigma, views: this.views.length, converged: this.views.length >= this.minViews && sigma < this.target && Math.abs(x0) < 0.06 }
  }
}
