// Natural features for free-camera tracking: an image pyramid, FAST-9 corners spread over a grid,
// and pyramidal Lucas-Kanade (inverse compositional, translation) with a forward-backward check.
// Pixel centres are on integer coordinates at every level (OpenCV convention, as vision.sample()).
import type { Vec2 } from './linalg'
import type { Gray } from './vision'

export type Pyramid = Gray[]

/** Level 0 is the image itself; each next level is a 2x2 box average (pixel i covers 2i, 2i+1). */
export function buildPyramid(img: Gray, levels: number): Pyramid {
  const out: Pyramid = [img]
  for (let l = 1; l < levels; l++) {
    const p = out[l - 1]
    const W = p.width >> 1, H = p.height >> 1
    if (W < 16 || H < 16) break
    const d = new Float32Array(W * H)
    for (let y = 0; y < H; y++) {
      const r0 = 2 * y * p.width, r1 = r0 + p.width
      for (let x = 0; x < W; x++) d[y * W + x] = 0.25 * (p.data[r0 + 2 * x] + p.data[r0 + 2 * x + 1] + p.data[r1 + 2 * x] + p.data[r1 + 2 * x + 1])
    }
    out.push({ width: W, height: H, data: d })
  }
  return out
}

/** Level-0 coordinate -> level-l coordinate (box averaging shifts pixel centres by half a pixel). */
export function toLevel(x: number, l: number) {
  return (x + 0.5) / (1 << l) - 0.5
}

function bil(img: Gray, x: number, y: number): number {
  const W = img.width, H = img.height
  if (x < 0) x = 0; else if (x > W - 1.001) x = W - 1.001
  if (y < 0) y = 0; else if (y > H - 1.001) y = H - 1.001
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0
  const i = y0 * W + x0, d = img.data
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + W] * (1 - fx) + d[i + W + 1] * fx) * fy
}

// ---- FAST-9 ----------------------------------------------------------------------------------------

const CIRCLE: Vec2[] = [
  [0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3],
  [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3],
]

export interface Corner { u: Vec2; score: number }

/**
 * FAST-9 corners (Rosten & Drummond), best per grid cell so features spread over the view.
 * `avoid` marks points that are already tracked: cells that hold `perCell` of them get no new ones,
 * and no new corner comes within `minDist` px of one.
 */
export function fastCorners(
  img: Gray,
  opts: { threshold?: number; cell?: number; perCell?: number; avoid?: Vec2[]; minDist?: number; border?: number } = {},
): Corner[] {
  const t = opts.threshold ?? 15
  const cell = opts.cell ?? 32
  const perCell = opts.perCell ?? 2
  const minDist = opts.minDist ?? 8
  const border = Math.max(4, opts.border ?? 8)
  const W = img.width, H = img.height, d = img.data
  const off = CIRCLE.map(([x, y]) => y * W + x)
  const cw = Math.ceil(W / cell), ch = Math.ceil(H / cell)
  const used = new Int32Array(cw * ch)
  const avoid = opts.avoid ?? []
  for (const a of avoid) {
    const cx = Math.floor(a[0] / cell), cy = Math.floor(a[1] / cell)
    if (cx >= 0 && cy >= 0 && cx < cw && cy < ch) used[cy * cw + cx]++
  }
  const best: Corner[][] = Array.from({ length: cw * ch }, () => [])
  const arc = new Int8Array(32)
  for (let y = border; y < H - border; y++) {
    for (let x = border; x < W - border; x++) {
      const ci = Math.floor(y / cell) * cw + Math.floor(x / cell)
      if (used[ci] >= perCell) continue
      const i = y * W + x, p = d[i], hi = p + t, lo = p - t
      // Any 9-arc of the 16 covers at least two of the compass points 0, 4, 8, 12.
      let b = 0, k = 0
      for (const j of [0, 4, 8, 12]) { const v = d[i + off[j]]; if (v > hi) b++; else if (v < lo) k++ }
      if (b < 2 && k < 2) continue
      let score = 0, found = false
      for (const sign of [1, -1]) {
        if ((sign === 1 ? b : k) < 2) continue
        for (let j = 0; j < 16; j++) {
          const v = d[i + off[j]]
          arc[j] = arc[j + 16] = sign === 1 ? (v > hi ? 1 : 0) : (v < lo ? 1 : 0)
        }
        let run = 0
        for (let j = 0; j < 32 && !found; j++) { run = arc[j] ? run + 1 : 0; if (run >= 9) found = true }
        if (found) {
          for (let j = 0; j < 16; j++) score += Math.max(0, Math.abs(d[i + off[j]] - p) - t)
          break
        }
      }
      if (!found) continue
      const list = best[ci]
      if (list.length < perCell * 4) list.push({ u: [x, y], score })
      else {
        let m = 0
        for (let q = 1; q < list.length; q++) if (list[q].score < list[m].score) m = q
        if (score > list[m].score) list[m] = { u: [x, y], score }
      }
    }
  }
  const out: Corner[] = []
  const md2 = minDist * minDist
  for (let ci = 0; ci < best.length; ci++) {
    const room = perCell - used[ci]
    if (room <= 0) continue
    const sorted = best[ci].sort((a, b) => b.score - a.score)
    let n = 0
    for (const c of sorted) {
      if (n >= room) break
      if (out.some((o) => (o.u[0] - c.u[0]) ** 2 + (o.u[1] - c.u[1]) ** 2 < md2)) continue
      if (avoid.some((a) => (a[0] - c.u[0]) ** 2 + (a[1] - c.u[1]) ** 2 < md2)) continue
      out.push(c)
      n++
    }
  }
  return out
}

// ---- pyramidal Lucas-Kanade -------------------------------------------------------------------------

export interface LKOptions {
  /** Half window (window = 2 * half + 1). */
  half?: number
  iterations?: number
  /** Smallest eigenvalue of the structure tensor per window pixel (gray²); below it the patch is flat. */
  minEig?: number
}

/**
 * Track p (level-0 px of `from`) into `to`, starting from guess (level-0 px in `to`). Returns the
 * tracked point and the mean absolute photometric residual, or null if the patch is flat or leaves.
 */
export function lkTrack(from: Pyramid, to: Pyramid, p: Vec2, guess: Vec2, opts: LKOptions = {}): { u: Vec2; err: number } | null {
  const half = opts.half ?? 5
  const iters = opts.iterations ?? 20
  const minEig = opts.minEig ?? 4
  const L = Math.min(from.length, to.length)
  const n = (2 * half + 1) ** 2
  const T = new Float32Array(n), GX = new Float32Array(n), GY = new Float32Array(n)
  let dx = (guess[0] - p[0]) / (1 << (L - 1)), dy = (guess[1] - p[1]) / (1 << (L - 1))
  let err = 0
  for (let l = L - 1; l >= 0; l--) {
    const A = from[l], B = to[l]
    const px = toLevel(p[0], l), py = toLevel(p[1], l)
    if (px < half + 1 || py < half + 1 || px > A.width - half - 2 || py > A.height - half - 2) {
      if (l === 0) return null
      dx *= 2; dy *= 2
      continue
    }
    let gxx = 0, gxy = 0, gyy = 0, k = 0
    for (let wy = -half; wy <= half; wy++) for (let wx = -half; wx <= half; wx++, k++) {
      const x = px + wx, y = py + wy
      T[k] = bil(A, x, y)
      const gx = 0.5 * (bil(A, x + 1, y) - bil(A, x - 1, y)), gy = 0.5 * (bil(A, x, y + 1) - bil(A, x, y - 1))
      GX[k] = gx; GY[k] = gy
      gxx += gx * gx; gxy += gx * gy; gyy += gy * gy
    }
    const det = gxx * gyy - gxy * gxy
    const tr = gxx + gyy
    const lmin = 0.5 * (tr - Math.sqrt(Math.max(0, tr * tr - 4 * det)))
    if (lmin / n < minEig) { if (l === 0) return null; dx *= 2; dy *= 2; continue }
    for (let it = 0; it < iters; it++) {
      let bx = 0, by = 0, e = 0
      k = 0
      for (let wy = -half; wy <= half; wy++) for (let wx = -half; wx <= half; wx++, k++) {
        const r = bil(B, px + dx + wx, py + dy + wy) - T[k]
        bx += GX[k] * r; by += GY[k] * r; e += Math.abs(r)
      }
      err = e / n
      const sx = (gyy * bx - gxy * by) / det, sy = (gxx * by - gxy * bx) / det
      dx -= sx; dy -= sy
      if (sx * sx + sy * sy < 1e-4) break
    }
    const qx = px + dx, qy = py + dy
    if (qx < 0 || qy < 0 || qx > B.width - 1 || qy > B.height - 1) return null
    if (l > 0) { dx *= 2; dy *= 2 }
  }
  return { u: [p[0] + dx, p[1] + dy], err }
}

/**
 * Track with a forward-backward check (Kalal et al. 2010): track p -> q, then q -> p'; keep q only
 * if p' returns within fbMax px of p and the patch still matches (err below errMax gray levels).
 */
export function lkTrackFB(from: Pyramid, to: Pyramid, p: Vec2, guess: Vec2, fbMax = 0.7, errMax = 12, opts: LKOptions = {}): Vec2 | null {
  const f = lkTrack(from, to, p, guess, opts)
  if (!f || f.err > errMax) return null
  const b = lkTrack(to, from, f.u, p, opts)
  if (!b) return null
  if ((b.u[0] - p[0]) ** 2 + (b.u[1] - p[1]) ** 2 > fbMax * fbMax) return null
  return f.u
}
