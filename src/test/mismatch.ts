// Camera effects the solver does not model, for testing that predicted error stays honest.
// The solver assumes an ideal global-shutter pinhole camera with a centred optical axis. Real
// phone frames break each of those a little; these renderers break them on purpose.
import type { Intrinsics, Pose } from '../lib/camera'
import { m3, type Mat3 } from '../lib/linalg'
import { renderScene, type Frame, type RenderOptions } from '../lib/render'
import type { KeyScene } from '../lib/scene'

/** Rotate a pose's camera about its own axes by small angles (rad), keeping the camera centre. */
export function turnPose(p: Pose, yaw: number, pitch: number): Pose {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const Ry: Mat3 = [cy, 0, sy, 0, 1, 0, -sy, 0, cy]
  const Rx: Mat3 = [1, 0, 0, 0, cp, -sp, 0, sp, cp]
  const dR = m3.mul(Rx, Ry)
  // X_cam' = dR (R X + t): rotating the camera frame keeps the centre fixed.
  return { R: m3.mul(dR, p.R), t: m3.mulVec(dR, p.t) }
}

/**
 * Rolling shutter: row v is exposed at time (v / H - 0.5) * readout. The camera turns at
 * `rate` rad/s (yaw, pitch). Rendered in horizontal bands, each with its own pose.
 */
export function renderRollingShutter(scene: KeyScene, K: Intrinsics, mid: Pose, rate: [number, number], readout: number, opts: RenderOptions, bands = 18): Frame {
  const W = K.width, H = K.height
  const out = new Uint8ClampedArray(W * H * 4)
  const bandH = Math.ceil(H / bands)
  for (let y0 = 0; y0 < H; y0 += bandH) {
    const h = Math.min(bandH, H - y0)
    const t = ((y0 + h / 2) / H - 0.5) * readout
    const pose = turnPose(mid, rate[0] * t, rate[1] * t)
    const Kb: Intrinsics = { ...K, height: h, cy: K.cy - y0 }
    const f = renderScene(scene, Kb, pose, { ...opts, noise: 0 })
    // renderScene vignettes each band as if it were a whole frame; restore the full-frame falloff.
    for (let r = 0; r < h; r++) {
      const vb = r / h - 0.5, vf = (y0 + r) / H - 0.5
      for (let x = 0; x < W; x++) {
        const vx = x / W - 0.5
        const k = (1 - 0.25 * (vx * vx + vf * vf)) / (1 - 0.25 * (vx * vx + vb * vb))
        const o = (r * W + x) * 4
        f.data[o] *= k; f.data[o + 1] *= k; f.data[o + 2] *= k
      }
    }
    out.set(f.data, y0 * W * 4)
  }
  return { width: W, height: H, data: out }
}

/** Motion blur: the average of renders spread over the exposure, turning at `rate` rad/s. */
export function renderMotionBlur(scene: KeyScene, K: Intrinsics, mid: Pose, rate: [number, number], exposure: number, opts: RenderOptions, taps = 5): Frame {
  const acc = new Float32Array(K.width * K.height * 4)
  for (let i = 0; i < taps; i++) {
    const t = (i / (taps - 1) - 0.5) * exposure
    const f = renderScene(scene, K, turnPose(mid, rate[0] * t, rate[1] * t), { ...opts, noise: 0 })
    for (let j = 0; j < acc.length; j++) acc[j] += f.data[j]
  }
  const data = new Uint8ClampedArray(acc.length)
  for (let j = 0; j < acc.length; j++) data[j] = acc[j] / taps
  return { width: K.width, height: K.height, data }
}

/** 4:2:0 chroma subsampling, as in the camera's video stream: colour at half resolution. */
export function chroma420(f: Frame): Frame {
  const { width: W, height: H } = f
  const d = new Uint8ClampedArray(f.data)
  for (let y = 0; y + 1 < H; y += 2) for (let x = 0; x + 1 < W; x += 2) {
    let cb = 0, cr = 0
    const ids = [(y * W + x) * 4, (y * W + x + 1) * 4, ((y + 1) * W + x) * 4, ((y + 1) * W + x + 1) * 4]
    const Y: number[] = []
    for (const o of ids) {
      const r = f.data[o], g = f.data[o + 1], b = f.data[o + 2]
      const yy = 0.299 * r + 0.587 * g + 0.114 * b
      Y.push(yy)
      cb += (b - yy) * 0.564
      cr += (r - yy) * 0.713
    }
    cb /= 4; cr /= 4
    ids.forEach((o, k) => {
      const yy = Y[k]
      const r = yy + 1.403 * cr, b = yy + 1.773 * cb
      const g = (yy - 0.299 * r - 0.114 * b) / 0.587
      d[o] = r; d[o + 1] = g; d[o + 2] = b
    })
  }
  return { width: W, height: H, data: d }
}

/** Angular speed (rad/s) that moves the image centre by `px` pixels per second. */
export function pxPerSecond(K: Intrinsics, px: number) {
  return Math.atan(px / K.fx)
}

