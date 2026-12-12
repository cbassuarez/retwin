// The solved OpenCV camera (x right, y down, z forward; X_cam = R X + t) as three.js matrices
// (x right, y up, looking down -z), so a 3D overlay lands on the same pixels the solver predicts.
import * as THREE from 'three'
import type { Intrinsics, Pose } from './camera'

/** Linear part of the projection. Lens distortion runs in camera space per vertex. */
export function glProjection(K: Intrinsics, near = 0.05, far = 60): THREE.Matrix4 {
  // WebGL viewport coordinates run from pixel edge 0 to W. OpenCV
  // measures from the centre of the first pixel, half a sample inside.
  const cx = K.cx + 0.5, cy = K.cy + 0.5
  return new THREE.Matrix4().set(
    (2 * K.fx) / K.width, 0, 1 - (2 * cx) / K.width, 0,
    0, (2 * K.fy) / K.height, (2 * cy) / K.height - 1, 0,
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

/**
 * Apply the same two radial terms as projectCam() about the optical axis,
 * before the off-centre projection. Leave eye-space lighting and depth
 * intact. Both depth and colour materials share one live uniform.
 */
export function attachRadialProjection(material: THREE.Material, coefficients: THREE.Uniform<THREE.Vector2>) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.retwinRadial = coefficients
    shader.vertexShader = 'uniform vec2 retwinRadial;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      if (gl_Position.w > 1e-6) {
        vec2 ray = mvPosition.xy / gl_Position.w;
        float r2 = dot(ray, ray);
        float offset = r2 * (retwinRadial.x + retwinRadial.y * r2);
        gl_Position.xy += vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * mvPosition.xy * offset;
      }`,
    )
  }
}

/** Pixel (OpenCV convention) where three.js draws X, or null behind the camera. */
export function glPixel(K: Intrinsics, pose: Pose, X: [number, number, number]): [number, number] | null {
  const eye = new THREE.Vector4(X[0], X[1], X[2], 1).applyMatrix4(glView(pose))
  if (-eye.z <= 1e-6) return null
  const P = glProjection(K)
  const v = eye.clone().applyMatrix4(P)
  const r2 = (eye.x * eye.x + eye.y * eye.y) / (v.w * v.w)
  const offset = r2 * (K.k1 + K.k2 * r2)
  v.x += P.elements[0] * eye.x * offset
  v.y += P.elements[5] * eye.y * offset
  return [((v.x / v.w + 1) / 2) * K.width - 0.5, ((1 - v.y / v.w) / 2) * K.height - 0.5]
}
