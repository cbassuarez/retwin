import type { SessionThing } from './session'
import { planRevision } from './lineage'

/** Destination evidence only. Coordinates are drawing X,Z in meters.
 * Floor boundaries describe coverage. Only observed wall segments are walls. */
type XZ = [number, number]
export type RoomOutline = { floors: XZ[][]; walls: XZ[][] }
export type RoomDrawing = RoomOutline & { revision: string }

function usable(path: XZ[], wall: boolean) {
  if (!Array.isArray(path) || (wall ? path.length !== 2 : path.length < 3 || path.length > 2048)) return false
  for (const p of path) if (!Array.isArray(p) || p.length !== 2 ||
    !p.every(n => Number.isFinite(n) && Math.abs(n) <= 1000)) return false
  if (wall) return path[0][0] !== path[1][0] || path[0][1] !== path[1][1]
  let twiceArea = 0
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    twiceArea += path[i][0] * path[j][1] - path[i][1] * path[j][0]
  }
  return Math.abs(twiceArea) > 1e-8
}

export function validRoom(room: RoomOutline) {
  if (!room || !Array.isArray(room.floors) || !Array.isArray(room.walls) ||
    room.floors.length > 64 || room.walls.length > 192) return false
  let budget = 8192
  for (const path of room.walls) if (!usable(path, true) || (budget -= path.length) < 0) return false
  for (const path of room.floors) if (!usable(path, false) || (budget -= path.length) < 0) return false
  return true
}

export function recordRoom(session: SessionThing, { floors, walls }: RoomOutline) {
  const site = session.features.site.properties
  if (site.floorMap || site.nativePlacement || !validRoom({floors,walls})) return
  site.roomDrawing = { floors, walls, revision: planRevision(session) }
}

/** A different tape plan or an independent tag placement must not inherit
 * the previous room. The observation has no bearing on physical grades. */
export function printedRoom(session: SessionThing) {
  const { floorMap, roomDrawing } = session.features.site.properties
  if (!floorMap && roomDrawing && roomDrawing.revision === planRevision(session) &&
      validRoom(roomDrawing) && (roomDrawing.floors.length || roomDrawing.walls.length)) return roomDrawing
}

type Point = { x: number; z: number }
/** roomMesh subtracts the plan center before applying Three's +Y rotation.
 * Undo that transform once while the room and the live anchor still agree. */
export function projectRoom(floors: Point[][], walls: {a: Point; b: Point}[],
  center: Point, position: Point, yaw: number): RoomOutline {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const project = (p: Point): XZ => {
    const dx = p.x - position.x, dz = p.z - position.z
    return [center.x + c*dx - s*dz, center.z + s*dx + c*dz]
  }
  const out: RoomOutline = { floors: [], walls: [] }
  let budget = 8192
  for (const {a,b} of walls) {
    if (out.walls.length >= 192) break
    const line = [project(a), project(b)]
    if (usable(line, true)) { out.walls.push(line); budget -= 2 }
  }
  for (const plane of floors) {
    if (out.floors.length >= 64) break
    if (plane.length > budget || plane.length > 2048) continue
    const path = plane.map(project)
    if (usable(path, false)) { out.floors.push(path); budget -= path.length }
  }
  return out
}
