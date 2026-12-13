import { lineLength, pointAlong } from './layout'
import { stockById } from './tape'
import type { RoomOutline } from './roomDrawing'
import type { SessionThing } from './session'

/** Dimensions are always for the alignment guide. On an offset lane the
 * length of the far edge can differ, especially on tight curves. */
export function runSchedule(session: SessionThing) {
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  return session.features.layout.properties.lines.map((line, i) => {
    const id = line.lane?.stockId
    const width = !id || id === stock.id ? site.measuredTapeWidth ?? site.tapeWidth : stockById(id, site.customStock).width
    const start = line.pts[0], end = line.pts[line.pts.length - 1]
    const closed = line.pts.length > 3 && Math.hypot(start[0] - end[0], start[1] - end[1], start[2] - end[2]) < 0.001
    return { line, number: String(i + 1).padStart(2, '0'), width, start, end, mid: pointAlong(line.pts), closed, length: lineLength(line.pts) }
  })
}

export type Run = ReturnType<typeof runSchedule>[number]

/** Parallel rails keep the room readable even when many tiny contours have
 * nearly the same origin. Preserve vertical order within each rail. */
export function leaders(points: { x: number; y: number; number: string }[], w: number, h: number) {
  const ordered = [...points].sort((a, b) => a.x - b.x)
  const gap = 23
  const capacity = Math.floor((h - 12) / gap)
  const preferred = ordered.filter(p => p.x < w / 2).length
  const split = Math.max(ordered.length - capacity, Math.min(capacity, preferred))
  return [ordered.slice(0, split), ordered.slice(split)].flatMap((side, i) => {
    let prev = 18 - gap
    return side.sort((a, b) => a.y - b.y).map((p, j) => {
      prev = Math.max(prev + gap, Math.min(h - 18 - (side.length - 1 - j) * gap, p.y))
      return { ...p, tx: i === 0 ? 18 : w - 18, ty: prev }
    })
  })
}

/** The schedule stays in plan coordinates. Only the viewport expands to
 * include observed surfaces, even if they are disjoint from the guides. */
export function drawingBounds(guides: {left:number;right:number;near:number;far:number}, room?: RoomOutline) {
  let { left, right, near, far } = guides
  if (room) for (const path of [...room.floors, ...room.walls]) for (const [x,z] of path) {
    left = Math.min(left,x)
    right = Math.max(right,x)
    near = Math.min(near,z)
    far = Math.max(far,z)
  }
  return { left: Math.min(0,left), right: Math.max(0,right), near: Math.min(0,near), far: Math.max(0,far) }
}
