import type { Vec3 } from './linalg'
import { letters, type Landmark } from './sourceDimensions'
import type { ExtraSpan, SourceScale } from './sourceScale'

type Corner = { run: number; index: number; point: Landmark; support: number }
export function endName(scale: SourceScale, [,end]: ExtraSpan['points']) {
  return letters[scale.after.findIndex(([x,z]) => x === end[0] && z === end[1])] ?? 'E'
}

export const spanVisible = (points: ExtraSpan['points'], lines: Vec3[][]) =>
  points.every(([x,z]) => lines.some(line => line.some(p => p[0] === x && p[2] === z)))

const join = .0005
const maxCorners = 16
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0]-b[0], a[2]-b[2])
const closed = (line: Vec3[]) => distance(line[0], line[line.length-1]) < 1e-6

// Prefer an identifiable turn or an open end backed by a substantial leg.
// Shallow bends and almost doubled-back edges are poor measuring marks.
function support(line: Vec3[], i: number, loop: boolean) {
  const p = line[i], a = line[i-1] ?? (loop ? line[line.length-2] : undefined), b = line[i+1]
  if (!a) return distance(p,b)
  if (!b) return distance(p,a)
  const left = distance(a,p), right = distance(b,p)
  const cross = (a[0]-p[0])*(b[2]-p[2]) - (a[2]-p[2])*(b[0]-p[0])
  return Math.abs(cross) >= .5*left*right ? Math.min(left, right) : 0
}

// Check both the intended scaled position and the actual recut vertex.
// Hidden runs are still part of the mesh. Only an exact closing duplicate
// on the same run counts as one vertex.
function unique(c: Corner, before: Vec3[][], after: Vec3[][], factor: number) {
  const [x,,z] = before[c.run][c.index], [u,v] = c.point
  for (let r = 0; r < before.length; r++) {
    const raw = before[r], cut = after[r]
    for (let i = 0; i < raw.length; i++) {
      if (r === c.run && (i === c.index || (c.index === 0 && i === raw.length-1 && closed(raw)))) continue
      const a = raw[i], b = cut[i]
      if ((a[0]-x)**2 + (a[2]-z)**2 <= join**2 ||
          (b[0]-u)**2 + (b[2]-v)**2 <= join**2 ||
          (b[0]-factor*x)**2 + (b[2]-factor*z)**2 <= join**2) return false
    }
  }
  return true
}

function leg(a: Corner, b: Corner, line: Vec3[]) {
  if (a.run !== b.run) return -1
  const lo = Math.min(a.index,b.index), hi = Math.max(a.index,b.index)
  if (hi === lo+1) return lo
  return lo === 0 && hi === line.length-2 && closed(line) ? hi : -1
}

// A chord across a recess can run outside the section without intersecting
// another edge. Use the outline as a conservative screen for suggestions.
function inside(line: Vec3[], x: number, z: number) {
  let hit = false
  for (let i = 0, j = line.length-1; i < line.length; j = i++) {
    const a = line[j], b = line[i]
    if ((a[2] > z) !== (b[2] > z) && x < a[0] + (b[0]-a[0])*(z-a[2])/(b[2]-a[2])) hit = !hit
  }
  return hit
}

function unobstructed(lines: Vec3[][], a: Corner, b: Corner, edge: number, length: number) {
  const [x,z] = a.point, [u,v] = b.point
  if (edge < 0 && a.run === b.run && !inside(lines[a.run], (x+u)/2, (z+v)/2)) return false
  // Project each edge onto and across the proposed straight span. Only
  // the interior can be blocked. Incident edges can meet at either end.
  const dx = (u-x)/length, dz = (v-z)/length
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r]
    for (let i = 0; i+1 < line.length; i++) {
      if (r === a.run && i === edge) continue
      const p = line[i], q = line[i+1]
      const h = (p[2]-z)*dx - (p[0]-x)*dz, k = (q[2]-z)*dx - (q[0]-x)*dz
      if (Math.min(h,k) > join || Math.max(h,k) < -join) continue
      const s = (p[0]-x)*dx + (p[2]-z)*dz, t = (q[0]-x)*dx + (q[2]-z)*dz
      if (Math.max(s,t) <= join || Math.min(s,t) >= length-join) continue
      if (Math.abs(h) <= join && Math.abs(k) <= join) return false
      if (Math.abs(h) <= join && s > join && s < length-join) return false
      if (Math.abs(k) <= join && t > join && t < length-join) return false
      if ((h < 0) !== (k < 0)) {
        const at = s + (t-s)*h/(h-k)
        if (at > join && at < length-join) return false
      }
    }
  }
  return true
}

/** Suggestions on the actual adjusted section. No measured lengths participate
 * in selection. The first endpoint is always new. In a four-corner room the
 * second necessarily shares a point with the correction triangle. */
export function extraSpans(before: Vec3[][], after: Vec3[][], omit: number[], scale: SourceScale): [Landmark, Landmark][] {
  const { factor } = scale
  if (before.length !== after.length || !(factor > 0 && Number.isFinite(factor))) return []
  const fresh: Corner[] = [], shared: Corner[] = []
  for (let r = 0; r < after.length; r++) {
    const line = after[r], raw = before[r]
    if (line.length < 2 || raw.length !== line.length) return []
    const loop = closed(line)
    if (loop !== closed(raw)) return []
    if (omit.includes(r)) continue
    const end = loop ? line.length-1 : line.length
    for (let i = 0; i < end; i++) {
      const p = line[i], q = raw[i]
      if (Math.max(Math.abs(p[0]),Math.abs(p[2])) >= 1000) continue
      if (!(Math.hypot(p[0]-q[0]*factor,p[2]-q[2]*factor) <= join)) continue
      const weight = support(line,i,loop)
      if (!(weight >= .1)) continue
      let anchor = -1, near = false
      for (let k = 0; k < scale.after.length; k++) {
        const [x,z] = scale.after[k]
        if (p[0] === x && p[2] === z) anchor = k
        else if (Math.hypot(p[0]-x,p[2]-z) < .1) near = true
      }
      if (near) continue
      if (anchor >= 0) {
        const [x,z] = scale.before.points[anchor]
        if (Math.hypot(q[0]-x,q[2]-z) < 1e-6 && !shared.some(c => c.point === scale.after[anchor]))
          shared.push({ run: r, index: i, point: scale.after[anchor], support: weight })
        continue
      }
      // Bound both the candidate pool and the later full-section scans.
      if (fresh.length === maxCorners && weight <= fresh[maxCorners-1].support) continue
      let slot = Math.min(fresh.length, maxCorners-1)
      while (slot && weight > fresh[slot-1].support) {
        fresh[slot] = fresh[slot-1]
        slot--
      }
      fresh[slot] = { run: r, index: i, point: [p[0],p[2]], support: weight }
    }
  }
  const corners = [...fresh,...shared].filter(c => unique(c,before,after,factor))
  const pairs = []
  for (const [i,a] of corners.entries()) {
    if (shared.includes(a)) break
    for (const b of corners.slice(i+1)) {
      const length = Math.hypot(a.point[0]-b.point[0],a.point[1]-b.point[1])
      if (length < .4) continue
      const edge = leg(a,b,after[a.run])
      const rank = shared.includes(b) ? 2 : edge < 0 ? 1 : 0
      pairs.push({ a, b, length, edge, rank })
    }
  }
  pairs.sort((a,b) => a.rank-b.rank || b.length-a.length)
  const result: [Landmark, Landmark][] = []
  for (const { a, b, length, edge } of pairs.slice(0,32)) {
    if (unobstructed(after,a,b,edge,length)) result.push([a.point,b.point])
    if (result.length === 8) break
  }
  return result
}
