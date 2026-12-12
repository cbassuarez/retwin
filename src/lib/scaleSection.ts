import { floorContours } from './footprint'
import type { Vec3 } from './linalg'
import type { Placement } from './preparation'
import type { Landmark, SourceDimensions, Triangle } from './sourceDimensions'
import { limit } from './sourceReview'
import { scaleCandidate, validSourceScale, type SourceScale } from './sourceScale'

const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2])

// Exclusions, lane sides and segment edits refer to indices. Matching every
// endpoint in order also bounds motion everywhere along the intervening
// straight segments, including short returns away from the three checks.
function sameRuns(before: Vec3[][], after: Vec3[][], factor: number) {
  return before.length === after.length && before.every((run, i) => {
    const next = after[i]
    if (run.length < 2 || run.length !== next.length ||
        (gap(run[0], run[run.length-1]) < .001) !== (gap(next[0], next[next.length-1]) < .001)) return false
    return run.every(([x,,z], j) => {
      const [u,,v] = next[j]
      if (!(Math.hypot(u - factor*x, v - factor*z) <= limit)) return false
      if (!j) return true
      const [a,,b] = run[j-1], [c,,d] = next[j-1]
      return gap(next[j-1], next[j]) >= 1e-6 && (x-a)*(u-c) + (z-b)*(v-d) > 0
    })
  })
}

// A repeated closing vertex denotes one physical corner. Two separate
// corners within the join tolerance would make the reading ambiguous.
function corner(lines: Vec3[][], [x,z]: Landmark, factor: number) {
  let match: { run: number; vertex: number; point: Landmark } | undefined
  for (const [run, line] of lines.entries()) for (const [vertex, p] of line.entries()) {
    if (Math.hypot(p[0]-x*factor, p[2]-z*factor) > .0005) continue
    if (match) {
      if (run === match.run && match.vertex === 0 && vertex === line.length-1 && gap(p,line[0]) < 1e-6) continue
      return
    }
    match = { run, vertex, point: [p[0], p[2]] }
  }
  return match
}

/** Recut the original file at a physical height. The wall seam stays on
 * its floor. A rim scales about its center, independently of the shop. */
export function scaleSection(
  original: Placement, cut: number, data: SourceDimensions,
  triangles: (toKey: number[]) => Float32Array, sourceHeight?: number,
): (Placement & { sourceScale: SourceScale }) | undefined {
  const factor = scaleCandidate(data)
  const { toKey: m, wallFit, keyFit: fit, source } = original
  const shopY = original.contours[0]?.[0]?.[1]
  if (factor == null || !Number.isFinite(shopY) || !(cut >= 0 && cut < 1000) ||
      source?.floorMissing || fit?.calibration || ('sourceScale' in original && original.sourceScale) ||
      m.length !== 16 || !m.every(Number.isFinite) || m[5] !== 1 || m[15] !== 1 ||
      [1,4,6,9,12,13,14].some(i => m[i] !== 0) || Math.abs(Math.hypot(m[0],m[2])-1) > 1e-8 ||
      Math.abs(m[0]-m[10]) > 1e-8 || Math.abs(m[2]+m[8]) > 1e-8) return

  const toKey = m.map((v,i) => i < 12 ? v*factor : v)
  let floor: number, keyFit: Placement['keyFit']
  if (wallFit) {
    if (fit || wallFit.start[1] !== wallFit.end[1]) return
    floor = wallFit.start[1] + m[7]
    toKey[7] = floor - factor*wallFit.start[1]
  } else {
    if (!fit || fit.floorY == null || !(fit.floorY < 0) ||
        (sourceHeight != null && !(sourceHeight > 0 && Number.isFinite(sourceHeight)))) return
    const floorY = fit.floorY*factor
    floor = sourceHeight == null ? floorY : -sourceHeight
    keyFit = {
      ...fit, floorY, rmsM: fit.rmsM*factor,
      radius: fit.radius == null ? undefined : fit.radius*factor,
      floorSpread: fit.floorSpread == null ? undefined : fit.floorSpread*factor,
    }
  }
  if (!Number.isFinite(floor)) return
  const contours = floorContours(triangles(toKey), floor, shopY, cut)
  if (!sameRuns(original.contours, contours, factor)) return
  const after: Landmark[] = []
  for (const p of data.points) {
    const a = corner(original.contours, p, 1), b = corner(contours, p, factor)
    if (!a || !b || Math.hypot(a.point[0]-p[0], a.point[1]-p[1]) >= 1e-6 ||
        a.run !== b.run || a.vertex !== b.vertex) return
    after.push(b.point)
  }
  const sourceScale = { factor, cut, before: structuredClone(data), after: after as Triangle }
  if (!validSourceScale(sourceScale)) return
  return {
    ...original, toKey, keyFit, contours, sourceScale,
    source: source && { ...source, contact: undefined, contactRuns: [] },
  }
}
