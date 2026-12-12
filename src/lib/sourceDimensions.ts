import type { Vec3 } from './linalg'
import { limit as sourceLimit } from './sourceReview'

export type Landmark = [x: number, z: number]
export type Triangle = [Landmark, Landmark, Landmark]
export type SourceDimensions = {
  /** Positions at import, in the source section frame. Nothing here is a camera observation. */
  points: Triangle
  measured: [number | null, number | null, number | null]
}

export const spans = [[0, 1], [0, 2], [1, 2]] as const
export const letters = ['A', 'B', 'C']
const distance = (a: Landmark, b: Landmark) => Math.hypot(a[0]-b[0], a[1]-b[1])
const area2 = (a: Landmark, b: Landmark, c: Landmark) =>
  Math.abs((b[0]-a[0])*(c[1]-a[1]) - (c[0]-a[0])*(b[1]-a[1]))

// Three distinct, non-collinear points. A skinny "triangle" along one
// wall does not meaningfully test a second direction.
export function usableTriangle(points: Triangle) {
  const [a,b,c] = points
  const longest = Math.max(distance(a,b), distance(a,c), distance(b,c))
  return longest > 0 && area2(a,b,c) > .05 * longest * longest
}

/** Find three actual vertices spread across the drawing. Bound work on dense
 * meshes by taking support points in 16 directions before comparing triples.
 * Put the shared corner of the two shorter spans first. Never assume a right angle. */
export function suggestTriangle(lines: Vec3[][]): Triangle | undefined {
  const candidates = new Map<string, Landmark>()
  for (let i = 0; i < 16; i++) {
    const u = Math.cos(i*Math.PI/8), v = Math.sin(i*Math.PI/8)
    let best = -Infinity, selected: Landmark | undefined
    for (const line of lines) for (const [x,,z] of line) {
      const d = x*u + z*v
      if (d > best) { best = d; selected = [x,z] }
    }
    if (selected) candidates.set(selected.join(','), selected)
  }
  const points = [...candidates.values()].sort((a,b) => a[1]-b[1] || a[0]-b[0])
  let best = 0, result: Triangle | undefined
  for (let i = 0; i < points.length; i++) for (let j = i+1; j < points.length; j++) {
    for (let k = j+1; k < points.length; k++) {
      const p = [points[i], points[j], points[k]]
      const area = area2(p[0], p[1], p[2])
      if (area <= best) continue
      const [b,c] = [...spans].sort(([u,v],[s,t]) => distance(p[s],p[t]) - distance(p[u],p[v]))[0]
      const a = 3-b-c
      best = area
      result = distance(p[a], p[b]) >= distance(p[a], p[c]) ? [p[a],p[b],p[c]] : [p[a],p[c],p[b]]
    }
  }
  return result && usableTriangle(result) ? result : undefined
}

/** A visibility change can leave all three corners intact. A new section
 * has a different frame even when its coordinates happen to coincide. */
export function retainsCorners(section: Vec3[][] | undefined, original: Vec3[][] | undefined, visible: Vec3[][], points: Triangle) {
  return !!section && section === original &&
    points.every(([x,z]) => visible.some(line => line.some(([u,,v]) => x === u && z === v)))
}

export function validSourceDimensions(d: SourceDimensions) {
  return !!d && Array.isArray(d.points) && d.points.length === 3 &&
    d.points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) < 1000)) &&
    usableTriangle(d.points) && Array.isArray(d.measured) && d.measured.length === 3 &&
    d.measured.every(m => m === null || Number.isFinite(m) && m > 0 && m < 1000)
}

export function dimensionWarning(data?: SourceDimensions) {
  if (!data) return
  const { status } = compareDimensions(data, sourceLimit)
  if (status === 'within') return
  return status === 'partial' ? 'Source measurements incomplete. Preview only.' : 'Source measurements disagree. Preview only.'
}

/** Preserve a stronger warning about missing geometry when distances also disagree. */
export function sourceWarning(data: SourceDimensions, existing?: string) {
  if (existing === 'Source floor missing. Preview only.' ||
      existing === 'The original floor or edges need a separate check. Preview only.') return existing
  return dimensionWarning(data) ?? existing
}

export function compareDimensions({ points, measured }: SourceDimensions, limit: number) {
  const lengths = spans.map(([a,b]) => distance(points[a],points[b]))
  const deltas = measured.map((value, i) => value == null ? null : lengths[i] - value)
  const mismatch = deltas.some(d => d != null && Math.abs(d) > limit + 1e-10)
  // A uniform correction must satisfy all three distance intervals at once.
  // Feasibility is a diagnostic. Never change a transform or grade a capture.
  const classify = (): 'mismatch' | 'partial' | 'impossible' | 'within' | 'distortion' | 'scale' => {
    const [a,b,c] = measured
    if (a == null || b == null || c == null) return mismatch ? 'mismatch' : 'partial'
    if (Math.min(a+b-c, a+c-b, b+c-a) <= 0) return 'impossible'
    if (!mismatch) return 'within'
    const low = Math.max(...[a,b,c].map((v,i) => (v-limit) / lengths[i]))
    const high = Math.min(...[a,b,c].map((v,i) => (v+limit) / lengths[i]))
    return low > high + 1e-12 ? 'distortion' : 'scale'
  }
  return { lengths, deltas, status: classify() }
}
