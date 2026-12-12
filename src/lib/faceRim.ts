import { v3, type Vec3 } from './linalg'
import { planeBasis, ransacCircle, type CircleCandidate, type PlaneCandidate } from './twinfit'

/**
 * Measure the perimeter of an isolated circular face. A triangle centroid can
 * sit arbitrarily far inside a CAD fan. Work from vertices of coplanar faces
 * instead, without assuming sample indices survived decimation or degenerate
 * triangles. The nominal diameter bounds the search, never the fitted radius.
 */
export function faceRim(pos: Float32Array, plane: PlaneCandidate, diameter: number): CircleCandidate | null {
  const area = Math.PI * (diameter / 2) ** 2
  if (plane.area < 0.7 * area || plane.area > 1.45 * area) return null
  const { normal: n, centroid } = plane
  const { u, v } = planeBasis(n)
  const d = v3.dot(centroid, n)
  const offset = (i: number) => pos[i]*n[0] + pos[i+1]*n[1] + pos[i+2]*n[2] - d
  const at = (i: number): Vec3 => [pos[i],pos[i+1],pos[i+2]]
  const faces: number[] = []
  let centre: Vec3 = [0,0,0], mass = 0
  for (let i = 0; i < pos.length; i += 9) {
    if (Math.abs(offset(i)) > .015 || Math.abs(offset(i+3)) > .015 || Math.abs(offset(i+6)) > .015) continue
    const a = at(i), b = at(i+3), c = at(i+6)
    const cross = v3.cross(v3.sub(b,a), v3.sub(c,a))
    const weight = Math.abs(v3.dot(cross,n))
    if (!weight || weight < .9 * v3.norm(cross)) continue
    faces.push(i)
    mass += weight
    centre = v3.add(centre, v3.scale(v3.add(a,v3.add(b,c)), weight / 3))
  }
  if (mass < area) return null // mass is twice the projected area
  centre = v3.scale(centre,1/mass)
  const bins = 144
  let result: CircleCandidate | null = null
  for (let pass = 0; pass < 2; pass++) {
    const radii = new Float64Array(bins)
    const edge = new Map<number, Vec3>()
    for (const i of faces) for (let k = i; k < i + 9; k += 3) {
      const point = at(k)
      const delta = v3.sub(point,centre)
      const x = v3.dot(delta,u), y = v3.dot(delta,v)
      const r2 = x*x+y*y
      const j = Math.floor((Math.atan2(y,x) + Math.PI) * bins / (2*Math.PI)) % bins
      if (r2 > radii[j]) {
        radii[j] = r2
        edge.set(j, point)
      }
    }
    if (edge.size < bins*.7) return null
    const pts = [...edge.values()]
    let fit
    try { fit = ransacCircle(pts, .015, 160, 71 + pass) } catch { return null }
    if (!(Math.abs(2 * fit.radius / diameter - 1) <= .05) || fit.inlierIdx.length < (pass ? .68 : .6)*bins) return null
    if (Math.abs(v3.dot(fit.normal,n)) < .999 || fit.coverageDeg < 270 || fit.rms > .01) return null
    centre = fit.center
    result = { fit, plane, boundary: true, support: fit.inlierIdx.length / bins, edgePoints: fit.inlierIdx.map(i=>pts[i]) }
  }
  return result
}
