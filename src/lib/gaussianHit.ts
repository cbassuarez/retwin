import { Quaternion, Vector3, type BufferGeometry, type Matrix4 } from 'three'

// Match cameraPoints' projected Gaussian under a touch. The clip matrix
// includes the object's full placement. Coordinates use NDC with +Y up.
export function gaussianHit(geometry: BufferGeometry, clip: Matrix4, width: number, height: number,
  x: number, y: number): boolean {
  if (!(width > 0 && height > 0 && Math.abs(x) <= 1 && Math.abs(y) <= 1)) return false
  const { position, splatRotation, splatScale, splatOpacity, color } = geometry.attributes
  if (!position || !splatRotation || !splatScale || !splatOpacity) return false
  const { index, drawRange } = geometry
  const end = Math.min(index?.count ?? position.count, drawRange.start + drawRange.count)
  const m = clip.elements
  const u = new Vector3(), v = new Vector3(), scales = new Vector3(), inverse = new Quaternion()
  for (let i = Math.max(0, drawRange.start); i < end; i++) {
    const id = index ? index.getX(i) : i
    const a = position.getX(id), b = position.getY(id), c = position.getZ(id)
    const w = m[3]*a + m[7]*b + m[11]*c + m[15]
    if (!(w > 0)) continue
    // WebGL clips point centers. Even the largest sprite extends only 48 px.
    const px = (m[0]*a + m[4]*b + m[8]*c + m[12]) / w
    const dx = (x - px) * width * .5
    if (Math.abs(px) > 1 || Math.abs(dx) > 48) continue
    const py = (m[1]*a + m[5]*b + m[9]*c + m[13]) / w
    const dy = (y - py) * height * .5
    if (Math.abs(py) > 1 || Math.abs(dy) > 48) continue
    if (Math.abs(m[2]*a + m[6]*b + m[10]*c + m[14]) > w) continue
    const alpha = splatOpacity.getX(id) * (color?.itemSize === 4 ? color.getW(id) : 1)
    if (!(alpha > .001)) continue

    // The shader projects three rotated axes. Equivalently, rotate the
    // two projection Jacobian rows back into the Gaussian's local frame.
    inverse.fromBufferAttribute(splatRotation, id).conjugate()
    scales.fromBufferAttribute(splatScale, id)
    u.set(m[0]-px*m[3], m[4]-px*m[7], m[8]-px*m[11])
      .applyQuaternion(inverse).multiply(scales).multiplyScalar(width / (2*w))
    v.set(m[1]-py*m[3], m[5]-py*m[7], m[9]-py*m[11])
      .applyQuaternion(inverse).multiply(scales).multiplyScalar(height / (2*w))
    const xx = u.lengthSq() + .3, yy = v.lengthSq() + .3, xy = u.dot(v)
    const half = .5 * Math.ceil(6 * Math.sqrt(Math.max(xx, yy)))
    if (Math.abs(dx) > half || Math.abs(dy) > half) continue
    const r = (yy*dx*dx - 2*xy*dx*dy + xx*dy*dy) / Math.max(.00001, xx*yy - xy*xy)
    if (r <= 9 && alpha * Math.exp(-.5*r) > .001) return true
  }
  return false
}
