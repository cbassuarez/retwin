/// <reference lib="webworker" />
// Feature proposals on a scan: planes by RANSAC, prior-sized circles by Hough on the texture,
// ranked by the profile's weighted model.
import { faceRim } from '../lib/faceRim'
import { rimSearch } from '../lib/search'
import type { Vec3 } from '../lib/linalg'
import type { FeaturePrior } from '../lib/profiles'
import { proposeCircles, proposePlanes, scoreCircle, type MeshSamples, type ScoredFeature } from '../lib/twinfit'

export type TwinWorkerIn = { type: 'propose'; id: number; samples: MeshSamples; vertices: Float32Array; priors: FeaturePrior[] }
export type TwinWorkerOut =
  | { type: 'proposals'; id: number; features: (ScoredFeature & { edgePoints: Vec3[] })[]; planes: { normal: Vec3; centroid: Vec3; area: number; orientation: string }[]; ms: number }
  | { type: 'progress'; id: number; message: string }
  | { type: 'error'; id: number; message: string }

const post = (m: TwinWorkerOut) => (self as unknown as Worker).postMessage(m)

self.onmessage = (ev: MessageEvent<TwinWorkerIn>) => {
  const m = ev.data
  const t0 = performance.now()
  try {
    post({ type: 'progress', id: m.id, message: 'Task: find planes' })
    const planes = proposePlanes(m.samples, { tol: 0.02, max: 6 })
    const ext = extent(m.samples.P)
    const features: (ScoredFeature & { edgePoints: Vec3[] })[] = []
    for (const prior of m.priors) {
      if (prior.kind !== 'circle' || !prior.expected) continue
      post({ type: 'progress', id: m.id, message: `Task: find ${prior.label}` })
      const ordered=prior.orientation==='vertical'?rimSearch(m.samples,planes,prior.expected):
        planes.filter(p=>prior.orientation==='any'||p.orientation===prior.orientation)
      for (const pl of ordered.slice(0,3)) {
        const candidates = proposeCircles(m.samples, pl, prior.expected / 2, (prior.sizeTol ?? 0.05) * 2.5)
        const face = faceRim(m.vertices, pl, prior.expected)
        if (face) candidates.unshift(face)
        for (const c of candidates) {
          features.push({ ...scoreCircle(prior, c, ext), edgePoints: c.edgePoints.filter((_, i) => i % 2 === 0) })
        }
      }
    }
    features.sort((a, b) => b.score - a.score)
    // One entry per physical feature: drop near-duplicates of a better candidate (same rim found
    // from a neighbouring Hough peak or plane).
    const unique: typeof features = []
    for (const f of features) {
      const c = f.circle
      const dup = c && unique.some((u) => u.circle && Math.hypot(u.circle.center[0] - c.center[0], u.circle.center[1] - c.center[1], u.circle.center[2] - c.center[2]) < 0.05 && Math.abs(u.circle.radius - c.radius) < 0.03)
      if (!dup) unique.push(f)
    }
    post({
      type: 'proposals',
      id: m.id,
      features: unique.slice(0, 4),
      planes: planes.map((p) => ({ normal: p.normal, centroid: p.centroid, area: p.area, orientation: p.orientation })),
      ms: performance.now() - t0,
    })
  } catch (e) {
    post({ type: 'error', id: m.id, message: String(e) })
  }
}

function extent(P: Float32Array) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]) }
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
}
