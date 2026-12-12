import type { Vec3 } from '../lib/linalg'

export function drawing(lines: Vec3[][], picking = false) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (const line of lines) for (const [x,,z] of line) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x)
    z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  }
  const scale = Math.min(280/(x1-x0), 154/(z1-z0))
  const xy = ([x,z]: number[]) => [170 + (x-(x0+x1)/2)*scale, 106 + (z-(z0+z1)/2)*scale]
  const path = lines.map(line => 'M' + line.map(([x,,z]) => xy([x,z]).join(',')).join('L')).join('')
  if (!picking) return { path, xy, dots: '' }
  // One small target per screen cell is enough, even for dense scan contours.
  const targets = new Map<string, string>()
  for (const line of lines) for (const [x,,z] of line) {
    const [u,v] = xy([x,z])
    targets.set(Math.round(u/6)+','+Math.round(v/6), 'M'+u+','+v+'h0')
  }
  return { path, xy, dots: [...targets.values()].join('') }
}
