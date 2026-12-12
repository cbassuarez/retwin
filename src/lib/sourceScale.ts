import { compareDimensions, validSourceDimensions, type SourceDimensions, type Triangle } from './sourceDimensions'
import { limit } from './sourceReview'

/** The scale always comes from A–B alone. Keep the uncorrected triangle
 * and actual recut vertices so residuals can be recomputed on receipt. */
export type SourceScale = {
  factor: number
  before: SourceDimensions
  after: Triangle
  cut: number
}

export const scaleNotice = 'Scale adjusted from A–B. Preview only.'

export function scaleCandidate(data: SourceDimensions): number | undefined {
  if (!validSourceDimensions(data)) return
  const { lengths, status } = compareDimensions(data, limit)
  const [ab,ac,bc] = data.measured
  if (status !== 'scale' || ab == null || ac == null || bc == null) return
  // Never search for a better ratio using the two check distances. Respect
  // the same five percent range as the independently measured circular face.
  const factor = ab / lengths[0]
  if (Math.abs(ab-lengths[0]) <= limit + 1e-10 || Math.abs(factor-1) > .05 + 1e-12) return
  if (Math.abs(ac-lengths[1]*factor) > limit + 1e-10 ||
      Math.abs(bc-lengths[2]*factor) > limit + 1e-10) return
  return factor
}

export function validSourceScale(value: SourceScale) {
  if (!value || !Number.isFinite(value.cut) || value.cut < 0 || value.cut >= 1000 ||
      !Number.isFinite(value.factor)) return false
  const { factor, before, after } = value
  const expected = scaleCandidate(before)
  if (expected == null || Math.abs(expected-factor) > 1e-10) return false
  const recut: SourceDimensions = { points: after, measured: before.measured }
  if (!validSourceDimensions(recut)) return false
  // The same 0.5 mm tolerance used by floorContours when joining vertices.
  // Check the actual recut spans again, including any rounding or taper.
  return after.every(([x,z],i) => Math.hypot(x-factor*before.points[i][0], z-factor*before.points[i][1]) <= .0005) &&
    compareDimensions(recut,limit).status === 'within'
}
