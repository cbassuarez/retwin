import type { Vec3 } from './linalg'
import type { Placement } from './preparation'

export interface SourceRun {
  /** Fractions of length with near-floor agreement and sustained support.
   * Neither value is a probability. Segments are zero-based start indices. */
  stable: number
  support: number
  kind: 'structure' | 'secondary' | 'uncertain'
  segments: number[]
  /** Whole sample cells with a missed height probe, in edge fractions.
   * Omitted on old data or if fragmentation exceeds the display budget. */
  gaps?: [edge:number, start:number, end:number][]
}

export interface SourceReview {
  group: number
  alternatives: number[]
  unstable: number[]
  secondary: number[]
  floorMissing: boolean
  /** A detected floor can still lack sufficient level support. */
  floorUncertain?: boolean
  unitless: boolean
  runs: SourceRun[]
  /** Measured boundary at the section stays in Placement.contours. These
   * optional alternative floor contacts always have the same run order. */
  contact?: Vec3[][]
  contactRuns: number[]
  /** Five-degree sectors from +X toward +Y, seen from in front of the rim. */
  rimSupport?: boolean[]
}

export const limit = .00635
const comparisonReach = .1
type SampleGap = { worstDistance: number; distanceCapped: boolean }
export type Edge = { x: number; z: number; u: number; v: number; length: number }

// Spatial index for nearest points on finite segments. Sample each segment
// into cells at half-cell intervals so the search includes diagonal segments
// crossing a cell corner. Also used to follow one edge across height bands.
export class Edges {
  private cells = new Map<string, Edge[]>()
  private entries = 0
  private readonly cell = .05
  constructor(lines?: Vec3[][]) {
    for (const line of lines ?? []) {
      for (let i = 1; i < line.length; i++) {
        const [x, , z] = line[i - 1]
        this.add(x, z, line[i][0], line[i][2])
      }
    }
  }
  add(x: number, z: number, bx: number, bz: number) {
    const length = Math.hypot(bx - x, bz - z)
    if (!length) return
    const u = (bx - x) / length, v = (bz - z) / length
    const e = { x, z, u, v, length }
    const n = Math.ceil(2 * length / this.cell)
    this.entries += n
    if (!Number.isFinite(n) || this.entries > 500000) throw Error('Section too large. Crop the scan to the part you want to tape.')
    let prev = ''
    for (let j = 0; j <= n; j++) {
      const t = j * length / n
      const key = Math.floor((x + u * t) / this.cell) + ',' + Math.floor((z + v * t) / this.cell)
      if (key === prev) continue
      const edges = this.cells.get(key)
      if (edges) edges.push(e)
      else this.cells.set(key, [e])
      prev = key
    }
  }

  near(x: number, z: number, reach: number, u = 0, v = 0) {
    const n = Math.ceil(reach / this.cell + .25)
    const col = Math.floor(x / this.cell), row = Math.floor(z / this.cell)
    let best = reach * reach
    let match: { x: number; z: number; distance: number } | undefined
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const bucket = this.cells.get((col + i) + ',' + (row + j))
      if (!bucket) continue
      for (const e of bucket) {
        if ((u || v) && Math.abs(e.u * u + e.v * v) < .85) continue
        const d = Math.max(0, Math.min(e.length, (x - e.x) * e.u + (z - e.z) * e.v))
        const px = e.x + d * e.u, pz = e.z + d * e.v
        const squared = (x - px) ** 2 + (z - pz) ** 2
        if (squared > best) continue
        best = squared
        match = { x: px, z: pz, distance: Math.sqrt(best) }
      }
    }
    return match
  }
}

/** Return every nominal run with any missed sample. Endpoints matter, as
 * does the shape between them. Reversed visits and split triangle edges
 * should not force the user to pick an otherwise interchangeable reference. */
function coverage(lines: Vec3[][], target: Edges, tolerance = limit, gap?: SampleGap) {
  let length = 0, matched = 0, count = 0
  const missed: number[] = []
  lines.forEach((line, idx) => {
    let changed = false
    for (let i = 1; i < line.length; i++) {
      const [x, , z] = line[i - 1]
      const dx = line[i][0] - x, dz = line[i][2] - z
      const d = Math.hypot(dx, dz)
      if (!d) continue
      const n = Math.ceil(d / Math.min(tolerance / 2, .02))
      count += n
      if (count > 2000000) throw Error('Crop the scan before comparing sections.')
      let hits = 0
      for (let j = 0; j <= n; j++) {
        const px = x + j * dx / n, pz = z + j * dz / n
        const p = target.near(px, pz, tolerance)
        if (p) hits += (j === 0 || j === n) ? .5 : 1
        else changed = true
        // A wider search can explain a miss, but never turn it into a hit.
        // Stop widening once we already know the maximum exceeds the cap.
        if (gap && !gap.distanceCapped) {
          const nearest = p ?? target.near(px, pz, comparisonReach)
          if (nearest) gap.worstDistance = Math.max(gap.worstDistance, nearest.distance)
          else {
            gap.worstDistance = comparisonReach
            gap.distanceCapped = true
          }
        }
      }
      matched += d * (hits / n)
      length += d
    }
    if (changed) missed.push(idx)
  })
  return { fraction: length ? matched / length : 0, missed }
}

// Map into the file's horizontal coordinates before comparing two candidate
// frames on ONE object. No unconstrained ICP fit, mirroring or rescaling.
function originalFrame(p: Placement) {
  const m = p.toKey
  if (Math.abs(m[0] * m[10] - m[2] * m[8] - 1) > 1e-6 || m[5] !== 1) return
  return p.contours.map(line => line.map(([x, , z]): Vec3 => [
    (x - m[3]) * m[0] + (z - m[11]) * m[8], 0, (x - m[3]) * m[2] + (z - m[11]) * m[10]
  ]))
}

function gap(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[2] - b[2])
}

export function sameFootprint(a: Placement, b: Placement) {
  if (!a.contours.length || a.contours.length !== b.contours.length) return false
  const left = originalFrame(a), right = originalFrame(b)
  if (!left || !right) return false
  // One-to-one matching protects against duplicate runs, merged runs and
  // missing returns even when another nearby piece follows the same path.
  const seen = new Set<number>()
  for (const line of left) {
    const first = line[0], last = line[line.length - 1]
    const loop = gap(first, last) < .001
    const match = right.findIndex((other, i) => {
      if (seen.has(i)) return false
      const head = other[0], tail = other[other.length - 1]
      if ((gap(head, tail) < .001) !== loop) return false
      if (!loop && !((gap(first, head) <= limit && gap(last, tail) <= limit) ||
        (gap(first, tail) <= limit && gap(last, head) <= limit))) return false
      return coverage([line], new Edges([other])).missed.length === 0 &&
        coverage([other], new Edges([line])).missed.length === 0
    })
    if (match < 0) return false
    seen.add(match)
  }
  return true
}

export function groupReferences(placements: Placement[]) {
  const groups: number[][] = []
  for (const [i, p] of placements.entries()) {
    // Keep the complete linkage requirement. A~B and B~C cannot imply
    // A~C at finite tolerance.
    const group = groups.find(g => g.every(j => sameFootprint(placements[j], p)))
    if (group) group.push(i)
    else groups.push([i])
  }
  for (const [id, group] of groups.entries()) for (const index of group) {
    const source = placements[index].source!
    source.group = id
    source.alternatives = groups.filter(g => g !== group).map(g => g[0])
  }
}

export type SourceComparison = {
  aligned: boolean
  uncertainSource?: boolean
  agreement: number
  different: number[]
  other: number[]
  floorDifference?: number
  /** Largest sampled horizontal distance in either direction, in meters.
   * This is a distance to the nearest edge, not a physical error bound. */
  worstDistance?: number
  /** When true, worstDistance is only a lower bound (the search radius). */
  distanceCapped?: boolean
}

/** An optional comparison can reveal a conflict. It cannot certify scale,
 * even when both scans match perfectly. Each list indexes its own scan. */
export function comparisonNeedsReview(result?: SourceComparison): boolean {
  if (!result) return false
  const { floorDifference = 0, worstDistance = 0 } = result
  return !result.aligned || !!result.uncertainSource || result.agreement !== 1 || !!result.different.length || !!result.other.length ||
    !!result.distanceCapped || !(floorDifference >= 0 && floorDifference <= limit) ||
    !(worstDistance >= 0 && worstDistance <= limit)
}

// Never let an invalid run disappear from both the length and the miss count.
function usableContours(lines: Vec3[][]) {
  return lines.length > 0 && lines.every(line => line.length > 1 &&
    line.every(([x, y, z]) => Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) &&
    line.some(p => p[0] !== line[0][0] || p[2] !== line[0][2]))
}

/** Repeated scans of one object. The caller chooses the second observation.
 * A compatible rim or wall proposes correspondence. Require actual surrounding
 * overlap as well. Keep the original scales and origins so bias remains visible. */
export function compareSources(a: Placement, b: Placement): SourceComparison {
  const reject = { aligned: false, agreement: 0, different: [], other: [] }
  if (a.source?.unitless || b.source?.unitless || a.source?.floorMissing || b.source?.floorMissing) return reject
  if (!usableContours(a.contours) || !usableContours(b.contours)) return reject
  let floorDifference: number | undefined
  if (a.keyFit?.radius && b.keyFit?.radius && a.keyFit.floorY != null && b.keyFit.floorY != null) {
    if (!(a.keyFit.radius > 0 && b.keyFit.radius > 0 && Math.abs(a.keyFit.radius / b.keyFit.radius - 1) <= .02)) return reject
    floorDifference = Math.abs(a.keyFit.floorY - b.keyFit.floorY)
    if (!Number.isFinite(floorDifference)) return reject
  } else if (a.wallFit && b.wallFit) {
    if (!(a.wallFit.span > 0 && b.wallFit.span > 0 && Math.abs(a.wallFit.span - b.wallFit.span) <= .05)) return reject
  } else return reject
  const left = new Edges(a.contours), right = new Edges(b.contours)
  if (Math.min(coverage(a.contours, right, comparisonReach).fraction, coverage(b.contours, left, comparisonReach).fraction) < .25) return reject
  const gap = { worstDistance: 0, distanceCapped: false }
  const ab = coverage(a.contours, right, limit, gap), ba = coverage(b.contours, left, limit, gap)
  return {
    aligned: true, agreement: Math.min(ab.fraction, ba.fraction),
    // Equal horizontal cuts can conceal a step or taper in either file.
    uncertainSource: [a,b].some(p => p.source?.floorUncertain || p.source?.unstable.length),
    different: ab.missed, other: ba.missed, floorDifference, ...gap,
  }
}
