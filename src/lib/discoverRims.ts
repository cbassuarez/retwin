import { faceRim } from './faceRim'
import { v3, type Vec3 } from './linalg'
import { rank } from './rank'
import { describeSurface } from './surface'
import model from './surface-model.json'
import {
  diskBoundary, distToCircle, fitCircle3D, massSideOf, proposeCircles, proposePlanes,
  type CircleFit, type MeshSamples,
} from './twinfit'

export interface RimEvidence {
  rim: CircleFit
  /** Only an independently supported, physical face may calibrate a model. */
  face?: CircleFit
}

const topologyLimit = 40_000

// CAD fans can be flush with larger panels. A plane's total area is then a
// poor size estimate, and even perfect triangle centroids miss the perimeter.
// Split along creases and disconnected edges before fitting the outer vertices.
function connectedFaces(pos: Float32Array) {
  const vertices: Vec3[] = []
  const byPoint = new Map<string, number>()
  const faces: { normal: Vec3; edges: number[]; centre: Vec3; area: number }[] = []
  const neighbours = new Map<number, number[]>()
  const at = (i: number): Vec3 => [pos[i], pos[i + 1], pos[i + 2]]
  function vertex(p: Vec3) {
    const key = p.map(v => Math.round(v * 1e5)).join(',')
    const found = byPoint.get(key)
    if (found != null) return found
    byPoint.set(key, vertices.length)
    return vertices.push(p) - 1
  }
  // Bound topology memory on phones. Dense captures use the sampled path.
  const stride = 3 * topologyLimit
  for (let i = 0; i < pos.length; i += 9) {
    const a = at(i), b = at(i + 3), c = at(i + 6)
    const n = v3.cross(v3.sub(b, a), v3.sub(c, a))
    const length = v3.norm(n)
    if (length < 1e-10 || Math.abs(n[1]) >= length * .1) continue
    if (faces.length === topologyLimit) return []
    const ids = [vertex(a), vertex(b), vertex(c)]
    const edges = ids.map((u, j) => {
      const v = ids[(j + 1) % 3]
      const edge = Math.min(u, v) * stride + Math.max(u, v)
      const adjacent = neighbours.get(edge)
      if (adjacent) adjacent.push(faces.length)
      else neighbours.set(edge, [faces.length])
      return edge
    })
    faces.push({
      edges, normal: v3.scale(n, 1 / length), area: length / 2,
      centre: v3.scale(v3.add(a, v3.add(b, c)), 1 / 3),
    })
  }

  const seen = new Uint8Array(faces.length)
  const candidates: { rim: CircleFit; features: number[] }[] = []
  for (const [start, first] of faces.entries()) {
    if (seen[start]) continue
    const stack = [start], component: number[] = []
    const uses = new Map<number, number>()
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      component.push(i)
      for (const edge of faces[i].edges) {
        uses.set(edge, (uses.get(edge) ?? 0) + 1)
        const adjacent = neighbours.get(edge)!
        if (adjacent.length > 2) continue // A non-manifold seam cannot identify the same face.
        for (const j of adjacent) {
          if (seen[j] || Math.abs(v3.dot(first.normal, faces[j].normal)) < .99999) continue
          seen[j] = 1
          stack.push(j)
        }
      }
    }
    const boundary = new Set<number>()
    for (const [edge, count] of uses) if (count === 1) {
      boundary.add(Math.floor(edge / stride))
      boundary.add(edge % stride)
    }
    if (boundary.size < 24) continue
    const points = Array.from(boundary, i => vertices[i])
    // Score an unused third independently, then refit all supporting points.
    let rim: CircleFit
    try {
      const fit = fitCircle3D(points.filter((_, i) => i % 3 !== 0))
      if (!(fit.radius > 0 && fit.coverageDeg >= 300 && fit.rms <= .001 * fit.radius)) continue
      if (points.some((p, i) => i % 3 === 0 && distToCircle(p, fit) > .002 * fit.radius)) continue
      rim = fitCircle3D(points)
    } catch { continue } // Collinear vertices cannot define a circle.
    const area = component.reduce((sum, i) => sum + faces[i].area, 0)
    if (Math.abs(area / (Math.PI * rim.radius ** 2) - 1) > .03 || rim.rms > .001) continue
    // Rebuild this component's own centroids. Mesh sample indices can differ
    // from triangle indices after decimation or degenerate face removal.
    const P = new Float32Array(3 * component.length)
    const A = Float32Array.from(component, (j, i) => {
      P.set(faces[j].centre, 3 * i)
      return faces[j].area
    })
    const patch = { normal: rim.normal, area, idx: Uint32Array.from(A.keys()) }
    candidates.push({ rim, features: describeSurface({ P, A }, patch, rim.radius) })
  }
  return rank(model, candidates).map(c => ({ rim: c.rim, face: c.rim }))
}

// Dense scans rarely have manifold boundaries. Use area only to start a
// geometric perimeter search. A texture edge by itself cannot create a key.
function sampledFaces(pos: Float32Array, mesh: MeshSamples): RimEvidence[] {
  const options = proposePlanes(mesh, { max: 6 })
    .filter(p => p.orientation === 'vertical' && p.area > 0)
    .map(plane => {
      const radius = Math.sqrt(plane.area / Math.PI)
      return { plane, radius, features: describeSurface(mesh, plane, radius) }
    })
  const candidates: RimEvidence[] = []
  for (const { plane, radius } of rank(model, options).slice(0, 3)) {
    const disk = diskBoundary(mesh, plane, radius)
    if (!disk || disk.support < .6 || disk.fit.coverageDeg < 200 || disk.fit.rms > .008) continue
    const face = faceRim(pos, plane, 2 * disk.fit.radius)?.fit
    // The texture search also returns its geometric support disk first.
    const textured = plane.idx.some(i => mesh.L[i] !== mesh.L[plane.idx[0]])
    const edges = !textured ? [] : proposeCircles(mesh, plane, disk.fit.radius, .1).slice(1)
      .filter(c => c.boundary && c.support >= .7 && c.fit.coverageDeg >= 270 && c.fit.rms <= .008 &&
        Math.abs(c.fit.radius / disk.fit.radius - 1) <= .05)
      .sort((a, b) => b.support - a.support)
    const rim = edges[0]?.fit ?? disk.fit
    candidates.push({ rim, face: face && v3.norm(v3.sub(rim.center, face.center)) < .035 ? face : undefined })
  }
  return candidates
}

/** A disk can have two equally good edges on opposite sides of its thickness.
 * Choose the one toward the occupied room. If the side is unresolved, neither
 * edge is a proposed datum. Distinct disks remain alternatives for review. */
export function discoverRims(pos: Float32Array, mesh: MeshSamples): RimEvidence[] {
  // Avoid allocating the whole adjacency map only to discard it on dense scans.
  let vertical = 0
  for (let i = 1; i < mesh.N.length; i += 3) {
    if (Math.abs(mesh.N[i]) < .1 && ++vertical > topologyLimit) break
  }
  const exact = vertical > topologyLimit ? [] : connectedFaces(pos)
  const candidates = exact.length ? exact : sampledFaces(pos, mesh)
  return candidates.filter(({ rim: a }) => {
    if (Math.abs(a.normal[1]) >= .1) return false
    const peers = candidates.filter(({ rim: b }) => {
      const delta = v3.sub(b.center, a.center)
      return a !== b && Math.abs(a.radius - b.radius) <= .001 && Math.abs(v3.dot(a.normal, b.normal)) > .9999 &&
        v3.norm(v3.cross(a.normal, delta)) <= .001 && v3.norm(delta) < .5 * a.radius
    })
    if (!peers.length) return true
    if (peers.length > 1) return false
    const other = peers[0].rim
    const mid = v3.lerp(a.center, other.center, .5)
    const { side, balance } = massSideOf(mesh, mid, a.normal)
    return balance >= .3 && side * v3.dot(a.normal, v3.sub(a.center, other.center)) >= .001 &&
      massSideOf(mesh, a.center, a.normal).side === side
  })
}
