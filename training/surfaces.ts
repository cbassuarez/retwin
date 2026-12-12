import { rng } from '../src/lib/linalg'
import { describeSurface } from '../src/lib/surface'

// Generate an independently sampled circular panel, a wall, a near-square
// panel of similar area, a cropped panel and a long strip in each scene.
// Surface feature extraction sees only centroids, normals and area.
export function surfaces(seed: number, stress: boolean) {
  const { range, next } = rng(seed)
  const radius = range(0.45, 1.7)
  const samples = ['disk', 'wall', 'square', 'cropped', 'strip'].map((kind) => {
    const pitch = radius * range(0.025, 0.07)
    const half = radius * range(0.78, 1.05)
    const a =
      kind === 'disk' ? radius * range(0.94, 1.06) : kind === 'wall' ? radius * range(1, 1.7) : kind === 'strip' ? radius * 1.65 : half
    const b = kind === 'disk' || kind === 'square' ? a : kind === 'strip' ? radius * range(0.3, 0.65) : radius * range(0.9, 1.3)
    const yaw = range(-Math.PI, Math.PI),
      c = Math.cos(yaw),
      s = Math.sin(yaw)
    const x0 = range(-5, 5),
      y0 = range(-5, 5),
      z0 = range(-5, 5)
    const P: number[] = [],
      A: number[] = []
    const loss = stress ? range(0.15, 0.35) : range(0, 0.12)
    const clip = stress ? range(0.42, 1) : range(0.82, 1.1)
    for (let x = -a + pitch / 2; x < a; x += pitch)
      for (let y = -b + pitch / 2; y < b; y += pitch) {
        if (kind === 'disk' && (Math.hypot(x, y) > a || y > clip * a)) continue
        if (kind === 'cropped' && ((y < 0 && x < 0) || y > x + b * 0.75)) continue
        if (next() < loss) continue
        const u = x + range(-pitch / 3, pitch / 3),
          h = range(-0.006, 0.006)
        P.push(x0 + c * u - s * h, y0 + y + range(-pitch / 3, pitch / 3), z0 + s * u + c * h)
        A.push(pitch * pitch * range(0.75, 1.25))
      }
    const area = A.reduce((x, y) => x + y, 0)
    const features = describeSurface(
      { P: Float32Array.from(P), A: Float32Array.from(A) },
      { idx: Uint32Array.from(A.keys()), normal: [-s, 0, c], area },
      radius,
    )
    return { target: kind === 'disk', area, features }
  })
  return samples.sort((a, b) => b.area - a.area)
}
