// Scale all distances by the requested radius. This ranks *where to look*,
// before the much more expensive image-space Hough search or circle fit.
import { v3, type Vec3 } from './linalg'
import type { MeshSamples, PlaneCandidate } from './twinfit'
export const surfaceInputs = ['areaMatch', 'massOffset', 'inner', 'outer', 'beyond', 'spread', 'sectorFill', 'roundness']
type Patch = Pick<PlaneCandidate, 'idx' | 'normal' | 'area'>

export function describeSurface(mesh: Pick<MeshSamples, 'A' | 'P'>, patch: Patch, radius: number) {
  const { idx, normal, area } = patch
  const u = v3.normalize(v3.cross([0, 1, 0], normal)),
    v = v3.cross(normal, u)
  const point = (i: number): Vec3 => [mesh.P[3 * i], mesh.P[3 * i + 1], mesh.P[3 * i + 2]]
  let centre: Vec3 = [0, 0, 0],
    mean: Vec3 = [0, 0, 0]
  for (const i of idx) {
    centre = v3.add(centre, v3.scale(point(i), mesh.A[i] / area))
    mean = v3.add(mean, v3.scale(point(i), 1 / idx.length))
  }
  const far = new Float64Array(32)
  let inner = 0,
    outer = 0,
    beyond = 0,
    xx = 0,
    yy = 0,
    xy = 0
  for (const i of idx) {
    const p = v3.sub(point(i), centre)
    const x = v3.dot(p, u) / radius,
      y = v3.dot(p, v) / radius,
      r = Math.hypot(x, y)
    const b = Math.floor(((Math.PI + Math.atan2(y, x)) * 16) / Math.PI) % 32
    far[b] = Math.max(far[b], r)
    const w = mesh.A[i] / area
    if (r < 0.55) inner += w
    if (r >= 0.82 && r <= 1.05) outer += w
    if (r > 1.12) beyond += w
    xx += x * x * w
    yy += y * y * w
    xy += x * y * w
  }
  const average = far.reduce((a, b) => a + Math.min(2, b), 0) / far.length
  const deviation = far.reduce((a, b) => a + (Math.min(2, b) - average) ** 2, 0) / far.length
  return [
    Math.exp(-Math.abs(area / (Math.PI * radius * radius) - 1)),
    Math.min(1, v3.norm(v3.sub(centre, mean)) / radius),
    inner,
    outer,
    beyond,
    Math.sqrt(deviation),
    far.filter((r) => r > 0.8 && r < 1.15).length / far.length,
    1 - Math.hypot(xx - yy, 2 * xy) / (xx + yy || 1),
  ]
}
