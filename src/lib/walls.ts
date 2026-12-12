// The same mesh-to-candidate pipeline runs in the browser worker and in training.
// Nothing in this module infers a scale or changes the pose solver.
import { chainSegments, sectionAtHeight, simplify } from './layout'
import { v3, type Vec3 } from './linalg'
import { floorFromTriangles } from './twinfit'

export const wallInputs = ['span', 'share', 'roomSide', 'cornerSupport', 'at450', 'at1200', 'at1900', 'straightness']
export interface Wall {
  start: Vec3
  end: Vec3
  span: number
  features: number[]
}

type Segment = [Vec3, Vec3]
function edgeDistance(p: Vec3, [a, b]: Segment) {
  const dx = b[0] - a[0],
    dz = b[2] - a[2]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(a[0] + t * dx - p[0], a[2] + t * dz - p[2])
}

// Repeated support along the span at three heights separates walls from
// cabinets, low plinths and openings. Keep distance work bounded on dense meshes.
function support(edges: Segment[], section: Segment[]) {
  const scores = edges.map(() => 0)
  const samples = edges.map(([a, b]) => Array.from({ length: 9 }, (_, i) => v3.lerp(a, b, (i + 0.5) / 9)))
  for (const e of section) {
    const lo = Math.min(e[0][0], e[1][0]) - 0.035,
      hi = Math.max(e[0][0], e[1][0]) + 0.035
    const near = Math.min(e[0][2], e[1][2]) - 0.035,
      far = Math.max(e[0][2], e[1][2]) + 0.035
    for (let i = 0; i < edges.length; i++)
      for (let j = 0; j < 9; j++) {
        if (scores[i] & (1 << j)) continue
        const p = samples[i][j]
        if (p[0] >= lo && p[0] <= hi && p[2] >= near && p[2] <= far && edgeDistance(p, e) <= 0.035) scores[i] |= 1 << j
      }
  }
  return scores.map((mask) => mask.toString(2).replace(/0/g, '').length / 9)
}

export function wallCandidates(pos: Float32Array) {
  if (!pos.length || pos.length % 9) throw new Error('No complete triangles found.')
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < pos.length; i++) {
    if (!Number.isFinite(pos[i])) throw new Error('The mesh contains invalid coordinates.')
    if (i % 3 === 1) {
      min = Math.min(min, pos[i])
      max = Math.max(max, pos[i])
    }
  }
  if (max - min > 80 || max - min < 0.4) throw new Error('Check the scale and vertical axis. Export in meters with Y up.')
  const floor = floorFromTriangles(pos, { below: min + Math.min(0.45, (max - min) * 0.28) })
  const y = floor?.y ?? min
  const section = sectionAtHeight(pos, y + 0.0508)
  const edges: Segment[] = []
  for (const curve of chainSegments(section, 0.001)) {
    const run = simplify(curve, 0.008)
    for (let i = 1; i < run.length; i++) {
      if (v3.norm(v3.sub(run[i], run[i - 1])) >= 0.5) edges.push([run[i - 1], run[i]])
    }
  }
  const length = ([a, b]: Segment) => v3.norm(v3.sub(a, b))
  edges.sort((a, b) => length(b) - length(a))
  edges.length = Math.min(24, edges.length)
  const heights = [0.45, 1.2, 1.9].map((h) => support(edges, sectionAtHeight(pos, y + h)))
  const walls = edges.map((e, i): Wall => {
    const span = length(e)
    const u = v3.normalize(v3.sub(e[1], e[0]))
    const n: Vec3 = [-u[2], 0, u[0]]
    let left = 0,
      right = 0,
      residual = 0,
      sum = 0
    for (const seg of section) {
      const p = v3.lerp(seg[0], seg[1], 0.5)
      const d = v3.dot(v3.sub(p, e[0]), n)
      const w = length(seg)
      if (d < -0.04) left += w
      if (d > 0.04) right += w
      if (edgeDistance(p, e) < 0.009) {
        residual += w * d * d
        sum += w
      }
    }
    const corner = (p: Vec3) =>
      edges.some((other, j) => i !== j && edgeDistance(p, other) < 0.025 && Math.abs(v3.dot(u, v3.normalize(v3.sub(...other)))) < 0.85)
    const balance = Math.abs(left - right) / (left + right || 1)
    const features = [
      Math.min(span / 8, 1),
      span / length(edges[0]),
      balance,
      e.filter(corner).length / 2,
      ...heights.map((row) => row[i]),
      1 - Math.min(1, Math.sqrt(residual / (sum || 1)) / 0.008),
    ]
    const [a, b] = left > right ? [e[1], e[0]] : e
    return { start: [a[0], y, a[2]], end: [b[0], y, b[2]], span, features }
  })
  return { walls, floorMeasured: !!floor, floorSpread: floor?.spread }
}
