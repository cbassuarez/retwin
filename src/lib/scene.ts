import { m3, v3, type Mat3, type Vec2, type Vec3 } from './linalg'

/*
 Key frame (metres):
   origin  centre of the key shape, on the wall face
   +x      to the right, seen from the room the phone is in
   +y      up (gravity)
   +z      out of the wall, toward the viewer
 The floor is the plane y = -floorToCenter. The room is z > 0.
*/

export type ShapeKind = 'square' | 'rect' | 'circle' | 'triangle'
export type EdgeRef = 'inner' | 'outer' | 'center'

export interface TapeShape {
  id: string
  label: string
  kind: ShapeKind
  /** Centre on the wall, key x/y (m). */
  center: Vec2
  /** square: side; circle: diameter; rect: width; triangle: side (equilateral). Measured on `edge`. */
  size: number
  /** rect only: height. */
  size2?: number
  /** In-plane rotation, radians, counter-clockwise. */
  rotation: number
  tapeWidth: number
  /** Which edge of the tape the nominal size describes. */
  edge: EdgeRef
  /** Use this shape as a key (registration). Off = drawn only. */
  key: boolean
  /** Simulator / display colour. */
  color: [number, number, number]
  /**
   * 'taped' (default): a band of tape whose `edge` sits on the nominal geometry. The other edge is
   * `tapeWidth` away and only as good as the roll's real width, so the engine estimates it.
   * 'exact': one physical edge shared with the twin (fabricated ring, frame, corner). No tape.
   */
  style?: KeyStyle
  /** 1-sigma uncertainty of the real tape width (m). Default 0.6 mm (stock spec, unmeasured roll). */
  tapeWidthSigma?: number
  /**
   * 1-sigma placement wobble of the reference edge about the mark (m), correlated over `handCorr`.
   * It enters the pose covariance (a wobbly key tilts and scales the whole layout), not just the point.
   */
  handSigma?: number
  /**
   * RMS of the tape edge's short-wavelength raggedness (m): torn or crepe edges, slitter wander.
   * Nearly independent from one edge sample to the next. Default 0 (folded into edgeSigma).
   */
  edgeRag?: number
  /** Tape (or, for exact keys, the inside region) darker or lighter than the surface. Default darker. */
  contrast?: 'darker' | 'lighter'
  /** Exact keys: is the inside darker, lighter, or unknown (search both polarities)? */
  exactPolarity?: 'darker-inside' | 'lighter-inside' | 'unknown'
  /** Size of the same feature measured on the twin (m), for the exact-key size check. */
  twinSize?: number
  twinSizeSigma?: number
  /** Tape stock id from the catalog (tape.ts), for display and defaults. */
  stockId?: string
}

export type KeyStyle = 'taped' | 'exact'

/**
 * Normal offset (in tape widths) of the tape's inner and outer edges from the nominal geometry,
 * for each choice of which edge sits on the mark. Outward is positive.
 *   inner: the tape's inner edge is on the mark, so the band lies outside it.
 *   outer: the tape's outer edge is on the mark, so the band lies inside it.
 */
export const EDGE_KAPPA: Record<EdgeRef, number> = { inner: 0, center: -0.5, outer: -1 }

export interface TagPlacement {
  id: number
  /** Outer black square side (m), as printed and measured. */
  size: number
  plane: 'wall' | 'floor'
  /** Tag centre in key coordinates. */
  center: Vec3
  /** Surveyed centres come from the camera unless independently measured on site. */
  centerSource?: 'manual'
  /** In-plane rotation (rad). */
  angle: number
  /** 'approx' placements only seed the first lock; 'surveyed' ones are trusted for tracking. */
  status: 'approx' | 'surveyed'
  /** 1-sigma placement uncertainty (m) after survey. */
  sigma: number
  /** Side measured from the corners during the survey (m), and its 1-sigma. */
  measuredSize?: number
  measuredSizeSigma?: number
}

export interface KeyScene {
  floorOnly?: boolean
  shapes: TapeShape[]
  tags: TagPlacement[]
  floorToCenter: number
}

// ---------------------------------------------------------------------------
// Tag frames
// ---------------------------------------------------------------------------

/** Rotation tag-local -> key. Tag local: x right, y up (toward the "top" of the printed tag), z out of surface. */
export function tagRotation(tag: Pick<TagPlacement, 'plane' | 'angle'>): Mat3 {
  const c = Math.cos(tag.angle), s = Math.sin(tag.angle)
  const inPlane: Mat3 = [c, -s, 0, s, c, 0, 0, 0, 1]
  // Floor: tag x -> key x, tag y -> key -z (top of tag points at the wall), tag z -> key y.
  const base: Mat3 = tag.plane === 'wall' ? m3.identity() : [1, 0, 0, 0, 0, 1, 0, -1, 0]
  return m3.mul(base, inPlane)
}

/** Tag corners in key coordinates, order TL, TR, BR, BL (as seen looking at the tag). */
export function tagCorners(tag: TagPlacement): Vec3[] {
  const h = tag.size / 2
  const R = tagRotation(tag)
  const local: Vec3[] = [[-h, h, 0], [h, h, 0], [h, -h, 0], [-h, -h, 0]]
  return local.map((p) => v3.add(tag.center, m3.mulVec(R, p)))
}

export function planeOf(tag: Pick<TagPlacement, 'plane'>, floorToCenter: number): { n: Vec3; d: number } {
  return tag.plane === 'wall' ? { n: [0, 0, 1], d: 0 } : { n: [0, 1, 0], d: -floorToCenter }
}

// ---------------------------------------------------------------------------
// Shape geometry
// ---------------------------------------------------------------------------

/** Centreline "radius" scale: how far the tape centreline is from the nominal edge. */
function centerlineOffset(shape: TapeShape) {
  return shape.edge === 'inner' ? shape.tapeWidth / 2 : shape.edge === 'outer' ? -shape.tapeWidth / 2 : 0
}

/** Polygon vertices (counter-clockwise) of the tape centreline, in key x/y. */
export function polygonCenterline(shape: TapeShape): Vec2[] {
  const off = centerlineOffset(shape)
  let local: Vec2[]
  if (shape.kind === 'square' || shape.kind === 'rect') {
    const w = shape.size / 2 + off
    const h = (shape.kind === 'rect' ? (shape.size2 ?? shape.size) : shape.size) / 2 + off
    local = [[-w, -h], [w, -h], [w, h], [-w, h]]
  } else if (shape.kind === 'triangle') {
    // Equilateral, apex up. Inradius r = side / (2 sqrt 3); offset moves edges by `off`.
    const r = shape.size / (2 * Math.sqrt(3)) + off
    const R = 2 * r
    local = [0, 1, 2].map((i) => {
      const a = Math.PI / 2 + (i * 2 * Math.PI) / 3
      return [R * Math.cos(a), R * Math.sin(a)] as Vec2
    })
  } else {
    throw new Error('not a polygon')
  }
  const c = Math.cos(shape.rotation), s = Math.sin(shape.rotation)
  return local.map(([x, y]) => [shape.center[0] + c * x - s * y, shape.center[1] + s * x + c * y])
}

export function circleCenterlineRadius(shape: TapeShape) {
  return shape.size / 2 + centerlineOffset(shape)
}

/** Offset a convex CCW polygon outward by d (negative = inward). */
export function offsetPolygon(poly: Vec2[], d: number): Vec2[] {
  const n = poly.length
  const lines = poly.map((p, i) => {
    const q = poly[(i + 1) % n]
    const tx = q[0] - p[0], ty = q[1] - p[1]
    const L = Math.hypot(tx, ty)
    const nx = ty / L, ny = -tx / L // outward for CCW
    return { p: [p[0] + nx * d, p[1] + ny * d] as Vec2, t: [tx / L, ty / L] as Vec2 }
  })
  return lines.map((a, i) => {
    const b = lines[(i + n - 1) % n]
    // intersect line b with line a
    const den = b.t[0] * a.t[1] - b.t[1] * a.t[0]
    const dx = a.p[0] - b.p[0], dy = a.p[1] - b.p[1]
    const s = (dx * a.t[1] - dy * a.t[0]) / den
    return [b.p[0] + b.t[0] * s, b.p[1] + b.t[1] * s] as Vec2
  })
}

function insideConvex(poly: Vec2[], x: number, y: number) {
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length]
    if ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]) < 0) return false
  }
  return true
}

export interface ShapeTester {
  test: (x: number, y: number) => boolean
  bounds: [number, number, number, number]
}

export function shapeTester(shape: TapeShape): ShapeTester {
  const w2 = shape.tapeWidth / 2
  if (shape.style === 'exact') {
    // One physical edge: the region inside the nominal outline is the feature.
    if (shape.kind === 'circle') {
      const r = shape.size / 2
      const [cx, cy] = shape.center
      return { test: (x, y) => Math.hypot(x - cx, y - cy) <= r, bounds: [cx - r, cy - r, cx + r, cy + r] }
    }
    const poly = nominalPolygon(shape)
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1])
    return { test: (x, y) => insideConvex(poly, x, y), bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
  }
  if (shape.kind === 'circle') {
    const rc = circleCenterlineRadius(shape)
    const ri = rc - w2, ro = rc + w2
    const [cx, cy] = shape.center
    return {
      test: (x, y) => {
        const r = Math.hypot(x - cx, y - cy)
        return r >= ri && r <= ro
      },
      bounds: [cx - ro, cy - ro, cx + ro, cy + ro],
    }
  }
  const c = polygonCenterline(shape)
  const outer = offsetPolygon(c, w2), inner = offsetPolygon(c, -w2)
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1])
  return {
    test: (x, y) => insideConvex(outer, x, y) && !insideConvex(inner, x, y),
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  }
}

export interface EdgeSample {
  /** Point on the edge, key coordinates (on the wall). */
  X: Vec3
  /** Outward unit normal in the wall plane (key coordinates). */
  N: Vec3
  /** Intensity step going along +N: +1 dark->light, -1 light->dark. Tape is darker than the wall. */
  polarity: 1 | -1
  shapeId: string
  side: 'outer' | 'inner'
  /**
   * How this edge moves (along N) per metre of tape-width error. 0 for the reference edge (it is on
   * the mark), +1 or -1 for the far edge, +-1/2 for both edges of a centred tape, 0 for exact keys.
   */
  dw: number
  /** Exact keys with unknown polarity: search both. */
  anyPolarity?: boolean
}

/** Model edge samples for model-based edge refinement. */
export function edgeSamples(shape: TapeShape, spacing: number): EdgeSample[] {
  if (shape.style === 'exact') return exactEdgeSamples(shape, spacing)
  const out: EdgeSample[] = []
  const w2 = shape.tapeWidth / 2
  const kappa = EDGE_KAPPA[shape.edge]
  const flip = shape.contrast === 'lighter' ? -1 : 1
  const dwOf = (side: 'outer' | 'inner') => (side === 'inner' ? kappa : kappa + 1)
  if (shape.kind === 'circle') {
    const rc = circleCenterlineRadius(shape)
    for (const side of ['outer', 'inner'] as const) {
      const r = side === 'outer' ? rc + w2 : rc - w2
      const n = Math.max(12, Math.round((2 * Math.PI * r) / spacing))
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI
        const N: Vec3 = [Math.cos(a), Math.sin(a), 0]
        out.push({
          X: [shape.center[0] + r * N[0], shape.center[1] + r * N[1], 0],
          N,
          polarity: ((side === 'outer' ? 1 : -1) * flip) as 1 | -1,
          shapeId: shape.id,
          side,
          dw: dwOf(side),
        })
      }
    }
    return out
  }
  const c = polygonCenterline(shape)
  for (const side of ['outer', 'inner'] as const) {
    const poly = offsetPolygon(c, side === 'outer' ? w2 : -w2)
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length]
      const L = Math.hypot(q[0] - p[0], q[1] - p[1])
      const tx = (q[0] - p[0]) / L, ty = (q[1] - p[1]) / L
      const N: Vec3 = [ty, -tx, 0]
      const margin = Math.max(shape.tapeWidth * 1.5, L * 0.08)
      const n = Math.max(3, Math.floor((L - 2 * margin) / spacing))
      for (let k = 0; k <= n; k++) {
        const s = margin + ((L - 2 * margin) * k) / n
        out.push({ X: [p[0] + tx * s, p[1] + ty * s, 0], N, polarity: ((side === 'outer' ? 1 : -1) * flip) as 1 | -1, shapeId: shape.id, side, dw: dwOf(side) })
      }
    }
  }
  return out
}

/** The nominal outline itself (the geometry the size describes), CCW, for polygons. */
export function nominalPolygon(shape: TapeShape): Vec2[] {
  return polygonCenterline({ ...shape, edge: 'center' })
}

/** Samples along the nominal outline: point, outward normal, support distance from the centre. */
export function outlineSamples(shape: TapeShape, spacing: number, cornerMargin = 0): { X: Vec3; N: Vec3; rho: number; q: number }[] {
  const out: { X: Vec3; N: Vec3; rho: number; q: number }[] = []
  const [cx, cy] = shape.center
  if (shape.kind === 'circle') {
    const r = shape.size / 2
    const n = Math.max(16, Math.round((2 * Math.PI * r) / spacing))
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI
      const N: Vec3 = [Math.cos(a), Math.sin(a), 0]
      out.push({ X: [cx + r * N[0], cy + r * N[1], 0], N, rho: r, q: 0 })
    }
    return out
  }
  const poly = nominalPolygon(shape)
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length]
    const L = Math.hypot(q[0] - p[0], q[1] - p[1])
    const tx = (q[0] - p[0]) / L, ty = (q[1] - p[1]) / L
    const N: Vec3 = [ty, -tx, 0]
    const margin = Math.max(cornerMargin, L * 0.08)
    const n = Math.max(3, Math.floor((L - 2 * margin) / spacing))
    for (let k = 0; k <= n; k++) {
      const s = margin + ((L - 2 * margin) * k) / n
      const X: Vec3 = [p[0] + tx * s, p[1] + ty * s, 0]
      const dx = X[0] - cx, dy = X[1] - cy
      // rho: normal distance from the centre; q: normal motion per radian of in-plane rotation.
      out.push({ X, N, rho: dx * N[0] + dy * N[1], q: -dy * N[0] + dx * N[1] })
    }
  }
  return out
}

function exactEdgeSamples(shape: TapeShape, spacing: number): EdgeSample[] {
  const pol = shape.exactPolarity ?? 'unknown'
  // Going outward: darker inside -> light outside is a +1 step.
  const polarity: 1 | -1 = pol === 'lighter-inside' ? -1 : 1
  return outlineSamples(shape, spacing, 0.01).map((o) => ({
    X: o.X,
    N: o.N,
    polarity,
    shapeId: shape.id,
    side: 'outer' as const,
    dw: 0,
    anyPolarity: pol === 'unknown',
  }))
}

/** Dense centreline polyline (for drawing faux tape). */
export function centerlinePolyline(shape: TapeShape): Vec3[] {
  if (shape.kind === 'circle') {
    const r = circleCenterlineRadius(shape)
    return Array.from({ length: 97 }, (_, i) => {
      const a = (i / 96) * 2 * Math.PI
      return [shape.center[0] + r * Math.cos(a), shape.center[1] + r * Math.sin(a), 0] as Vec3
    })
  }
  const c = polygonCenterline(shape)
  return [...c, c[0]].map((p) => [p[0], p[1], 0] as Vec3)
}
