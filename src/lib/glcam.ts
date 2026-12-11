// The solved OpenCV camera (x right, y down, z forward; X_cam = R X + t) as three.js matrices
// (x right, y up, looking down -z), so a 3D overlay lands on the same pixels the solver predicts.
import * as THREE from 'three'
import type { Intrinsics, Pose } from './camera'

/** Projection for a pinhole K (no distortion: the app's K has k1 = k2 = 0, see camera.ts). */
export function glProjection(K: Intrinsics, near = 0.05, far = 60): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    (2 * K.fx) / K.width, 0, 1 - (2 * K.cx) / K.width, 0,
    0, (2 * K.fy) / K.height, (2 * K.cy) / K.height - 1, 0,
    0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
    0, 0, -1, 0,
  )
}

/** World (key) -> GL eye: the OpenCV pose with y and z flipped. */
export function glView(pose: Pose): THREE.Matrix4 {
  const R = pose.R, t = pose.t
  return new THREE.Matrix4().set(
    R[0], R[1], R[2], t[0],
    -R[3], -R[4], -R[5], -t[1],
    -R[6], -R[7], -R[8], -t[2],
    0, 0, 0, 1,
  )
}

/** Pixel (OpenCV convention) where three.js draws X, or null behind the camera. */
export function glPixel(K: Intrinsics, pose: Pose, X: [number, number, number]): [number, number] | null {
  const v = new THREE.Vector4(X[0], X[1], X[2], 1).applyMatrix4(glView(pose)).applyMatrix4(glProjection(K))
  if (v.w <= 0) return null
  return [((v.x / v.w + 1) / 2) * K.width, ((1 - v.y / v.w) / 2) * K.height]
}
