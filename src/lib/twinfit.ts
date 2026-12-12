// Twin-side keying: find the registration feature on a scan, fit it, and score candidates.
// Pure functions over typed arrays so they run in a worker, in tests, and in node scripts.
import { m3, rng, symEig, v3, type Mat3, type Vec3 } from './linalg'
import type { FeaturePrior } from './profiles'

export interface PlaneFit {
  centroid: Vec3
  normal: Vec3
  rms: number
  inliers: number
}

export function fitPlane(pts: Vec3[]): PlaneFit {
  const c: Vec3 = [0, 0, 0]
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2] }
  c[0] /= pts.length; c[1] /= pts.length; c[2] /= pts.length
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (const p of pts) {
    const d = v3.sub(p, c)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += d[i] * d[j]
  }
  const e = symEig(S)
  const n = v3.normalize(e.vectors[0] as Vec3)
  const rms = Math.sqrt(Math.max(0, e.values[0]) / pts.length)
  return { centroid: c, normal: n, rms, inliers: pts.length }
}

/** Orthonormal basis (u, v) spanning the plane with normal n, u as horizontal as possible (y up). */
export function planeBasis(n: Vec3, up: Vec3 = [0, 1, 0]): { u: Vec3; v: Vec3 } {
  let v = v3.sub(up, v3.scale(n, v3.dot(up, n)))
  if (v3.norm(v) < 1e-6) v = v3.sub([0, 0, 1], v3.scale(n, n[2]))
  v = v3.normalize(v)
  const u = v3.normalize(v3.cross(v, n))
  return { u, v }
}

export interface CircleFit {
  center: Vec3
  normal: Vec3
  radius: number
  /** RMS of 3D distance to the fitted circle (m). */
  rms: number
  /** Largest gap in angular coverage, degrees (smaller is better). */
  maxGapDeg: number
  coverageDeg: number
  points: number
}

/** Least-squares circle in 3D: plane by PCA, then Kasa + Gauss-Newton geometric refinement in-plane. */
export function fitCircle3D(pts: Vec3[], up: Vec3 = [0, 1, 0]): CircleFit {
  if (pts.length < 3) throw new Error('circle needs 3 points')
  const pl = fitPlane(pts)
  const { u, v } = planeBasis(pl.normal, up)
  const xy = pts.map((p) => {
    const d = v3.sub(p, pl.centroid)
    return [v3.dot(d, u), v3.dot(d, v)]
  })
  // Kasa: x^2 + y^2 + D x + E y + F = 0
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]
  for (const [x, y] of xy) {
    const row = [x, y, 1], rhs = -(x * x + y * y)
    for (let i = 0; i < 3; i++) { b[i] += row[i] * rhs; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j] }
  }
  const sol = solve3(A, b)
  let cx = -sol[0] / 2, cy = -sol[1] / 2
  let r = Math.sqrt(Math.max(1e-12, cx * cx + cy * cy - sol[2]))
  // Gauss-Newton on geometric distance.
  for (let it = 0; it < 30; it++) {
    const JTJ = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], JTr = [0, 0, 0]
    for (const [x, y] of xy) {
      const dx = x - cx, dy = y - cy
      const d = Math.hypot(dx, dy) || 1e-12
      const res = d - r
      const J = [-dx / d, -dy / d, -1]
      for (let i = 0; i < 3; i++) { JTr[i] += J[i] * res; for (let j = 0; j < 3; j++) JTJ[i][j] += J[i] * J[j] }
    }
    const step = solve3(JTJ, JTr.map((x) => -x))
    cx += step[0]; cy += step[1]; r += step[2]
    if (Math.hypot(...step) < 1e-10) break
  }
  const center = v3.add(pl.centroid, v3.add(v3.scale(u, cx), v3.scale(v, cy)))
  let s2 = 0
  const angles: number[] = []
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = xy[i]
    const inPlane = Math.hypot(x - cx, y - cy) - r
    const out = v3.dot(v3.sub(pts[i], pl.centroid), pl.normal)
    s2 += inPlane * inPlane + out * out
    angles.push(Math.atan2(y - cy, x - cx))
  }
  angles.sort((a, b) => a - b)
  let maxGap = 0
  for (let i = 0; i < angles.length; i++) {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI
    maxGap = Math.max(maxGap, next - angles[i])
  }
  return {
    center,
    normal: pl.normal,
    radius: r,
    rms: Math.sqrt(s2 / pts.length),
    maxGapDeg: (maxGap * 180) / Math.PI,
    coverageDeg: 360 - (maxGap * 180) / Math.PI,
    points: pts.length,
  }
}

function solve3(A: number[][], b: number[]): number[] {
  const M = m3.inverse([A[0][0], A[0][1], A[0][2], A[1][0], A[1][1], A[1][2], A[2][0], A[2][1], A[2][2]])
  return m3.mulVec(M, b as Vec3)
}

/** RANSAC circle fit tolerant of stray picks or edge points from other structure. */
export function ransacCircle(pts: Vec3[], tol: number, iters = 300, seed = 1): CircleFit & { inlierIdx: number[] } {
  const g = rng(seed)
  let bestIdx: number[] = []
  if (pts.length <= 4) {
    const f = fitCircle3D(pts)
    return { ...f, inlierIdx: pts.map((_, i) => i) }
  }
  for (let k = 0; k < iters; k++) {
    const a = pts[Math.floor(g.next() * pts.length)], b = pts[Math.floor(g.next() * pts.length)], c = pts[Math.floor(g.next() * pts.length)]
    let f: CircleFit
    try { f = fitCircle3D([a, b, c]) } catch { continue }
    if (!isFinite(f.radius) || f.radius <= 0) continue
    const idx: number[] = []
    for (let i = 0; i < pts.length; i++) if (distToCircle(pts[i], f) <= tol) idx.push(i)
    if (idx.length > bestIdx.length) bestIdx = idx
  }
  const f = fitCircle3D(bestIdx.map((i) => pts[i]))
  return { ...f, inlierIdx: bestIdx }
}

export function distToCircle(p: Vec3, c: Pick<CircleFit, 'center' | 'normal' | 'radius'>) {
  const d = v3.sub(p, c.center)
  const h = v3.dot(d, c.normal)
  const inPlane = v3.sub(d, v3.scale(c.normal, h))
  return Math.hypot(v3.norm(inPlane) - c.radius, h)
}

// ---------------------------------------------------------------------------
// Feature proposals on a coloured mesh
// ---------------------------------------------------------------------------

export interface MeshSamples {
  /** Triangle centroids (m), Y up. */
  P: Float32Array
  /** Triangle normals. */
  N: Float32Array
  /** Luminance 0..1 at the triangle (from texture or vertex colour). */
  L: Float32Array
  /** Triangle areas (m^2). */
  A: Float32Array
}

export interface PlaneCandidate extends PlaneFit {
  area: number
  orientation: 'vertical' | 'horizontal' | 'oblique'
  idx: Uint32Array
}

/** RANSAC planes on triangle centroids, largest first. */
export function proposePlanes(m: MeshSamples, opts: { tol?: number; max?: number; seed?: number } = {}): PlaneCandidate[] {
  const tol = opts.tol ?? 0.02
  const g = rng(opts.seed ?? 7)
  const n = m.P.length / 3
  const used = new Uint8Array(n)
  const out: PlaneCandidate[] = []
  const P = (i: number): Vec3 => [m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]]
  const Nn = (i: number): Vec3 => [m.N[i * 3], m.N[i * 3 + 1], m.N[i * 3 + 2]]
  for (let round = 0; round < (opts.max ?? 5); round++) {
    let best = { area: 0, n: [0, 0, 1] as Vec3, d: 0 }
    for (let k = 0; k < 400; k++) {
      const i = Math.floor(g.next() * n)
      if (used[i]) continue
      const nn = v3.normalize(Nn(i))
      const d = v3.dot(nn, P(i))
      let area = 0
      for (let j = 0; j < n; j += 7) {
        if (used[j]) continue
        if (Math.abs(v3.dot(nn, P(j)) - d) < tol && Math.abs(v3.dot(nn, Nn(j))) > 0.85) area += m.A[j]
      }
      if (area > best.area) best = { area, n: nn, d }
    }
    if (best.area === 0) break
    const idx: number[] = []
    let area = 0
    for (let j = 0; j < n; j++) {
      if (used[j]) continue
      if (Math.abs(v3.dot(best.n, P(j)) - best.d) < tol && Math.abs(v3.dot(best.n, Nn(j))) > 0.85) { idx.push(j); area += m.A[j] }
    }
    if (idx.length < 50) break
    for (const j of idx) used[j] = 1
    const fit = fitPlane(idx.filter((_, k) => k % Math.max(1, Math.floor(idx.length / 4000)) === 0).map(P))
    const vy = Math.abs(fit.normal[1])
    out.push({ ...fit, area, orientation: vy < 0.17 ? 'vertical' : vy > 0.94 ? 'horizontal' : 'oblique', idx: Uint32Array.from(idx), inliers: idx.length })
  }
  return out
}

export interface CircleCandidate {
  boundary?: boolean
  fit: CircleFit
  /** Fraction of the circumference with edge support. */
  support: number
  plane: PlaneCandidate | null
  edgePoints: Vec3[]
}

// A circular end surface has a geometric perimeter even where its material has
// no contrast. Estimate it without assuming a centre or forcing the prior radius.
// Centroids lie slightly inside the boundary. Do not inflate the result to match.
export function diskBoundary(m:MeshSamples, plane:PlaneCandidate, radius:number):CircleCandidate | null {
  if(plane.idx.length<240 || plane.area<0.45*Math.PI*radius*radius) return null
  const {u,v}=planeBasis(plane.normal)
  const points:Vec3[]=[]
  let centre:Vec3=[0,0,0]
  for(const i of plane.idx) {
    const p:Vec3=[m.P[i*3],m.P[i*3+1],m.P[i*3+2]]
    const q=v3.sub(p,v3.scale(plane.normal,v3.dot(v3.sub(p,plane.centroid),plane.normal)))
    points.push(q)
    centre=v3.add(centre,v3.scale(q,m.A[i]/plane.area))
  }
  let result:CircleCandidate | null=null
  for(let iter=0;iter<3;iter++){
    const count=144
    const bins=Array<Vec3|undefined>(count)
    const far=new Float64Array(count)
    for(const p of points){
      const d=v3.sub(p,centre),r=v3.norm(d)
      const j=Math.floor((Math.PI+Math.atan2(v3.dot(d,v),v3.dot(d,u)))*count/(2*Math.PI))%count
      if (r>far[j]) {bins[j]=p;far[j]=r}
    }
    const edge=bins.filter((p):p is Vec3=>!!p)
    if(edge.length<0.65*count)return null
    let fit
    try {fit=ransacCircle(edge,0.015,160,iter+11)} catch {return null}
    if(!Number.isFinite(fit.radius)||Math.abs(fit.radius-radius)>radius*0.18)return null
    centre=fit.center
    result={fit,plane,support:fit.inlierIdx.length/count,edgePoints:fit.inlierIdx.map(i=>edge[i]),boundary:true}
  }
  return result
}

/**
 * Find circles of a prior radius on a plane: rasterize luminance in plane coordinates,
 * take the gradient, Hough-vote centres for radii in range, then refine on edge points.
 */
export function proposeCircles(m: MeshSamples, plane: PlaneCandidate, radius: number, radiusTol: number, cell = 0.008): CircleCandidate[] {
  const { u, v } = planeBasis(plane.normal)
  const pts: [number, number, number][] = []
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (const i of plane.idx) {
    const p: Vec3 = [m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]]
    const d = v3.sub(p, plane.centroid)
    const x = v3.dot(d, u), y = v3.dot(d, v)
    pts.push([x, y, m.L[i]])
    minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y)
  }
  const W = Math.ceil((maxx - minx) / cell) + 1, H = Math.ceil((maxy - miny) / cell) + 1
  if (W * H > 4e6 || W < 8 || H < 8) return []
  const sum = new Float32Array(W * H), cnt = new Float32Array(W * H)
  for (const [x, y, l] of pts) {
    const i = Math.floor((y - miny) / cell) * W + Math.floor((x - minx) / cell)
    sum[i] += l; cnt[i]++
  }
  const img = new Float32Array(W * H)
  for (let i = 0; i < img.length; i++) img[i] = cnt[i] ? sum[i] / cnt[i] : NaN
  // Fill holes by neighbour averaging (a few passes).
  for (let pass = 0; pass < 4; pass++) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x
    if (!Number.isNaN(img[i])) continue
    let s = 0, c = 0
    for (const j of [i - 1, i + 1, i - W, i + W]) if (!Number.isNaN(img[j])) { s += img[j]; c++ }
    if (c >= 2) img[i] = s / c
  }
  // Gradient.
  const gx = new Float32Array(W * H), gy = new Float32Array(W * H), mag = new Float32Array(W * H)
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x
    const a = img[i - W - 1], b = img[i - W], c = img[i - W + 1], d = img[i - 1], f = img[i + 1], g2 = img[i + W - 1], h = img[i + W], k = img[i + W + 1]
    if ([a, b, c, d, f, g2, h, k].some(Number.isNaN)) continue
    gx[i] = c + 2 * f + k - a - 2 * d - g2
    gy[i] = g2 + 2 * h + k - a - 2 * b - c
    mag[i] = Math.hypot(gx[i], gy[i])
  }
  const sorted = Array.from(mag).filter((x) => x > 0).sort((a, b) => a - b)
  const thr = sorted[Math.floor(sorted.length * 0.9)] ?? 0
  // Hough: vote along the gradient direction (both signs) at radii in range.
  const acc = new Float32Array(W * H)
  const rmin = radius * (1 - radiusTol), rmax = radius * (1 + radiusTol)
  const edges: number[] = []
  for (let i = 0; i < mag.length; i++) {
    if (!(mag[i] > 0) || mag[i] < thr) continue
    edges.push(i)
    const x = i % W, y = Math.floor(i / W)
    const dx = gx[i] / mag[i], dy = gy[i] / mag[i]
    for (let r = rmin; r <= rmax; r += cell) {
      for (const s of [1, -1]) {
        const cx = Math.round(x + (s * dx * r) / cell), cy = Math.round(y + (s * dy * r) / cell)
        if (cx >= 0 && cy >= 0 && cx < W && cy < H) acc[cy * W + cx] += mag[i]
      }
    }
  }
  // Peaks.
  const peaks: { i: number; v: number }[] = []
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, a = acc[i]
    if (a <= 0) continue
    let isMax = true
    for (let dy = -2; dy <= 2 && isMax; dy++) for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && acc[i + dy * W + dx] > a) { isMax = false; break }
    if (isMax) peaks.push({ i, v: a })
  }
  peaks.sort((a, b) => b.v - a.v)
  const out: CircleCandidate[] = []
  const disk = diskBoundary(m,plane,radius)
  if (disk && disk.support >= 0.6) out.push(disk)
  for (const pk of peaks.slice(0, 4)) {
    const cx = minx + ((pk.i % W) + 0.5) * cell, cy = miny + (Math.floor(pk.i / W) + 0.5) * cell
    // Edge points near the prior radius around this centre.
    const ep: Vec3[] = []
    const bins = new Set<number>()
    for (const i of edges) {
      const x = minx + ((i % W) + 0.5) * cell, y = miny + (Math.floor(i / W) + 0.5) * cell
      const r = Math.hypot(x - cx, y - cy)
      if (r < rmin || r > rmax) continue
      ep.push(v3.add(plane.centroid, v3.add(v3.scale(u, x), v3.scale(v, y))))
      bins.add(Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * 72))
    }
    if (ep.length < 12) continue
    const fit = ransacCircle(ep, cell * 1.5, 300, pk.i)
    out.push({ fit, support: bins.size / 72, plane, edgePoints: fit.inlierIdx.map((k) => ep[k]) })
  }
  // A near-nominal diameter alone can also describe incidental texture
  // on an opposing wall. Associate visible rings with their physical end cap.
  for (const c of out) if (disk && disk.support >= 0.6 &&
    v3.norm(v3.sub(c.fit.center,disk.fit.center)) <= 0.02) c.boundary = true
  return out
}

export interface ScoredFeature {
  id: string
  prior: FeaturePrior
  label: string
  score: number
  /** Per-term contributions for the UI's breakdown bars. */
  terms: { name: string; value: number; weight: number }[]
  circle?: CircleFit
  plane?: PlaneFit
  note: string
}

/**
 * The weighted model: a transparent score per candidate. Terms are 0..1, weights come from the
 * profile prior. No hidden state: every term is shown to the user.
 */
export function scoreCircle(prior: FeaturePrior, c: CircleCandidate, layoutExtent: number): ScoredFeature {
  const expectedR = (prior.expected ?? c.fit.radius * 2) / 2
  const relErr = Math.abs(c.fit.radius - expectedR) / expectedR
  const size = Math.exp(-0.5 * (relErr / Math.max(0.005, (prior.sizeTol ?? 0.05) / 2)) ** 2)
  const fitQ = Math.exp(-c.fit.rms / 0.008)
  const support = Math.min(1, c.support / 0.75)
  const vert = c.plane ? 1 - Math.abs(c.fit.normal[1]) : 0.5
  const orient = prior.orientation === 'vertical' ? vert : prior.orientation === 'horizontal' ? 1 - vert : 1
  const baseline = Math.min(1, (2 * c.fit.radius) / Math.max(0.5, layoutExtent * 0.5))
  const terms = [
    { name: 'size matches prior', value: size, weight: 0.3 },
    { name: 'edge support', value: support, weight: 0.25 },
    { name: 'fit residual', value: fitQ, weight: 0.2 },
    { name: 'orientation', value: orient, weight: 0.15 },
    { name: 'baseline', value: baseline, weight: 0.1 },
  ]
  if (c.boundary) {
    for (const t of terms) t.weight *= 0.8
    terms.push({ name: 'circular surface boundary', value: 1, weight: 0.2 })
  }
  const raw = terms.reduce((s, t) => s + t.value * t.weight, 0)
  return {
    id: `${prior.id}:${c.fit.center.map((x) => x.toFixed(3)).join(',')}`,
    prior,
    // Diameter and residual stay in the fit until display so unit changes
    // apply to cached proposals without running the search again.
    label: prior.label,
    score: raw * prior.weight,
    terms,
    circle: c.fit,
    note: `${(relErr * 100).toFixed(1)}% from expected size, ${(c.support * 100).toFixed(0)}% of the rim found`,
  }
}

/** Datum: origin at circle centre, +y up (gravity), +z along the chosen normal side. */
export function datumFromCircle(c: CircleFit, towardViewer: Vec3, up: Vec3 = [0, 1, 0]): { R: Mat3; t: Vec3 } {
  let z = c.normal
  if (v3.dot(z, towardViewer) < 0) z = v3.scale(z, -1)
  // Level: remove the vertical component of z so the datum floor stays level.
  z = v3.normalize(v3.sub(z, v3.scale(up, v3.dot(z, up))))
  const y = v3.normalize(up)
  const x = v3.cross(y, z)
  // key = R (native - center)
  const R: Mat3 = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]]
  return { R, t: v3.scale(m3.mulVec(R, c.center), -1) }
}

/**
 * Which side of a feature plane holds more of the scan: +1 along `normal`, -1 against it. A scan
 * is mostly the room it was taken from, so this is the side the scanner stood on. Ignores the
 * wall itself (within 5 cm) and far clutter (beyond 4 m). `balance` is how lopsided the split is,
 * 0 (even: a scan of the wall face alone, side unknown) to 1 (all on one side).
 */
export function massSideOf(m: Pick<MeshSamples, 'P' | 'A'>, center: Vec3, normal: Vec3): { side: 1 | -1; balance: number } {
  let pos = 0, neg = 0
  for (let i = 0; i < m.A.length; i++) {
    const d: Vec3 = [m.P[i * 3] - center[0], m.P[i * 3 + 1] - center[1], m.P[i * 3 + 2] - center[2]]
    const along = v3.dot(d, normal)
    if (v3.norm(d) >= 4 || Math.abs(along) <= 0.05) continue
    if (along > 0) pos += m.A[i]; else neg += m.A[i]
  }
  const tot = pos + neg
  return { side: pos >= neg ? 1 : -1, balance: tot > 0 ? Math.abs(pos - neg) / tot : 0 }
}

/**
 * The twin's own floor, from horizontal surface area in key coordinates. Find the lowest
 * band holding at least 40% of the strongest level's area, then refine its center.
 * Returns key-frame y (m; negative = below the key centre) or null when there is too little floor.
 * Inputs are surfels: positions P, normals N (sign ignored) and areas A.
 */
export function floorLevel(P: ArrayLike<number>, N: ArrayLike<number>, A: ArrayLike<number>, opts: { below?: number; minArea?: number } = {}): { y: number; area: number } | null {
  const below = opts.below ?? -0.3, minArea = opts.minArea ?? 0.3
  const rows: number[] = []
  const height = (i: number) => P[rows[i] * 3 + 1]
  for (let i = 0; i < A.length; i++) {
    const y = P[i * 3 + 1], up = Math.abs(N[i * 3 + 1])
    if (Number.isFinite(y) && y < below && Number.isFinite(up) && up >= .9 &&
        Number.isFinite(A[i]) && A[i] > 0) rows.push(i)
  }
  if (!rows.length) return null
  rows.sort((i, j) => P[i * 3 + 1] - P[j * 3 + 1])

  // Slide a 5 cm window over the actual heights. Both ends advance only
  // once through the data. Rounding heights to absolute bins made the
  // result depend on the coordinate origin, even for identical geometry.
  // Two rounded coordinates can straddle an inclusive boundary by a
  // fraction of a micron at room scale. Keep this guard independent of
  // distant outliers, and do not relax the area or normal thresholds.
  const rounding = P instanceof Float32Array ? 1e-6 : 1e-12
  const radius = .025 + rounding
  const support = new Float64Array(rows.length)
  let lo = 0, hi = 0, mass = 0, peak = 0
  for (let i = 0; i < rows.length; i++) {
    const y = height(i)
    while (lo < i && y - height(lo) > radius) mass -= A[rows[lo++]]
    while (hi < rows.length && height(hi) - y <= radius) mass += A[rows[hi++]]
    support[i] = mass
    peak = Math.max(peak, mass)
  }
  if (!Number.isFinite(peak) || peak < minArea) return null

  // The first crossing often lies on the low fringe of a noisy floor.
  // Find the strongest support in that band, stopping at the next gap.
  const threshold = .4 * peak
  let best = support.findIndex(s => s >= threshold)
  for (let i = best + 1; i < rows.length; i++) {
    if (support[i] < threshold || height(i) - height(i - 1) > radius) break
    if (support[i] > support[best]) best = i
  }
  // Center the final 3 cm trim on the area median of the window. A single
  // low sample can otherwise move the cutoff even if its area is tiny.
  let middle = best, remaining = support[best] / 2
  while (middle > 0 && height(best) - height(middle - 1) <= radius) middle--
  while (middle < rows.length - 1 && (remaining -= A[rows[middle]]) > 0) middle++
  const center = height(middle)
  let delta = 0, area = 0
  for (const i of rows) {
    const d = P[i * 3 + 1] - center
    if (Math.abs(d) <= .03 + rounding) { delta += d * A[i]; area += A[i] }
  }
  return area >= minArea && Number.isFinite(area) && Number.isFinite(delta) ? { y: center + delta / area, area } : null
}

// Fraction of a triangle at or below h, with ordered vertex heights.
// A horizontal cut removes a similar triangle from the low or high tip.
// The endpoint cases also handle horizontal faces and tied vertices.
function areaBelow(h: number, a: number, b: number, c: number) {
  if (h >= c) return 1
  if (h <= a) return 0
  if (h <= b) return (h-a)**2 / ((b-a)*(c-a))
  return 1 - (c-h)**2 / ((c-b)*(c-a))
}

/** floorLevel for a flat triangle soup (9 floats per triangle, key coordinates). */
export function floorFromTriangles(pos: Float32Array, opts?: { below?: number; minArea?: number }): {y: number; area: number; spread?: number} | null {
  const n = Math.floor(pos.length / 9)
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), A = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const o = i * 9
    const a: Vec3 = [pos[o], pos[o + 1], pos[o + 2]], b: Vec3 = [pos[o + 3], pos[o + 4], pos[o + 5]], c: Vec3 = [pos[o + 6], pos[o + 7], pos[o + 8]]
    const cr = v3.cross(v3.sub(b, a), v3.sub(c, a))
    const L = v3.norm(cr)
    A[i] = L / 2
    if (L > 0) { N[i * 3] = cr[0] / L; N[i * 3 + 1] = cr[1] / L; N[i * 3 + 2] = cr[2] / L }
    P[i * 3] = (a[0] + b[0] + c[0]) / 3; P[i * 3 + 1] = (a[1] + b[1] + c[1]) / 3; P[i * 3 + 2] = (a[2] + b[2] + c[2]) / 3
  }
  const level = floorLevel(P, N, A, opts)
  if (!level) return level
  // Keep the fitted level. For variation, clip the actual near-horizontal
  // faces to its ±100 mm band. A centroid alone can hide most of a slope.
  // P and A are free after the fit. Reuse their prefixes for ordered
  // heights and original areas, without altering the caller's triangles.
  const bottom = level.y - .1, top = level.y + .1
  let count = 0, mass = 0, excluded = 0, min = top, max = bottom
  for (let i = 0; i < n; i++) {
    if (!(Math.abs(N[3*i+1]) >= .966 && A[i] > 0 && Number.isFinite(A[i]))) continue
    let a = pos[9*i+1], b = pos[9*i+4], c = pos[9*i+7]
    if (a > b) [a, b] = [b, a]
    if (b > c) [b, c] = [c, b]
    if (a > b) [a, b] = [b, a]
    if (c < bottom || a > top) continue
    const below = a < bottom ? areaBelow(bottom, a, b, c) : 0
    const inside = areaBelow(top, a, b, c) - below
    if (!(inside > 0)) continue
    mass += A[i] * inside
    excluded += A[i] * below
    min = Math.min(min, a)
    max = Math.max(max, c)
    P[3*count] = a
    P[3*count+1] = b
    P[3*count+2] = c
    A[count++] = A[i]
  }
  if (!count || mass < (opts?.minArea ?? .3)) return level
  function height(fraction: number) {
    const target = excluded + fraction * mass
    let lo = Math.max(bottom, min), hi = Math.min(top, max)
    // At most 32 halvings of 200 mm. Keep the first crossing for steps.
    for (let pass = 0; pass < 32 && hi > lo; pass++) {
      const h = (lo + hi) / 2
      let area = 0
      for (let i = 0; i < count && area < target; i++)
        area += A[i] * areaBelow(h, P[3*i], P[3*i+1], P[3*i+2])
      if (area < target) lo = h
      else hi = h
    }
    return hi
  }
  return { ...level, spread: height(.9) - height(.1) }
}
