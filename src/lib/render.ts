// Ground-truth software renderer: the simulator source and the test harness use the same pixels.
import { cameraCenter, unproject, type Intrinsics, type Pose } from './camera'
import { m3, rng, v3, type Vec3 } from './linalg'
import { shapeTester, tagRotation, type KeyScene } from './scene'
import { tagBits, tagCellWhite } from './tags'

export interface RenderOptions {
  supersample?: number
  noise?: number // gray levels, 1 sigma
  seed?: number
  /** Overall exposure multiplier. */
  exposure?: number
  /** Optional extra layout tape on the floor/wall drawn as ground truth (key coordinates polylines). */
  groundTape?: { pts: Vec3[]; width: number; plane: 'wall' | 'floor' }[]
  /**
   * Imperfect tape: smooth displacement of the key shapes' outlines. Long wavelengths model hand
   * placement wobble (both edges move together), short ones ragged edges.
   */
  tapeWobble?: TapeWobble[]
  /**
   * Test fixture for free-camera tracking (a labelled stand-in for a real room): side walls at
   * x = ±halfWidth, a front wall at z = depth and a ceiling, all hung with "posters" (nested
   * rectangles, so there are natural corners). The key wall gets posters too, except in a clear
   * zone 0.25 m around the key and the wall tags (as on a real wall kept clear for the key).
   * Without it: the key wall and the floor only.
   */
  room?: Room
}

export interface Room { halfWidth: number; depth: number; height: number }

export type SurfaceKind = 'wall' | 'floor' | 'side' | 'front' | 'ceiling'

/** Nearest surface along the ray C + s d, or null. The key wall is z = 0, the floor y = floorY. */
export function hitSurface(C: Vec3, d: Vec3, floorY: number, room?: Room): { s: number; kind: SurfaceKind; n: Vec3 } | null {
  let best = Infinity, kind: SurfaceKind = 'wall', n: Vec3 = [0, 0, 1]
  const inX = (x: number) => !room || Math.abs(x) <= room.halfWidth
  const inY = (y: number) => y >= floorY && (!room || y <= floorY + room.height)
  const inZ = (z: number) => z >= 0 && (!room || z <= room.depth)
  if (d[2] < -1e-9) {
    const s = -C[2] / d[2]
    if (s > 0 && inY(C[1] + d[1] * s) && inX(C[0] + d[0] * s)) { best = s; kind = 'wall'; n = [0, 0, 1] }
  }
  if (d[1] < -1e-9) {
    const s = (floorY - C[1]) / d[1]
    if (s > 0 && s < best && inZ(C[2] + d[2] * s) && inX(C[0] + d[0] * s)) { best = s; kind = 'floor'; n = [0, 1, 0] }
  }
  if (room) {
    if (d[1] > 1e-9) {
      const s = (floorY + room.height - C[1]) / d[1]
      if (s > 0 && s < best && inZ(C[2] + d[2] * s) && inX(C[0] + d[0] * s)) { best = s; kind = 'ceiling'; n = [0, -1, 0] }
    }
    for (const sx of [-1, 1]) {
      if (d[0] * sx <= 1e-9) continue
      const s = (sx * room.halfWidth - C[0]) / d[0]
      if (s > 0 && s < best && inY(C[1] + d[1] * s) && inZ(C[2] + d[2] * s)) { best = s; kind = 'side'; n = [-sx, 0, 0] }
    }
    if (d[2] > 1e-9) {
      const s = (room.depth - C[2]) / d[2]
      if (s > 0 && s < best && inY(C[1] + d[1] * s) && inX(C[0] + d[0] * s)) { best = s; kind = 'front'; n = [0, 0, -1] }
    }
  }
  return Number.isFinite(best) ? { s: best, kind, n } : null
}

/** Nested rectangles at three scales on plain paint: corners for feature tracking. */
function posters(a: number, b: number): number {
  let v = 0.8 + 0.04 * valueNoise(a * 30, b * 30)
  for (const sc of [0.9, 0.35, 0.13]) {
    const ia = Math.floor(a / sc), ib = Math.floor(b / sc)
    if (hash2(ia * 1.37 + sc * 11, ib * 2.71 + sc * 7) >= 0.5) continue
    const fa = a / sc - ia, fb = b / sc - ib
    const m1 = 0.08 + 0.25 * hash2(ia + 3.3, ib + 1.1), m2 = 0.08 + 0.25 * hash2(ia + 5.5, ib + 9.9)
    if (fa > m1 && fa < 1 - m2 && fb > m2 && fb < 1 - m1) v = 0.12 + 0.75 * hash2(ia + 7.7 + sc, ib + 2.2)
  }
  return v
}

export interface TapeWobble {
  /** Peak displacement (m). */
  amp: number
  /** Feature size (m). */
  wavelength: number
}

/** In-plane displacement (m) of the tape outline at (x, y) for a wobble spec and seed. */
export function wobbleAt(x: number, y: number, wobble: TapeWobble[], seed = 0): [number, number] {
  let dx = 0, dy = 0
  wobble.forEach((w, i) => {
    const o = seed * 7.31 + i * 19.7
    dx += w.amp * (2 * valueNoise(x / w.wavelength + o, y / w.wavelength + 3.1) - 1)
    dy += w.amp * (2 * valueNoise(x / w.wavelength + 91.7, y / w.wavelength + o + 47.9) - 1)
  })
  return [dx, dy]
}

export interface Frame {
  width: number
  height: number
  data: Uint8ClampedArray // RGBA
}

function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
function valueNoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1)
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function distToPolyline(pts: { x: number; y: number }[], x: number, y: number) {
  let best = Infinity
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1]
    const dx = q.x - p.x, dy = q.y - p.y
    const L2 = dx * dx + dy * dy || 1
    const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / L2))
    best = Math.min(best, Math.hypot(x - p.x - t * dx, y - p.y - t * dy))
  }
  return best
}

export function renderScene(scene: KeyScene, K: Intrinsics, pose: Pose, opts: RenderOptions = {}): Frame {
  const W = K.width, H = K.height
  const ss = opts.supersample ?? 2
  const exposure = opts.exposure ?? 1
  const g = rng(opts.seed ?? 1)
  const Rt = m3.transpose(pose.R)
  const C = cameraCenter(pose)
  const floorY = -scene.floorToCenter

  const shapes = scene.shapes.map((s) => ({ s, t: shapeTester(s) }))
  const wob = opts.tapeWobble?.length ? opts.tapeWobble : null
  const wobSeed = opts.seed ?? 1
  // Each value-noise term is bounded by its amplitude on each axis.
  // Outside this padded box no displaced sample can reach a tape shape.
  const pad = (wob?.reduce((sum,w) => sum + Math.abs(w.amp),0) ?? 0) + 1e-9
  let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity
  if (wob) for (const { t } of shapes) {
    wx0 = Math.min(wx0,t.bounds[0] - pad)
    wy0 = Math.min(wy0,t.bounds[1] - pad)
    wx1 = Math.max(wx1,t.bounds[2] + pad)
    wy1 = Math.max(wy1,t.bounds[3] + pad)
  }
  const tags = scene.tags.map((t) => ({
    t,
    bits: tagBits(t.id),
    Rinv: m3.transpose(tagRotation(t)),
    paper: t.size * 1.45,
  }))
  // Room fixture: the key wall's clear zone (key shapes and wall tags, plus a margin).
  let clear: [number, number, number, number] | null = null
  if (opts.room) {
    const m = 0.25
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const { t } of shapes) { x0 = Math.min(x0, t.bounds[0]); y0 = Math.min(y0, t.bounds[1]); x1 = Math.max(x1, t.bounds[2]); y1 = Math.max(y1, t.bounds[3]) }
    for (const tg of tags) if (tg.t.plane === 'wall') {
      x0 = Math.min(x0, tg.t.center[0] - tg.paper / 2); x1 = Math.max(x1, tg.t.center[0] + tg.paper / 2)
      y0 = Math.min(y0, tg.t.center[1] - tg.paper / 2); y1 = Math.max(y1, tg.t.center[1] + tg.paper / 2)
    }
    clear = Number.isFinite(x0) ? [x0 - m, y0 - m, x1 + m, y1 + m] : [-m, -m, m, m]
  }
  const tapes = (opts.groundTape ?? []).map((tp) => ({
    ...tp,
    pts2: tp.pts.map((p) => (tp.plane === 'wall' ? { x: p[0], y: p[1] } : { x: p[0], y: p[2] })),
  }))

  const shade = (X: Vec3, onWall: boolean): [number, number, number] => {
    // Tags (paper + code) win over everything on their plane.
    for (const tg of tags) {
      if ((tg.t.plane === 'wall') !== onWall) continue
      const local = m3.mulVec(tg.Rinv, v3.sub(X, tg.t.center))
      if (Math.abs(local[2]) > 0.01) continue
      const half = tg.t.size / 2
      if (Math.abs(local[0]) <= tg.paper / 2 && Math.abs(local[1]) <= tg.paper / 2) {
        if (Math.abs(local[0]) <= half && Math.abs(local[1]) <= half) {
          const u = (local[0] + half) / tg.t.size, v = (half - local[1]) / tg.t.size
          const white = tagCellWhite(tg.bits, u, v)
          const l = white ? 0.93 : 0.06
          return [l, l, l]
        }
        return [0.95, 0.95, 0.94]
      }
    }
    if (onWall) {
      let qx = X[0], qy = X[1]
      if (wob && qx >= wx0 && qx <= wx1 && qy >= wy0 && qy <= wy1) {
        const d = wobbleAt(X[0], X[1], wob, wobSeed)
        qx += d[0]; qy += d[1]
      }
      for (const { s, t } of shapes) {
        const [x0, y0, x1, y1] = t.bounds
        if (qx < x0 || qx > x1 || qy < y0 || qy > y1) continue
        if (t.test(qx, qy)) return [s.color[0] / 255, s.color[1] / 255, s.color[2] / 255]
      }
    }
    for (const tp of tapes) {
      if ((tp.plane === 'wall') !== onWall) continue
      const d = distToPolyline(tp.pts2, X[0], onWall ? X[1] : X[2])
      if (d <= tp.width / 2) return [0.85, 0.55, 0.2]
    }
    if (onWall && clear && (X[0] < clear[0] || X[0] > clear[2] || X[1] < clear[1] || X[1] > clear[3])) {
      const p = posters(X[0] + 300, X[1])
      return [p, p * 0.98, p * 0.95]
    }
    if (onWall) {
      const n = 0.82 + 0.05 * valueNoise(X[0] * 40, X[1] * 40) + 0.02 * valueNoise(X[0] * 300, X[1] * 300)
      return [n, n * 0.99, n * 0.96]
    }
    const n = 0.42 + 0.12 * valueNoise(X[0] * 8, X[2] * 8) + 0.06 * valueNoise(X[0] * 90, X[2] * 90)
    return [n, n * 0.98, n * 0.95]
  }

  const data = new Uint8ClampedArray(W * H * 4)
  const inv = 1 / (ss * ss)
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let r = 0, gg = 0, b = 0
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        // Pixel centres sit on integer coordinates (OpenCV convention), matching vision.sample().
        const u = px - 0.5 + (sx + 0.5) / ss, v = py - 0.5 + (sy + 0.5) / ss
        const d = m3.mulVec(Rt, unproject(K, [u, v]))
        const hit = hitSurface(C, d, floorY, opts.room)
        let c: [number, number, number]
        if (!hit) c = [0.2, 0.2, 0.22]
        else {
          const X = v3.add(C, v3.scale(d, hit.s))
          if (hit.kind === 'wall' || hit.kind === 'floor') c = shade(X, hit.kind === 'wall')
          else {
            const p = posters(hit.kind === 'side' ? X[2] + (X[0] > 0 ? 50 : 0) : X[0] + (hit.kind === 'front' ? 100 : 200), hit.kind === 'ceiling' ? X[2] : X[1])
            c = [p, p * 0.98, p * 0.95]
          }
        }
        r += c[0]; gg += c[1]; b += c[2]
      }
      const vx = (px / W - 0.5), vy = (py / H - 0.5)
      const vig = exposure * (1 - 0.25 * (vx * vx + vy * vy))
      const o = (py * W + px) * 4
      const n = opts.noise ?? 2
      data[o] = r * inv * vig * 255 + n * g.gauss()
      data[o + 1] = gg * inv * vig * 255 + n * g.gauss()
      data[o + 2] = b * inv * vig * 255 + n * g.gauss()
      data[o + 3] = 255
    }
  }
  return { width: W, height: H, data }
}

/** New sensor noise on a clean frame (cheap, for multi-frame tests). */
export function withNoise(clean: Frame, sigma: number, seed: number): Frame {
  const g = rng(seed)
  const data = new Uint8ClampedArray(clean.data.length)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clean.data[i] + sigma * g.gauss()
    data[i + 1] = clean.data[i + 1] + sigma * g.gauss()
    data[i + 2] = clean.data[i + 2] + sigma * g.gauss()
    data[i + 3] = 255
  }
  return { width: clean.width, height: clean.height, data }
}
