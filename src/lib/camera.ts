import { m3, v3, type Mat3, type Vec2, type Vec3 } from './linalg'

/** Pinhole intrinsics with optional two-term radial distortion. Pixels, y down. */
export interface Intrinsics {
  fx: number
  fy: number
  cx: number
  cy: number
  k1: number
  k2: number
  width: number
  height: number
}

/** Camera pose: X_cam = R * X_key + t. Camera looks along +z, x right, y down (OpenCV). */
export interface Pose {
  R: Mat3
  t: Vec3
}

/**
 * Pinhole intrinsics from the field of view across the image's LONG side (horizontal in
 * landscape). Using the long side keeps one stored number valid when the phone is held in
 * portrait, where the horizontal side is the narrow one.
 */
export function intrinsicsFromHfov(width: number, height: number, hfovDeg: number): Intrinsics {
  const f = Math.max(width, height) / 2 / Math.tan((hfovDeg * Math.PI) / 360)
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, k1: 0, k2: 0, width, height }
}

/** Field of view across the long side, the inverse of intrinsicsFromHfov. */
export function hfovDeg(K: Intrinsics) {
  return (2 * Math.atan(Math.max(K.width, K.height) / 2 / K.fx) * 180) / Math.PI
}

/** Rescale intrinsics to a different image size with the same field of view. */
export function scaleIntrinsics(K: Intrinsics, width: number, height: number): Intrinsics {
  const sx = width / K.width, sy = height / K.height
  return { ...K, fx: K.fx * sx, fy: K.fy * sy, cx: K.cx * sx, cy: K.cy * sy, width, height }
}

export function toCamera(pose: Pose, X: Vec3): Vec3 {
  return v3.add(m3.mulVec(pose.R, X), pose.t)
}

export function projectCam(K: Intrinsics, Xc: Vec3): Vec2 | null {
  if (Xc[2] <= 1e-6) return null
  const x = Xc[0] / Xc[2], y = Xc[1] / Xc[2]
  const r2 = x * x + y * y
  const d = 1 + K.k1 * r2 + K.k2 * r2 * r2
  return [K.fx * x * d + K.cx, K.fy * y * d + K.cy]
}

export function project(K: Intrinsics, pose: Pose, X: Vec3): Vec2 | null {
  return projectCam(K, toCamera(pose, X))
}

/** Pixel -> normalized, undistorted camera ray (z = 1). */
export function unproject(K: Intrinsics, u: Vec2): Vec3 {
  let x = (u[0] - K.cx) / K.fx, y = (u[1] - K.cy) / K.fy
  if (K.k1 || K.k2) {
    const xd = x, yd = y
    for (let i = 0; i < 8; i++) {
      const r2 = x * x + y * y
      const d = 1 + K.k1 * r2 + K.k2 * r2 * r2
      x = xd / d
      y = yd / d
    }
  }
  return [x, y, 1]
}

/** Camera centre in key coordinates. */
export function cameraCenter(pose: Pose): Vec3 {
  const Rt = m3.transpose(pose.R)
  return v3.scale(m3.mulVec(Rt, pose.t), -1)
}

/** Intersect the ray through pixel u with the plane {X : n.X = d} (key coordinates). */
export function pixelToPlane(K: Intrinsics, pose: Pose, u: Vec2, n: Vec3, d: number): Vec3 | null {
  const Rt = m3.transpose(pose.R)
  const dirKey = m3.mulVec(Rt, unproject(K, u))
  const C = cameraCenter(pose)
  const den = v3.dot(n, dirKey)
  if (Math.abs(den) < 1e-12) return null
  const s = (d - v3.dot(n, C)) / den
  if (s <= 0) return null
  return v3.add(C, v3.scale(dirKey, s))
}

/** Gravity "down" direction expressed in camera coordinates for a given pose and key-frame down. */
export function gravityInCamera(pose: Pose, downKey: Vec3 = [0, -1, 0]): Vec3 {
  return v3.normalize(m3.mulVec(pose.R, downKey))
}
