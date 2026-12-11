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
  const tags = scene.tags.map((t) => ({
    t,
    bits: tagBits(t.id),
    Rinv: m3.transpose(tagRotation(t)),
    paper: t.size * 1.45,
  }))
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
      if (wob) {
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
        // wall z = 0 (room side), floor y = floorY
        let best = Infinity, onWall = true
        if (d[2] < -1e-9) {
          const s = -C[2] / d[2]
          const y = C[1] + d[1] * s
          if (s > 0 && y >= floorY) { best = s; onWall = true }
        }
        if (d[1] < -1e-9) {
          const s = (floorY - C[1]) / d[1]
          const z = C[2] + d[2] * s
          if (s > 0 && s < best && z >= 0) { best = s; onWall = false }
        }
        let c: [number, number, number]
        if (!isFinite(best)) c = [0.2, 0.2, 0.22]
        else c = shade(v3.add(C, v3.scale(d, best)), onWall)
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
