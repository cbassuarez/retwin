import type { Vec3 } from './linalg'
import type { LayoutLine } from './session'

export type Point = { x: number; z: number }
export type Pick = Point & { line: number; snap: 'corner' | 'line' | 'centre' | 'free' }

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)

/** Orthogonal projection onto a finite floor segment. In measurement mode,
 * snap to a nearby corner on a simple run, never to arbitrary noisy mesh vertices. */
export function pickPoint(lines: LayoutLine[], point: Point, radius: number, measure = false, excluded: number[] = []): Pick {
  let best: Pick = { ...point, line: -1, snap: 'free' }
  let limit = radius
  const centre = { x: 0, z: 0 }
  if (measure && distance(centre, point) <= radius * .6) return { ...centre, line: -1, snap: 'centre' }
  let corner: Pick | undefined
  let cornerLimit = radius * .65
  for (const [line, l] of lines.entries()) {
    if (l.plane !== 'floor' || excluded.includes(line)) continue
    const pts = l.pts
    for (let i = 0; i < pts.length; i++) {
      const [x, , z] = pts[i]
      if (measure && (pts.length <= 6 || i === 0 || i === pts.length - 1)) {
        const d = distance({ x, z }, point)
        if (d <= cornerLimit) {
          cornerLimit = d
          corner = { x, z, line, snap: 'corner' }
        }
      }
      if (!i) continue
      const dx = pts[i - 1][0] - x, dz = pts[i - 1][2] - z
      const t = Math.max(0, Math.min(1, ((point.x - x) * dx + (point.z - z) * dz) / (dx * dx + dz * dz || 1)))
      const p = { x: x + t * dx, z: z + t * dz }
      const d = distance(p, point)
      if (d <= limit) {
        best = { ...p, line, snap: 'line' }
        limit = d
      }
    }
  }
  return corner ?? best
}

export function footprintBounds(lines: LayoutLine[]) {
  let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
  for (const l of lines) {
    if (l.plane !== 'floor') continue
    for (const [x, , z] of l.pts) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      near = Math.min(near, z)
      far = Math.max(far, z)
    }
  }
  if (!Number.isFinite(left)) return null
  left = Math.min(0, left); right = Math.max(0, right)
  near = Math.min(0, near); far = Math.max(0, far)
  return { left, right, near, far, width: right - left, depth: far - near }
}

/** Locate a pick on the original polyline, including non-uniform segments. */
export function fractionAt(pts: Vec3[], target: Vec3) {
  let best = Infinity, travelled = 0, along = 0
  for (let i = 1; i < pts.length; i++) {
    const [x,y,z] = pts[i - 1]
    const u = pts[i][0] - x, v = pts[i][1] - y, w = pts[i][2] - z
    const dx = target[0] - x, dy = target[1] - y, dz = target[2] - z
    const norm = u*u + v*v + w*w
    if (!norm) continue
    const t = Math.max(0, Math.min(1, (dx*u + dy*v + dz*w) / norm))
    const d = (dx - t*u)**2 + (dy - t*v)**2 + (dz - t*w)**2
    if (d < best) {
      best = d
      along = travelled + t * Math.sqrt(norm)
    }
    travelled += Math.sqrt(norm)
  }
  return travelled ? Math.min(1, along / travelled) : 0
}
