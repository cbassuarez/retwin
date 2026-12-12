// Faux tape lines: what to tape, where, and how much to trust each part of it.
import { v3, type Vec3 } from './linalg'
import type { Profile, Tolerance } from './profiles'
import { INCH, tutorialDimensions } from './profiles'
import type { LayoutLine } from './session'

export type Grade = 'ok' | 'warn' | 'bad'

export function grade(r95: number, tol: Tolerance): Grade {
  if (!Number.isFinite(r95) || r95 < 0) return 'bad'
  return r95 <= tol.green ? 'ok' : r95 <= tol.yellow ? 'warn' : 'bad'
}

/** The product's hard physical ceiling also applies to imported projects. */
export function physicalLimit(requested: number) {
  return Number.isFinite(requested) && requested > 0 ? Math.min(requested, INCH / 4) : 0
}

/** Leave margin between the displayed 95% radius and the physical limit.
 * For a 2D Gaussian, r(p) is proportional to sqrt(-2 log(1-p)). Require
 * the model's 99% envelope for green. This cannot cover a biased datum. */
export function greenCutoff(limit: number) {
  return physicalLimit(limit) * Math.sqrt(Math.log(.05) / Math.log(.01))
}

export function fieldTolerance(tolerance: Tolerance): Tolerance {
  return { ...tolerance, green: greenCutoff(tolerance.green) }
}

/** Grade conservatively. Require headroom to recover, never to downgrade. */
export function gradeSticky(r95: number, tol: Tolerance, prev?: Grade): Grade {
  const g = grade(r95, tol)
  if (!prev || prev === g || !Number.isFinite(r95)) return g
  const h = 0.1
  if (prev === 'ok') return g
  if (prev === 'warn') {
    if (g === 'ok') return r95 < tol.green * (1 - h) ? 'ok' : 'warn'
    return g
  }
  return r95 < tol.yellow * (1 - h) ? g : 'bad'
}

const GREEN: [number, number, number] = [0, 166, 81]
const YELLOW: [number, number, number] = [255, 209, 0]
const RED: [number, number, number] = [224, 16, 46]

function mix(a: number[], b: number[], t: number) {
  return a.map((x, i) => Math.round(x + (b[i] - x) * t))
}

/** Continuous heatmap colour for a 95% error radius against the tolerance budget. */
export function heat(r95: number, tol: Tolerance): string {
  if (!isFinite(r95)) return 'rgb(224,16,46)'
  let c: number[]
  if (r95 <= tol.green) c = mix(GREEN, YELLOW, Math.max(0, (r95 / tol.green - 0.6) / 0.4) * 0.35)
  else if (r95 <= tol.yellow) c = mix(YELLOW, [255, 140, 0], (r95 - tol.green) / (tol.yellow - tol.green))
  else c = mix([255, 120, 0], RED, Math.min(1, (r95 - tol.yellow) / tol.yellow))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

/** Resample a polyline at a fixed spacing (m). */
export function resample(pts: Vec3[], spacing: number): Vec3[] {
  const out: Vec3[] = [pts[0]]
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1]
    const L = v3.norm(v3.sub(b, a))
    const n = Math.max(1, Math.ceil(L / spacing))
    for (let k = 1; k <= n; k++) out.push(v3.lerp(a, b, k / n))
  }
  return out
}

export function lineLength(pts: Vec3[]) {
  let L = 0
  for (let i = 0; i + 1 < pts.length; i++) L += v3.norm(v3.sub(pts[i + 1], pts[i]))
  return L
}

/** Default layout lines a profile ships with (the tutorial's "check lines"). */
export function profileLines(p: Profile): LayoutLine[] {
  const f = -p.scene.floorToCenter
  if (p.id === 'tutorial') {
    // Labels persist in projects and reports. The guide displays the distances in the current units.
    const { side, levelEnd, floorEnd } = tutorialDimensions
    return [
      { id: 'level-3ft', label: 'Level line to the right', plane: 'wall', pts: [[side, 0, 0], [levelEnd, 0, 0]], source: 'profile' },
      { id: 'plumb', label: 'Plumb drop to floor', plane: 'wall', pts: [[0, -side / 2 - 0.08, 0], [0, f, 0]], source: 'profile' },
      { id: 'floor-12', label: 'Floor line parallel to wall', plane: 'floor', pts: [[-levelEnd, f, side], [levelEnd, f, side]], source: 'profile' },
      { id: 'floor-8ft', label: 'Floor line perpendicular to wall', plane: 'floor', pts: [[0, f, 0], [0, f, floorEnd]], source: 'profile' },
    ]
  }
  if (p.id === 'wall' || p.id === 'rim') {
    return [{ id: 'centerline', label: 'Floor centreline', plane: 'floor', pts: [[0, f, 0], [0, f, 72 * INCH]], source: 'profile' }]
  }
  if (p.id === 'mba-bezel') {
    return [
      { id: 'plumb', label: 'Plumb drop from centre', plane: 'wall', pts: [[0, -42 * INCH - 2.5 * INCH, 0], [0, f, 0]], source: 'profile' },
      { id: 'centerline', label: 'Floor centreline into the cave', plane: 'floor', pts: [[0, f, 0], [0, f, 72 * INCH]], source: 'profile' },
    ]
  }
  return []
}

/** Chain unordered segments into polylines (for mesh sections). */
export function chainSegments(segs: [Vec3, Vec3][], eps = 0.004): Vec3[][] {
  const key = (p: Vec3) => `${Math.round(p[0] / eps)},${Math.round(p[1] / eps)},${Math.round(p[2] / eps)}`
  const adj = new Map<string, { p: Vec3; seg: number }[]>()
  segs.forEach(([a, b], i) => {
    for (const p of [a, b]) {
      const k = key(p)
      if (!adj.has(k)) adj.set(k, [])
      adj.get(k)!.push({ p, seg: i })
    }
  })
  const used = new Uint8Array(segs.length)
  const lines: Vec3[][] = []
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    used[i] = 1
    const line: Vec3[] = [segs[i][0], segs[i][1]]
    for (const dir of [1, -1]) {
      for (;;) {
        const end = dir === 1 ? line[line.length - 1] : line[0]
        const next = (adj.get(key(end)) ?? []).find((e) => !used[e.seg])
        if (!next) break
        used[next.seg] = 1
        const [a, b] = segs[next.seg]
        const other = key(a) === key(end) ? b : a
        if (dir === 1) line.push(other)
        else line.unshift(other)
      }
    }
    lines.push(line)
  }
  return lines
}

/** Point on the guide at a fraction of its length, independent of tessellation. */
export function pointAlong(pts: Vec3[], fraction = 0.5): Vec3 {
  let left = lineLength(pts) * fraction
  for (let i = 1; i < pts.length; i++) {
    const d = v3.norm(v3.sub(pts[i], pts[i - 1]))
    if (d && left <= d) return v3.lerp(pts[i - 1], pts[i], left / d)
    left -= d
  }
  return pts[pts.length - 1]
}

/** Douglas-Peucker simplification in 3D. */
export function simplify(pts: Vec3[], tol: number): Vec3[] {
  if (pts.length < 3) return pts
  const a = pts[0], b = pts[pts.length - 1]
  const ab = v3.sub(b, a)
  const length2 = v3.dot(ab, ab)
  let best = -1, bi = 0
  for (let i = 1; i < pts.length - 1; i++) {
    // Measure to the finite segment. A closed loop has a zero-length
    // first chord, so split at the point farthest from its start.
    const t = length2 ? Math.max(0, Math.min(1, v3.dot(ab, v3.sub(pts[i], a)) / length2)) : 0
    const d = v3.norm(v3.sub(pts[i], v3.lerp(a, b, t)))
    if (d > best) { best = d; bi = i }
  }
  if (best <= tol) return [a, b]
  return [...simplify(pts.slice(0, bi + 1), tol).slice(0, -1), ...simplify(pts.slice(bi), tol)]
}

/** Section of a triangle soup (key coordinates) by the horizontal plane y = h. */
export function sectionAtHeight(pos: Float32Array, h: number): [Vec3, Vec3][] {
  const segs: [Vec3, Vec3][] = []
  for (let i = 0; i < pos.length; i += 9) {
    const P: Vec3[] = [[pos[i], pos[i + 1], pos[i + 2]], [pos[i + 3], pos[i + 4], pos[i + 5]], [pos[i + 6], pos[i + 7], pos[i + 8]]]
    const s = P.map((p) => p[1] - h)
    const hits: Vec3[] = []
    for (let k = 0; k < 3; k++) {
      const a = P[k], b = P[(k + 1) % 3], sa = s[k], sb = s[(k + 1) % 3]
      if ((sa < 0) !== (sb < 0)) hits.push(v3.lerp(a, b, sa / (sa - sb)))
    }
    if (hits.length === 2) segs.push([hits[0], hits[1]])
  }
  return segs
}
