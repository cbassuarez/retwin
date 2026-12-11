import type { Pose } from '../lib/camera'
import { m3, v3, type Vec3 } from '../lib/linalg'

/** OpenCV-style camera at `eye` looking at `target`, y down in the image. */
export function lookAt(eye: Vec3, target: Vec3, upHint: Vec3 = [0, 1, 0]): Pose {
  const z = v3.normalize(v3.sub(target, eye))
  const x = v3.normalize(v3.cross(z, upHint.map((c) => -c) as Vec3))
  const y = v3.cross(z, x)
  const R = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]]
  return { R, t: v3.scale(m3.mulVec(R, eye), -1) }
}
