import type { Vec3 } from './linalg'
import { limit } from './sourceReview'

export type FloorRequest = { pos: Float32Array; floor: number; contours: Vec3[][] }
export type FloorSquare = { col: number; row: number; height: number }
export type FloorHeights = {
  x: number; z: number; size: number; columns: number; rows: number
  squares: FloorSquare[]
  pair: [number, number]
}

// Sample physical areas uniformly, including large, sparsely tessellated
// triangles. Never count multiple triangles at a shared edge as more support.
export function floorHeights(request: FloorRequest): FloorHeights | null {
  const { pos, floor, contours } = request
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const line of contours) for (const [x,,z] of line) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x)
    z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  }
  const extent = Math.max(x1 - x0, z1 - z0)
  if (!(extent > 0 && extent <= 1000) || !Number.isFinite(floor) || pos.length % 9) return null
  // Preserve the normal half-meter grid wherever it has a usable pair.
  // A narrow capture may have clear patches too small for that grid. Try
  // one finer pass without relaxing local checks or the physical baseline.
  const minimum = Math.max(.25, Math.ceil(extent / 14 * 10) / 10)
  const primary = sampleGrid(pos, floor, x0, x1, z0, z1, Math.max(.5, minimum))
  if (primary || minimum >= .5) return primary
  return sampleGrid(pos, floor, x0, x1, z0, z1, minimum)
}

function sampleGrid(pos: Float32Array, floor: number, x0: number, x1: number, z0: number, z1: number,
  size: number): FloorHeights | null {
  const columns = Math.max(1, Math.ceil((x1 - x0) / size))
  const rows = Math.max(1, Math.ceil((z1 - z0) / size))
  const x = (x0 + x1 - columns*size) / 2, z = (z0 + z1 - rows*size) / 2
  const pitch = size / 5, width = columns * 5, depth = rows * 5
  const low = new Float64Array(width * depth).fill(Infinity)
  const high = new Float64Array(width * depth).fill(-Infinity)
  let work = 0
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i+1] - floor, az = pos[i+2]
    const bx = pos[i+3], by = pos[i+4] - floor, bz = pos[i+5]
    const cx = pos[i+6], cy = pos[i+7] - floor, cz = pos[i+8]
    if (Math.min(ay,by,cy) > .1 || Math.max(ay,by,cy) < -.1) continue
    const u = bx - ax, v = bz - az, p = cx - ax, q = cz - az
    const det = u*q - v*p
    if (!det) continue
    const dx = ((by-ay)*q - (cy-ay)*v) / det, dz = (u*(cy-ay) - p*(by-ay)) / det
    if (1 / Math.sqrt(1 + dx*dx + dz*dz) < .966) continue
    const left = Math.max(0, Math.ceil((Math.min(ax,bx,cx) - x) / pitch - .500001))
    const right = Math.min(width-1, Math.floor((Math.max(ax,bx,cx) - x) / pitch - .499999))
    const top = Math.max(0, Math.ceil((Math.min(az,bz,cz) - z) / pitch - .500001))
    const bottom = Math.min(depth-1, Math.floor((Math.max(az,bz,cz) - z) / pitch - .499999))
    for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) {
      if (++work > 10_000_000) return null
      const X = x + (c+.5)*pitch - ax, Z = z + (r+.5)*pitch - az
      const b = (X*q - Z*p) / det, d = (Z*u - X*v) / det
      if (b < -1e-7 || d < -1e-7 || b + d > 1.0000001) continue
      const h = ay + dx*X + dz*Z
      if (!(Math.abs(h) <= .1)) continue
      const k = r*width + c
      low[k] = Math.min(low[k], h)
      high[k] = Math.max(high[k], h)
    }
  }

  // A usable center needs consistent support around it. Do not interpolate
  // a hole, a step or overlapping decks. Coordinates remain in the cut frame.
  const squares: FloorSquare[] = []
  for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
    const center = (5*row+2)*width + 5*col+2
    const samples: number[] = []
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) {
      const k = center + r*width + c
      if (high[k] - low[k] <= limit && Number.isFinite(low[k])) samples.push((low[k]+high[k])/2)
    }
    if (samples.length < 13 || !Number.isFinite(low[center]) || high[center]-low[center] > limit) continue
    samples.sort((a,b) => a - b)
    const height = (low[center] + high[center])/2
    const edge = Math.floor(samples.length/10)
    if (samples[samples.length-1-edge] - samples[edge] > 2*limit ||
        Math.abs(samples[Math.floor(samples.length/2)] - height) > limit) continue
    squares.push({ col, row, height })
  }

  // Start with a separated low and high pair. Neither is a calibration datum.
  let best = -1, pair: [number, number] | undefined
  for (const [i,a] of squares.entries()) for (const [j,b] of squares.entries()) {
    if (Math.hypot(a.col-b.col, a.row-b.row) * size < Math.max(1, 2*size)) continue
    if (b.height - a.height > best) {
      pair = [i,j]
      best = b.height - a.height
    }
  }
  return pair ? { x, z, size, columns, rows, squares, pair } : null
}

// A shorter drop from a shared level line means a higher floor.
export function floorDifference(a: number, b: number, dropA: number, dropB: number) {
  if (![a,b,dropA,dropB].every(Number.isFinite) || dropA <= 0 || dropB <= 0) return
  return Math.abs((b - a) - (dropA - dropB))
}

// Signed distances to the closest actual cut in the horizontal and vertical
// directions of the drawing. Never complete an open boundary across a gap.
export function outlineOffsets(lines: Vec3[][], x: number, z: number) {
  let across: number | undefined, along: number | undefined
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const [u,,v] = line[i-1], [p,,q] = line[i]
    if ((v <= z) !== (q <= z)) {
      const dx = u + (p-u)*(z-v)/(q-v) - x
      if (across == null || Math.abs(dx) < Math.abs(across)) across = dx
    }
    if ((u <= x) !== (p <= x)) {
      const dz = v + (q-v)*(x-u)/(p-u) - z
      if (along == null || Math.abs(dz) < Math.abs(along)) along = dz
    }
  }
  return { across, along }
}
