import type { Placement } from './preparation'
import type { Vec3 } from './linalg'
import { Edges, limit, type SourceReview, type SourceRun } from './sourceReview'

const cut = .0508
const bands = [.10, .20, .45, .75, 1.20]
const contacts = [.002, .018, .034, .068]
type Band = { height: number; edges: Edges }

// Intersect the exact triangles with all of the parallel planes in one pass.
// Avoid allocating an array of vertices for every triangle at every height.
function slice(pos: Float32Array, floor: number, heights: number[]) {
  const levels = [...new Set(heights)].sort((a, b) => a - b).map(height => ({ height, edges: new Edges() }))
  for (let i = 0; i < pos.length; i += 9) {
    const a = pos[i + 1], b = pos[i + 4], c = pos[i + 7]
    const low = Math.min(a, b, c), high = Math.max(a, b, c)
    if (low >= floor + levels[levels.length - 1].height || high < floor + levels[0].height) continue
    for (const { height, edges } of levels) {
      const h = floor + height
      if (h <= low) continue
      if (h > high) break
      let first = true, x = 0, z = 0
      for (let k = 0; k < 9; k += 3) {
        const v = i + k, w = i + (k + 3) % 9
        if ((pos[v + 1] < h) === (pos[w + 1] < h)) continue
        const t = (h - pos[v + 1]) / (pos[w + 1] - pos[v + 1])
        const px = pos[v] + t * (pos[w] - pos[v]), pz = pos[v + 2] + t * (pos[w + 2] - pos[v + 2])
        if (first) { x = px; z = pz; first = false }
        else { edges.add(x, z, px, pz); break }
      }
    }
  }
  return (selection: number[]) => selection.map(h => levels.find(l => l.height === h)!)
}

// An angle is supported only when geometry reaches the rim. Avoid completing
// arcs across holes. Use both endpoints and short chords for clean CAD fans.
function rimSupport(pos: Float32Array, r: number) {
  const sectors = Array<boolean>(72).fill(false)
  const thickness = Math.min(.028, r * .035)
  const close = (x: number, y: number, z: number) => Math.abs(z) <= thickness && Math.abs(Math.hypot(x, y) - r) <= thickness
  function mark(x: number, y: number) {
    const angle = Math.atan2(y, x) / (2 * Math.PI)
    sectors[(Math.floor(angle * 72) + 72) % 72] = true
  }
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 9; k += 3) {
      const j = i + k, p = i + (k + 3) % 9
      const x = pos[j], y = pos[j + 1]
      if (!close(x, y, pos[j + 2])) continue
      mark(x, y)
      if (!close(pos[p], pos[p + 1], pos[p + 2])) continue
      const dx = pos[p] - x, dy = pos[p + 1] - y
      if (dx * dx + dy * dy > r * r * .09) continue
      for (let t = .125; t < 1; t += .125) mark(x + dx * t, y + dy * t)
    }
  }
  return sectors
}

// Follow an edge in the normal direction from the nominal section up the
// actual object. A gap ends the track. A later shelf cannot restore support.
function support(levels: Band[], x: number, z: number, u: number, v: number) {
  let height = cut, dx = 0, dz = 0, hits = 0
  for (const band of levels) {
    const next = band.edges.near(x + dx, z + dz, Math.min(.06, .009 + .25 * (band.height - height)), u, v)
    if (!next || Math.hypot(next.x - x, next.z - z) > .12) break
    dx = next.x - x; dz = next.z - z
    hits++
    height = band.height
  }
  return hits / levels.length
}

type Face = { nx: number; nz: number; offset: number }
function contactFace(a: Vec3, b: Vec3, levels: Band[]): Face | undefined {
  const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz)
  if (length < .035) return
  const u = dx / length, v = dz / length
  // Check three stations along the face. Each must be consistently supported
  // almost to the floor. No bridging over missing bands or unsupported seams.
  const estimates: number[] = []
  for (const t of [.25, .5, .75]) {
    const x = a[0] + dx * t, z = a[2] + dz * t
    let sum = 0, denom = 0
    const offsets: number[] = []
    for (const l of levels) {
      const d = l.height - cut
      const p = l.edges.near(x, z, Math.abs(d) * 1.1 + .002, u, v)
      if (!p || Math.abs((p.x - x) * u + (p.z - z) * v) > .002) return
      const offset = -(p.x - x) * v + (p.z - z) * u
      offsets.push(offset)
      sum += d * offset
      denom += d * d
    }
    const slope = sum / denom
    if (offsets.some((o, i) => Math.abs(o - slope * (levels[i].height - cut)) > .0015)) return
    estimates.push(-slope * cut)
  }
  if (Math.max(...estimates) - Math.min(...estimates) > .002) return
  const offset = estimates.sort((a, b) => a - b)[1]
  return { nx: -v, nz: u, offset }
}

function gap(a: Vec3, b: Vec3) { return Math.hypot(a[0] - b[0], a[2] - b[2]) }

// Intersect adjacent inferred faces. Translating an end point would invent
// the length of an open return, so only reconstruct fully supported loops.
function reconstruct(loop: Vec3[], levels: Band[]) {
  if (loop.length < 4 || gap(loop[0], loop[loop.length - 1]) > .001) return
  const faces: Face[] = []
  for (let i = 1; i < loop.length; i++) {
    const fit = contactFace(loop[i - 1], loop[i], levels)
    if (!fit) return
    faces.push(fit)
  }
  if (faces.every(f => Math.abs(f.offset) <= .002)) return
  const out: Vec3[] = []
  for (const [i, right] of faces.entries()) {
    const left = faces[(i + faces.length - 1) % faces.length]
    const det = left.nx * right.nz - left.nz * right.nx
    if (Math.abs(det) < .25) return
    const dx = (left.offset * right.nz - right.offset * left.nz) / det
    const dz = (left.nx * right.offset - right.nx * left.offset) / det
    if (Math.hypot(dx, dz) > .08) return
    out.push([loop[i][0] + dx, loop[i][1], loop[i][2] + dz])
  }
  out.push([...out[0]])
  for (let i = 1; i < loop.length; i++) {
    const [x, , z] = loop[i - 1], [X, , Z] = out[i - 1]
    const ratio = ((loop[i][0] - x) * (out[i][0] - X) + (loop[i][2] - z) * (out[i][2] - Z)) / gap(loop[i - 1], loop[i]) ** 2
    if (ratio < .5 || ratio > 2) return
  }
  return out
}

export function reviewGeometry(pos: Float32Array, plan: Placement, floor: number, missing: boolean, unitless: boolean, spread?: number): SourceReview {
  const delta = Math.max(.005, (spread ?? 0) / 2)
  const probes = [...new Set([cut - .005, cut + .005, cut - delta, cut + delta])]
  const levels = slice(pos, floor, [...probes, ...bands, ...contacts])
  const near = levels(probes), high = levels(bands), foot = levels(contacts)
  const unstable: number[] = [], secondary: number[] = [], contactRuns: number[] = []
  const contact = plan.contours.slice()
  let samples = 0
  const runs: SourceRun[] = plan.contours.map((line, index) => {
    let stable = 0, supported = 0, length = 0
    const segments: number[] = []
    let gaps: SourceRun['gaps'] = []
    for (let i = 1; i < line.length; i++) {
      const [x, , z] = line[i - 1], dx = line[i][0] - x, dz = line[i][2] - z
      const d = Math.hypot(dx, dz)
      if (!d) continue
      const n = Math.ceil(d / .005)
      samples += n
      if (samples > 2000000) throw Error('Crop the scan before tracing the floor.')
      let hits = 0
      for (let k = 0; k < n; k++) {
        const t = (k + .5) / n
        if (near.every(s => s.edges.near(x + dx * t, z + dz * t, limit))) hits++
        else if (gaps) {
          // A local miss still flags the run. Highlight only the affected
          // cells so a short gap does not color a whole straight wall.
          const last = gaps[gaps.length-1]
          if (last && last[0] === i-1 && last[2] === k/n) last[2] = (k+1)/n
          else if (gaps.length < 2048) gaps.push([i-1,k/n,(k+1)/n])
          else gaps = undefined
        }
      }
      if (hits !== n) segments.push(i - 1)
      stable += d * hits / n
      const stations = Math.ceil(d / .025)
      for (let k = 0; k < stations; k++) {
        const t = (k + .5) / stations
        supported += d / stations * support(high, x + dx * t, z + dz * t, dx / d, dz / d)
      }
      length += d
    }
    stable = Math.min(1, stable / (length || 1))
    const reach = Math.min(1, supported / (length || 1))
    const inferred = reconstruct(line, foot)
    if (inferred) { contact[index] = inferred; contactRuns.push(index) }
    if (segments.length || missing) unstable.push(index)
    return { stable, support: reach, kind: reach >= .75 ? 'structure' : 'uncertain', segments, gaps }
  })
  // A short return on a wall can be vital. Only suggest isolated closed
  // elements inside the bounds of taller structure, never exclude anything.
  const structure = plan.contours.filter((_, i) => runs[i].kind === 'structure')
  if (structure.length) {
    const walls = new Edges(structure)
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const path of structure) for (const [x, , z] of path) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
    }
    plan.contours.forEach((line, i) => {
      if (runs[i].support > .5 || gap(line[0], line[line.length - 1]) > .002) return
      for (let j = 1; j < line.length; j++) {
        const [x, , z] = line[j - 1], n = Math.ceil(gap(line[j], line[j - 1]) / .025)
        for (let k = 0; k <= n; k++) {
          const px = x + (line[j][0] - x) * k / (n || 1), pz = z + (line[j][2] - z) * k / (n || 1)
          if (px <= x0 || px >= x1 || pz <= z0 || pz >= z1 || walls.near(px, pz, .05)) return
        }
      }
      runs[i].kind = 'secondary'
      secondary.push(i)
    })
  }
  return {
    group: 0, alternatives: [], unstable, secondary, floorMissing: missing, unitless, runs,
    floorUncertain: spread == null || spread > limit,
    contact: contactRuns.length ? contact : undefined, contactRuns,
    rimSupport: plan.keyFit?.radius ? rimSupport(pos, plan.keyFit.radius) : undefined
  }
}
