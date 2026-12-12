import type { LayoutLine, SessionThing } from './session'
import { laneGeometry, stockById } from './tape'

export type FloorPoint = { x: number; z: number }
export type Corner = FloorPoint & { line: LayoutLine; vertex: number }
export const distance = (a: FloorPoint, b: FloorPoint) => Math.hypot(a.x - b.x, a.z - b.z)

export function roomGuide(session: SessionThing, compact = false) {
  const { site: { properties: site }, layout } = session.features
  const stock = stockById(site.tapeStockId, site.customStock)
  const corners: Corner[] = []
  const runs = layout.properties.lines.filter(l => l.plane === 'floor' && l.pts.length > 1).map(line => {
    const { pts, lane } = line
    const width = lane?.stockId && lane.stockId !== stock.id ? stockById(lane.stockId, site.customStock).width :
      site.measuredTapeWidth ?? site.tapeWidth ?? stock.width
    const side = lane?.side ?? 'center'
    const { band, closed } = laneGeometry(pts, 'floor', side, width, lane?.towards)
    pts.forEach(([x,,z], vertex) => {
      if (closed && vertex === pts.length - 1) return
      corners.push({ x, z, line, vertex })
    })
    return { line, band, width, side, stockId:lane?.stockId ?? stock.id,
      color:(lane?.stockId && lane.stockId !== stock.id ? stockById(lane.stockId,site.customStock) : stock).color }
  })
  const frame = deriveBaseline(corners, compact)
  return frame && { corners, runs, ...frame }
}

/** Shared by web and native imports. The output is in absolute drawing
 * coordinates, including any offset from the wall/key origin. */
export function deriveBaseline(corners: FloorPoint[], compact = false) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const {x,z} of corners) {
    left = Math.min(left, x); right = Math.max(right, x)
    top = Math.min(top, z); bottom = Math.max(bottom, z)
  }
  const center = { x: (left + right) / 2, z: (top + bottom) / 2 }
  const width = right - left, depth = bottom - top
  const span = Math.max(width, depth)
  if (!Number.isFinite(span) || span < .001) return null
  // Work in the plan's own frame. A→B points right, or down for a tall plan.
  const tall = depth > width
  const ends = (offset: number) => tall ?
    { a: { x: center.x + offset, z: top }, b: { x: center.x + offset, z: bottom } } :
    { a: { x: left, z: center.z + offset }, b: { x: right, z: center.z + offset } }
  // Avoid nearly tangent circles. Maximise the minimum sine of the included
  // angle, then prefer a centred baseline. Never change the scale of a plan.
  let best = -1, baseline = ends(0)
  const across = Math.min(width, depth)
  for (let i = 0; i <= 32; i++) {
    const offset = Math.ceil(i / 2) * (i % 2 ? 1 : -1) * across / 32
    const { a, b } = ends(offset)
    let score = 1
    for (const p of corners) {
      const h = Math.abs(tall ? p.x - a.x : p.z - a.z)
      const product = distance(p, a) * distance(p, b)
      score = Math.min(score, product > 1e-10 ? span * h / product : 0)
      if (score <= best) break
    }
    if (score > best) { best = score; baseline = { a, b } }
    if (across === 0) break
  }
  // A dense contour may cross every candidate baseline. Move the marks
  // toward the operator when this improves a weak crossing and there is
  // room. The AR model and the diagram always share the chosen endpoints.
  let clearance = 0
  if (best < .5 && across > 1e-6) {
    let outside = baseline, score = best
    for (let i=1; i<=10; i++) {
      const extra = span * i / 32
      const trial = ends(across/2 + extra)
      let weakest = 1
      for (const p of corners) {
        const h = Math.abs(tall ? p.x - trial.a.x : p.z - trial.a.z)
        weakest = Math.min(weakest, span * h / (distance(p,trial.a)*distance(p,trial.b)))
        if (weakest <= score) break
      }
      if (weakest > score) { score = weakest; outside = trial; clearance = extra }
      if (weakest >= .7) break
    }
    if (!compact && score >= .5) baseline = outside
    if (score < .5) clearance = 0
  }
  return { center, width, depth, span, tall, clearance, compact, ...baseline }
}

export type RoomGuide = NonNullable<ReturnType<typeof roomGuide>>

export function reach({ a, b, tall, span }: Pick<RoomGuide,'a'|'b'|'tall'|'span'>, p: FloorPoint) {
  const fromA = distance(p, a), fromB = distance(p, b)
  const along = tall ? p.z - a.z : p.x - a.x
  const offset = tall ? p.x - a.x : p.z - a.z
  const onLine = Math.abs(offset) < 1e-7
  const side = tall ? (offset < 0 ? 'left of' : 'right of') : (offset < 0 ? 'above' : 'below')
  // At angles below 30° or above 150°, use the square and the direct
  // offset. Quoting two almost identical tangencies is misleading.
  const square = onLine || span * Math.abs(offset) < .5 * fromA * fromB
  return { fromA, fromB, offset: Math.abs(offset), along, side, onLine, square }
}

export function nearestCorner({ corners }: RoomGuide, p: FloorPoint) {
  let best = 0
  for (let i=1; i<corners.length; i++) {
    if (distance(p,corners[i]) < distance(p,corners[best])) best = i
  }
  return best
}

// Two sweeps give a long independent check in linear time, even for large
// outlines. This span never feeds back into the plan or camera calibration.
export function checkSpan(plan: RoomGuide) {
  const { corners, center } = plan
  function furthest(origin: FloorPoint) {
    let best = 0
    for (let i=1; i<corners.length; i++) {
      if (distance(origin,corners[i]) > distance(origin,corners[best])) best = i
    }
    return best
  }
  const i = furthest(center), j = furthest(corners[i])
  return { first: Math.min(i,j), second: Math.max(i,j), length: distance(corners[i],corners[j]) }
}
