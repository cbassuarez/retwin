import { compareDimensions, validSourceDimensions, type Landmark, type SourceDimensions, type Triangle } from './sourceDimensions'
import { limit } from './sourceReview'

/** Direct measurement on the frozen, adjusted section. Never a scale input. */
export type ExtraSpan = { points: [Landmark, Landmark]; measured: number }

/** The scale always comes from A–B alone. Keep the uncorrected triangle
 * and actual recut vertices so residuals can be recomputed on receipt. */
export type SourceScale = {
  factor: number
  before: SourceDimensions
  after: Triangle
  cut: number
  extra?: ExtraSpan
  previous?: ExtraSpan[]
}

export const scaleNotice = 'Scale adjusted from A–B. Preview only.'
export const scaleDisagreement = 'Source measurements disagree. Preview only.'

const separation = ([x,z]: Landmark, [u,v]: Landmark) => Math.hypot(x-u, z-v)

export function spanResult({ points: [start, end], measured }: ExtraSpan) {
  const adjusted = separation(start, end)
  const difference = adjusted - measured
  return { adjusted, difference, disagrees: Math.abs(difference) > limit + 1e-10 }
}

function validExtra({ after, extra }: SourceScale) {
  if (extra === undefined) return true
  if (!extra || !Array.isArray(extra.points) || extra.points.length !== 2 ||
      !extra.points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) < 1000)) ||
      !Number.isFinite(extra.measured) || extra.measured <= 0 || extra.measured >= 1000) return false
  // D must be a different spot. A four-corner room can reuse one original
  // corner as the far end, in which case its coordinates must be identical.
  const [d, end] = extra.points
  return separation(d, end) >= .4 && after.every(p => separation(p,d) >= .1) &&
    after.every(p => separation(p,end) === 0 || separation(p,end) >= .1)
}

// Keep the latest reading in the original field for existing plans. Earlier
// readings stay in acquisition order and cannot be averaged out or overwritten.
export const maxReadings = 64
export function addReading(scale: SourceScale, extra: ExtraSpan): SourceScale {
  if (!scale.extra) return {...scale, extra}
  const previous = [...(scale.previous ?? []), scale.extra]
  if (previous.length >= maxReadings) throw Error('Too many source readings')
  return {...scale, previous, extra}
}

export function scaleConflict(scale: SourceScale) {
  return !!scale.extra && (spanResult(scale.extra).disagrees ||
    !!scale.previous?.some(reading => spanResult(reading).disagrees))
}

export function validScaleNote(scale: SourceScale, note?: string) {
  return scaleConflict(scale) ? note === scaleDisagreement :
    note === scaleNotice || note === 'The original floor or edges need a separate check. Preview only.'
}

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
  if (!validSourceDimensions(recut) || !validExtra(value)) return false
  if (value.previous !== undefined && (!value.extra || !Array.isArray(value.previous) ||
    value.previous.length >= maxReadings || !value.previous.every(extra => extra && validExtra({...value, extra})))) return false
  // The same 0.5 mm tolerance used by floorContours when joining vertices.
  // Check the actual recut spans again, including any rounding or taper.
  return after.every(([x,z],i) => Math.hypot(x-factor*before.points[i][0], z-factor*before.points[i][1]) <= .0005) &&
    compareDimensions(recut,limit).status === 'within'
}
