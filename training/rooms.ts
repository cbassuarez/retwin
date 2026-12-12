import { rng, type Vec3 } from '../src/lib/linalg'

// Each seed is a new physical room. Its intended reference is the complete,
// unobstructed exterior wall. Other surfaces include clipped returns, dividers,
// cabinets, partial-height edges, and (in the stress set) tall freestanding panels.
export function room(seed: number, stress = false) {
  const { range, next } = rng(seed)
  const width = range(1.7, 6.2),
    depth = range(2, 6),
    height = range(2.2, 3.8)
  const ox = range(-10, 10),
    oz = range(-10, 10),
    y = range(-3, 3),
    yaw = range(-Math.PI, Math.PI)
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const point = (x: number, h: number, z: number): Vec3 => [ox + x * c - z * s, y + h, oz + x * s + z * c]
  const triangles: number[][] = []
  function quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
    triangles.push([...a, ...b, ...c], [...a, ...c, ...d])
  }
  const noise = stress ? 0.003 : 0.0015
  function panel(x: number, z: number, x2: number, z2: number, h: number) {
    let a = point(x, 0, z),
      b = point(x, h, z)
    const parts = Math.ceil(Math.hypot(x2 - x, z2 - z) / range(0.35, 1.3))
    for (let i = 1; i <= parts; i++) {
      const t = i / parts,
        dx = i === parts ? 0 : range(-noise, noise),
        dz = i === parts ? 0 : range(-noise, noise)
      const p = point(x + (x2 - x) * t + dx, 0, z + (z2 - z) * t + dz),
        q = point(x + (x2 - x) * t + dx, h, z + (z2 - z) * t + dz)
      quad(a, p, q, b)
      a = p
      b = q
    }
  }
  const start = point(0, 0, 0),
    end = point(width, 0, 0)
  quad(start, end, point(width, 0, depth), point(0, 0, depth))
  panel(0, 0, width, 0, height)
  for (const x of [0, width]) {
    const gap = next() < 0.12 ? range(0.1, 0.7) : 0
    panel(x, gap, x, range(0.6, depth), range(1.4, height))
  }
  const count = Math.floor(range(1, 6))
  for (let k = 0; k < count; k++) {
    const x = range(0.15, width - 0.2),
      z = range(0.2, depth - 0.25)
    const h = next() < (stress ? 0.7 : 0.32) ? range(1.8, height) : range(0.2, 1.3)
    if (next() < 0.5) panel(x, 0.12, x, depth - 0.12, h)
    else panel(0.1, z, width - 0.1, z, h)
  }
  // Avoid leaking generation order to the extractor.
  for (let i = triangles.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[triangles[i], triangles[j]] = [triangles[j], triangles[i]]
  }
  return { pos: Float32Array.from(triangles.flat()), start, end }
}
