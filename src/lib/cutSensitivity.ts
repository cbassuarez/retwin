import { floorContours, sourceLevel } from './footprint'
import type { Vec3 } from './linalg'
import type { Placement } from './preparation'

export interface CutProbe {
  pos: Float32Array
  contours: Vec3[][]
  omit: number[]
  floor: number
  cut: number
  delta: number
}

// Rim frames carry an already scaled spread. A wall retains its raw file
// endpoints and spread. Its vertical axis stays upright through scaling.
export function floorVariation(choice: Placement) {
  return choice.wallFit && choice.wallFloorSpread != null
    ? choice.wallFloorSpread * Math.abs(choice.toKey[5])
    : choice.keyFit?.floorSpread ?? 0
}

/** A deliberate change in height, not a confidence interval for the floor. */
export function floorProbe(choice: Placement, section: { cut: number; sourceHeight?: number }) {
  const floor = sourceLevel({ ...choice, section }, choice.contours[0]?.[0]?.[1])
  const halfSpread = floorVariation(choice) / 2
  return { floor, cut: section.cut, delta: Math.max(10, Math.ceil(halfSpread * 1000)) / 1000 }
}

/** Intersect in the original frame, then project onto the destination floor. */
export function recutSource(choice: Placement, section: { cut: number; sourceHeight?: number },
  shopY: number, triangles: (toKey: number[]) => Float32Array) {
  const { floor } = floorProbe(choice, section)
  return floor == null ? [] : floorContours(triangles(choice.toKey), floor, shopY, section.cut)
}

const tolerance = .00635
const sampleStep = .005

// Index horizontal segments in 50 mm cells. Each indexed piece is at most
// one cell wide, so its midpoint lies within a neighbour cell of any hit.
function distanceTest(lines: Vec3[][]) {
  type Edge = { x: number; z: number; dx: number; dz: number; length2: number }
  const grid = new Map<string, Edge[]>()
  const cell = .05
  let pieces = 0
  for (const points of lines) for (let i = 1; i < points.length; i++) {
    const [x,,z] = points[i - 1]
    const dx = points[i][0] - x, dz = points[i][2] - z
    const length2 = dx*dx + dz*dz
    if (!length2) continue
    const segment = { x, z, dx, dz, length2 }
    const n = Math.ceil(Math.sqrt(length2) / cell)
    pieces += n
    if (pieces > 500_000) throw Error('Section too large to compare.')
    for (let k = 0; k < n; k++) {
      const t = (k + .5) / n
      const id = Math.floor((x + t*dx) / cell) + ',' + Math.floor((z + t*dz) / cell)
      const bucket = grid.get(id)
      if (!bucket) grid.set(id, [segment])
      else if (bucket[bucket.length - 1] !== segment) bucket.push(segment)
    }
  }
  return (x: number, z: number) => {
    const col = Math.floor(x / cell), row = Math.floor(z / cell)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const edges = grid.get((col + i) + ',' + (row + j))
      if (!edges) continue
      for (const e of edges) {
        const x0 = x - e.x, z0 = z - e.z
        const t = Math.max(0, Math.min(1, (x0*e.dx + z0*e.dz) / e.length2))
        if ((x0 - t*e.dx)**2 + (z0 - t*e.dz)**2 <= tolerance**2) return true
      }
    }
    return false
  }
}

/** Directed coverage by horizontal length. Run indices can change at a new
 * section, so exclusions apply only to the original points being checked. */
export function cutCoverage(included: Vec3[][], alternative: Vec3[][]) {
  const nearby = distanceTest(alternative)
  let total = 0, matched = 0, lost = 0, samples = 0
  for (const points of included) {
    let any = false
    for (let i = 1; i < points.length; i++) {
      const [x,,z] = points[i - 1]
      const dx = points[i][0] - x, dz = points[i][2] - z
      const length = Math.hypot(dx,dz)
      if (!length) continue
      const n = Math.ceil(length / sampleStep)
      samples += n
      if (samples > 2_000_000) throw Error('Section too large to compare.')
      total += length
      let hits = 0
      for (let k = 0; k < n; k++) {
        const t = (k + .5) / n
        if (nearby(x + t*dx, z + t*dz)) hits++
      }
      if (hits) any = true
      matched += (hits / n) * length
    }
    if (!any) lost++
  }
  if (!(total > 0)) throw Error('No included lines.')
  return { retained: matched / total, lost, runs: alternative.length }
}

export function compareCuts({ pos, contours, omit, floor, cut, delta }: CutProbe) {
  const included = contours.filter((_, i) => !omit.includes(i))
  function compare(offset: number) {
    const lines = floorContours(pos, floor + offset, 0, cut)
    const result = cutCoverage(included, lines)
    return { ...result, changed: result.retained < 1 || result.runs !== contours.length }
  }
  return { lower: compare(-delta), higher: compare(delta), runs: contours.length }
}

export type CutComparison = ReturnType<typeof compareCuts>
