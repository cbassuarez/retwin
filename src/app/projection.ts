// The explanatory drawing and its animation share one projection. Distances
// and heights below are in metres. No live measurements feed this drawing.

export const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const point = (x: number, y: number) => Math.round(x * 100) / 100 + ',' + Math.round(y * 100) / 100
export const at = (x: number, z: number, y: number) => point(410 + 94 * x - 66 * z, 293 + 30 * x + 43 * z - 100 * y)
export const curve = (n: number, p: (u: number) => string) => 'M' + range(n + 1).map((i) => p(i / n)).join('L')
const join = (...lines: string[]) => lines.join('').replaceAll('M', 'L').replace(/^L/, 'M') + 'Z'
const reverse = (line: string) => 'M' + line.slice(1).split('L').reverse().join('L')
const samples = range(49).map((i) => i / 48)
const levels = range(25).map((i) => i / 24)
const wallX = (side: number, t: number, height: number) => {
  const taper = Math.sin(t * Math.PI)
  return side * (1.62 - 0.4 * t + taper * (0.41 * Math.sin(t * 7 + side) +
    (0.13 * Math.sin(3 * height + 5 * t) - 0.05 * height)))
}

const clamp = (t: number) => Math.min(1, Math.max(0, t))
function ramp(t: number, start: number, end: number) {
  const k = clamp((t - start) / (end - start))
  return k * k * (3 - 2 * k)
}

function makeWall(side: number) {
  const wall = (t: number, height: number, offset = 0) => at(wallX(side, t, height) + side * offset, t * 3.12, height)
  const h = (t: number, v: number) => 0.48 + v * (1.98 - 1.1 * t + 0.18 * Math.sin(6 * t + side))
  const section = (height: number) => curve(48, (t) => wall(t, height))
  const floor = section(0)
  const guides = range(5).map((i) => 'M' + wall(i / 4, 0.48) + 'L' + wall(i / 4, 0)).join('')
  const offset = curve(48, (t) => wall(t, 0, 0.075))

  // The wireframe is fixed. Project its vertices just once and use the same
  // points for the horizontal and vertical lines.
  const vertices = samples.map((t) => levels.map((v) => wall(t, h(t, v))))
  const rows = levels.map((_, i) => 'M' + vertices.map((v) => v[i]).join('L'))
  const ribs = vertices.map((v) => 'M' + v.join('L'))
  const outline = join(rows[0], ribs[ribs.length - 1], reverse(rows[rows.length - 1]), reverse(ribs[0]))
  const mesh = { outline, rows: rows.join(''), ribs: ribs.join('') }
  return { floor, guides, offset, mesh, section }
}

export const walls = { left: makeWall(-1), right: makeWall(1) }

// Plumb cuts both walls at a common elevation. The descending section
// meets the tape contour exactly at the floor, then fades as the tape widens.
export function projectionAt(t: number) {
  const height = 1.16 * (1 - ramp(t, 0.16, 0.8))
  const left = height === 0 ? walls.left.floor : walls.left.section(height)
  const right = height === 0 ? walls.right.floor : walls.right.section(height)
  const plane = join(left, reverse(right))
  const contact = ramp(t, 0.76, 0.94)
  const strength = 0.35 + 0.65 * ramp(t, 0, 0.25)
  const guides = ramp(t, 0.47, 0.75)
  const scan = ramp(t, 0.05, 0.2) * (1 - ramp(t, 0.8, 0.98))
  return { left, right, plane, scan, guides, contact, strength }
}
