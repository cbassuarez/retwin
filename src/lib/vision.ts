import { AR, type ArucoPoint } from '../vendor/aruco/aruco.js'
import type { Mat3, Vec2 } from './linalg'
import { homographyDLT } from './pose'
import { TAG_CELLS, TAG_DICTIONARY, tagBits } from './tags'

export interface Gray {
  width: number
  height: number
  data: Float32Array
}

export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Gray {
  const out = new Float32Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]
  return { width, height, data: out }
}

export function blur(img: Gray, sigma: number): Gray {
  const { width: W, height: H } = img
  const r = Math.max(1, Math.ceil(sigma * 2.5))
  const k = new Float32Array(2 * r + 1)
  let s = 0
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r] }
  for (let i = 0; i < k.length; i++) k[i] /= s
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let a = 0
    for (let i = -r; i <= r; i++) a += k[i + r] * img.data[y * W + Math.min(W - 1, Math.max(0, x + i))]
    tmp[y * W + x] = a
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let a = 0
    for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(H - 1, Math.max(0, y + i)) * W + x]
    out[y * W + x] = a
  }
  return { width: W, height: H, data: out }
}

export function sample(img: Gray, x: number, y: number): number {
  const W = img.width, H = img.height
  if (x < 0 || y < 0 || x > W - 1.001 || y > H - 1.001) return NaN
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const fx = x - x0, fy = y - y0
  const i = y0 * W + x0
  const d = img.data
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + W] * (1 - fx) + d[i + W + 1] * fx) * fy
}

export interface EdgeHit {
  /** Signed offset along n from the predicted point, pixels. */
  offset: number
  /** Gradient magnitude at the peak (gray levels per pixel). */
  strength: number
}

/**
 * 1-D search along a normal for the strongest edge of the expected polarity
 * (polarity +1: intensity increases along +n). Sub-pixel by parabolic fit.
 */
export function searchEdge(img: Gray, u: Vec2, n: Vec2, range: number, polarity: 1 | -1, minStrength = 4): EdgeHit | null {
  const step = 0.5
  const N = Math.floor(range / step)
  const vals: number[] = []
  for (let k = -N - 1; k <= N + 1; k++) {
    const v = sample(img, u[0] + n[0] * k * step, u[1] + n[1] * k * step)
    if (Number.isNaN(v)) return null
    vals.push(v)
  }
  let best = -Infinity, bi = -1
  const grad: number[] = []
  for (let k = 1; k < vals.length - 1; k++) {
    const gk = (polarity * (vals[k + 1] - vals[k - 1])) / (2 * step)
    grad.push(gk)
  }
  for (let k = 1; k < grad.length - 1; k++) {
    if (grad[k] > best && grad[k] >= grad[k - 1] && grad[k] >= grad[k + 1]) { best = grad[k]; bi = k }
  }
  if (bi < 0 || best < minStrength) return null
  const a = grad[bi - 1], b = grad[bi], c = grad[bi + 1]
  const den = a - 2 * b + c
  const sub = den !== 0 ? (0.5 * (a - c)) / den : 0
  const offset = (bi + sub - N) * step
  return { offset, strength: best }
}

export interface DetectedTag {
  id: number
  /** TL, TR, BR, BL as seen looking at the printed tag. Sub-pixel refined. */
  corners: Vec2[]
  hamming: number
  /** Corner refinement converged on all four sides. */
  refined: boolean
}

let detector: InstanceType<typeof AR.Detector> | null = null

/** Detect tags and refine each corner by fitting lines to sub-pixel edge samples along each side. */
export function detectTags(rgba: Uint8ClampedArray, width: number, height: number, smooth?: Gray, rawGray?: Gray): DetectedTag[] {
  detector ??= new AR.Detector({ dictionaryName: TAG_DICTIONARY })
  const gray = rawGray ?? toGray(rgba, width, height)
  const raw = detector.detectImage(width, height, rgba)
  const img = smooth ?? blur(gray, 0.8)
  const out: DetectedTag[] = []
  for (const m of raw) {
    // js-aruco's order puts the marker's top-left first and runs clockwise in the image.
    const c = m.corners.map((p) => [p.x, p.y] as Vec2)
    const ref = printedQuad(gray, c) ?? refineQuad(img, c)
    const corners = ref ?? c
    // The decoder tolerates bit errors, so plain dark squares (taped shapes, picture frames) can
    // decode as tags. Re-read every cell against the expected code and reject anything doubtful.
    if (m.hammingDistance > 1 || !verifyTag(img, corners, m.id)) {
      // At grazing angles a cell can be only one pixel high. A second read
      // without the smoothing kernel must match all 36 cells exactly.
      const bits = readTag(gray, corners)
      if (!bits || bits.join('') !== tagBits(m.id).flat().join('')) continue
    }
    out.push({ id: m.id, corners, hamming: m.hammingDistance, refined: !!ref })
  }

  // The default detector rejects edges under 10 px and can suppress the
  // printed border in favour of a nearby paper outline. Reuse its contours
  // before proximity filtering. Only a complete, exact code can add a tag.
  const internals = detector as typeof detector & {
    contours: unknown[]
    findCandidates(contours: unknown[], minPerimeter: number, epsilon: number, minSide: number): ArucoPoint[][]
    clockwiseCorners(candidates: ArucoPoint[][]): ArucoPoint[][]
  }
  const all = internals.clockwiseCorners(internals.findCandidates(internals.contours, 38, .035, 7))
  const center = (a: Vec2[], i: number) => (a[0][i] + a[1][i] + a[2][i] + a[3][i]) / 4
  const covered = (c: Vec2[]) => out.some(t =>
    Math.hypot(center(c, 0) - center(t.corners, 0), center(c, 1) - center(t.corners, 1)) < 5
  )
  // Bound the extra subpixel fits in textured scenes.
  let attempts = 0
  for (const q of all) {
    const c = q.map(p => [p.x, p.y] as Vec2)
    if (covered(c)) continue
    if (++attempts > 48) break
    const r = printedQuad(gray, c)
    if (!r) continue
    const bits = readTag(gray, r)
    if (!bits) continue
    const m = exactMatch(bits)
    if (!m) continue
    const corners = r.map((_, i) => r[(i + 4 - m.rotation) % 4])
    out.push({ id: m.id, corners, hamming: 0, refined: true })
  }
  return out
}

/**
 * Strict tag check on the grey image: dark border, light quiet zone around it, and every inner
 * cell clearly black or white and equal to the dictionary code (at most one cell off).
 */
export function verifyTag(img: Gray, corners: Vec2[], id: number): boolean {
  const bits = readTag(img, corners)
  if (!bits) return false
  const wanted = tagBits(id).flat()
  return bits.filter((b, i) => b !== wanted[i]).length <= 1
}

let codeMap: Map<string, number> | undefined
/** Read a code in each quarter-turn, retaining its printed top-left corner. */
function exactMatch(bits: number[]) {
  codeMap ??= new Map(new AR.Dictionary(TAG_DICTIONARY).codeList.map((_, id) => [tagBits(id).flat().join(''), id]))
  for (let rotation = 0; rotation < 4; rotation++) {
    const id = codeMap.get(bits.join(''))
    if (id != null) return { id, rotation }
    bits = bits.map((_, i) => bits[(5 - i % 6) * 6 + Math.floor(i / 6)])
  }
  return null
}

function readTag(img: Gray, corners: Vec2[]) {
  const n = TAG_CELLS
  let H: Mat3
  try {
    H = homographyDLT([[0, 0], [n, 0], [n, n], [0, n]], corners)
  } catch {
    return null
  }
  const at = (x: number, y: number) => {
    const w = H[6] * x + H[7] * y + H[8]
    return sample(img, (H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w)
  }
  const cell = (i: number, j: number) => {
    let s = 0, k = 0
    for (const dy of [0.35, 0.5, 0.65]) for (const dx of [0.35, 0.5, 0.65]) {
      const v = at(j + dx, i + dy)
      if (Number.isFinite(v)) { s += v; k++ }
    }
    return k ? s / k : NaN
  }
  const border: number[] = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i === 0 || j === 0 || i === n - 1 || j === n - 1) border.push(cell(i, j))
  const quiet: number[] = []
  for (let k = 0; k < n; k++) quiet.push(at(k + 0.5, -0.45), at(k + 0.5, n + 0.45), at(-0.45, k + 0.5), at(n + 0.45, k + 0.5))
  const med = (a: number[]) => {
    const f = a.filter(Number.isFinite).sort((x, y) => x - y)
    return f.length ? f[Math.floor(f.length / 2)] : NaN
  }
  const dark = med(border), light = med(quiet)
  if (!Number.isFinite(dark) || !Number.isFinite(light) || light - dark < 25) return null
  const mid = (dark + light) / 2, span = light - dark
  // Border: nearly all cells dark.
  if (border.filter((v) => v > mid).length > 2) return null
  const bits: number[] = []
  let vague = 0
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const v = cell(i + 1, j + 1)
    if (!Number.isFinite(v)) return null
    if (Math.abs(v - mid) < 0.18 * span) vague++
    bits.push(v > mid ? 1 : 0)
  }
  return vague <= 4 ? bits : null
}

function fitLine(pts: Vec2[]): { p: Vec2; d: Vec2 } | null {
  if (pts.length < 3) return null
  let mx = 0, my = 0
  for (const p of pts) { mx += p[0]; my += p[1] }
  mx /= pts.length; my /= pts.length
  let sxx = 0, sxy = 0, syy = 0
  for (const p of pts) {
    const dx = p[0] - mx, dy = p[1] - my
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  return { p: [mx, my], d: [Math.cos(ang), Math.sin(ang)] }
}

function intersect(a: { p: Vec2; d: Vec2 }, b: { p: Vec2; d: Vec2 }): Vec2 | null {
  const den = a.d[0] * b.d[1] - a.d[1] * b.d[0]
  if (Math.abs(den) < 1e-9) return null
  const dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1]
  const s = (dx * b.d[1] - dy * b.d[0]) / den
  return [a.p[0] + a.d[0] * s, a.p[1] + a.d[1] * s]
}

/** Quad corner refinement: black square on white, corners clockwise in the image. */
export function refineQuad(img: Gray, c: Vec2[]): Vec2[] | null {
  const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4
  const cy = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4
  const lines: ({ p: Vec2; d: Vec2 } | null)[] = []
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4]
    const L = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (L < 8) return null
    const t: Vec2 = [(q[0] - p[0]) / L, (q[1] - p[1]) / L]
    let n: Vec2 = [t[1], -t[0]]
    const mid: Vec2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    if ((mid[0] - cx) * n[0] + (mid[1] - cy) * n[1] < 0) n = [-n[0], -n[1]] // outward
    const K = Math.max(6, Math.min(40, Math.floor(L / 3)))
    const hits: Vec2[] = []
    for (let k = 0; k < K; k++) {
      const s = 0.12 + (0.76 * k) / (K - 1)
      const u: Vec2 = [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s]
      const h = searchEdge(img, u, n, Math.min(4, L / 8), 1, 6)
      if (h) hits.push([u[0] + n[0] * h.offset, u[1] + n[1] * h.offset])
    }
    const line = fitLine(hits)
    if (!line) return null
    lines.push(line)
  }
  const out: Vec2[] = []
  for (let i = 0; i < 4; i++) {
    const x = intersect(lines[(i + 3) % 4]!, lines[i]!)
    if (!x) return null
    if (Math.hypot(x[0] - c[i][0], x[1] - c[i][1]) > 6) return null
    out.push(x)
  }
  return out
}

/** Locate each printed edge on its unblurred scan lines. A local half-intensity
 * crossing is less biased by the next white cell than a smoothed gradient peak. */
function printedQuad(gray: Gray, c: Vec2[]): Vec2[] | null {
  const lines: NonNullable<ReturnType<typeof fitLine>>[] = []
  for (let k = 0; k < 4; k++) {
    const a = c[k], b = c[(k + 1) % 4]
    const u = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? 0 : 1
    const v = 1 - u
    const dir = Math.sign(b[u] - a[u]) * (u ? 1 : -1)
    if (Math.abs(a[u] - b[u]) < 6) return null
    const lo = Math.ceil(Math.min(a[u], b[u]) + 1.1), hi = Math.floor(Math.max(a[u], b[u]) - 1.1)
    const hits: Vec2[] = []
    for (let i = lo; i <= hi; i++) {
      const p = a[v] + (b[v] - a[v]) * (i - a[u]) / (b[u] - a[u])
      if (i < 0 || i >= (u ? gray.height : gray.width) || p < 4 || p > (v ? gray.height : gray.width) - 5) continue
      const at = (j: number) => gray.data[u ? i * gray.width + j : j * gray.width + i]
      let best = 22, jBest = 0
      for (let d = -2; d <= 1; d++) {
        const j = Math.round(p) + d
        const grad = (at(j + 1) - at(j)) * dir
        if (grad > best) { best = grad; jBest = j }
      }
      if (best <= 22) continue
      const j = jBest
      const y0 = at(j), y1 = at(j + 1)
      const dark = Math.min(y0, y1, at(dir > 0 ? j - 1 : j + 2))
      const light = Math.max(y0, y1, at(dir > 0 ? j + 2 : j - 1))
      if (light - dark < 40 || best < .35 * (light - dark)) continue
      // Integrate fractional coverage of the two pixels straddling the edge.
      const x = j + .5 + dir * (dark + light - y0 - y1) / (light - dark)
      if (Math.abs(x - p) <= 1.55) hits.push(u ? [x, i] : [i, x])
    }
    const first = fitLine(hits)
    if (!first) return null
    const keep = hits.filter(t => Math.abs((t[0] - first.p[0]) * first.d[1] - (t[1] - first.p[1]) * first.d[0]) < .45)
    const line = fitLine(keep)
    if (!line || keep.length < .5 * (hi - lo)) return null
    lines.push(line)
  }
  const out: Vec2[] = []
  for (let i = 0; i < 4; i++) {
    const x = intersect(lines[(i + 3) % 4], lines[i])
    if (!x || Math.hypot(x[0] - c[i][0], x[1] - c[i][1]) > 2) return null
    out.push(x)
  }
  return out
}
