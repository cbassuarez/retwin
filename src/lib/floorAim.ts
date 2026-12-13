export type Hit = { x: number; y: number; z: number }
const count = 12
const median = (arr: number[]) => {
  arr.sort((a,b) => a-b)
  return (arr[count/2 - 1] + arr[count/2]) / 2
}

// This checks short-term repeatability only. Tracking bias is common to
// consecutive frames, so sample count never earns a precision grade.
export class FloorAim {
  private hits: (Hit & { time: number })[] = []
  reset() { this.hits.length = 0 }
  observe(time: number, hit: Hit | null, up: number, eye: Hit) {
    const prev = this.hits.at(-1)
    if (prev && (time <= prev.time || time - prev.time > 120)) this.reset()
    if (!hit || ![time,hit.x,hit.y,hit.z,up,eye.x,eye.y,eye.z].every(Number.isFinite) ||
        up < .98 || eye.y - hit.y < .65 || Math.hypot(eye.x-hit.x,eye.z-hit.z) > 3) {
      this.reset()
      return null
    }
    if (!prev || !this.hits.length || time - prev.time >= 28) {
      this.hits.push({x:hit.x,y:hit.y,z:hit.z,time})
    }
    if (this.hits.length > count) this.hits.shift()
    if (this.hits.length < count || time - this.hits[0].time < 300) return null
    const [x,y,z] = (['x','y','z'] as const).map(key => median(this.hits.map(p=>p[key])))
    if (this.hits.some(p => Math.hypot(p.x-x,p.y-y,p.z-z) > .012)) return null
    if (Math.hypot(hit.x-x, hit.y-y, hit.z-z) > .012) { this.reset(); return null }
    const early = this.hits[1], late = this.hits[count-2]
    if (Math.hypot(early.x-late.x, early.y-late.y, early.z-late.z) > .012) return null
    return {x,y,z}
  }
}

/** Labels of horizontal planes that are not the floor. */
export const notFloor = /table|chair|couch|seat|desk|bed|shelf|sofa|counter|cabinet|ceiling/i

export type DetectedPlane = { matrix: ArrayLike<number>; polygon: readonly { x: number; z: number }[]; label?: string }

/** A floor hit on a plane the device has detected is a steady floor reading already:
 * the device has fused many frames into the plane. A hand-held aim never holds as
 * still as FloorAim needs, so placement accepts this reading too. */
export function planeFloor(hit: Hit, up: number, eye: Hit, planes: readonly DetectedPlane[]): Hit | null {
  if (![hit.x, hit.y, hit.z, up, eye.x, eye.y, eye.z].every(Number.isFinite) ||
      up < .98 || eye.y - hit.y < .65 || Math.hypot(eye.x-hit.x, eye.z-hit.z) > 3) return null
  for (const plane of planes) {
    const m = plane.matrix
    if (m[5] < .98 || plane.polygon.length < 3 || notFloor.test(plane.label ?? '')) continue
    // The hit in the plane's own space. Its Y axis is the plane normal.
    const dx = hit.x-m[12], dy = hit.y-m[13], dz = hit.z-m[14]
    const x = m[0]*dx+m[1]*dy+m[2]*dz, y = m[4]*dx+m[5]*dy+m[6]*dz, z = m[8]*dx+m[9]*dy+m[10]*dz
    if (Math.abs(y) > .01) continue
    let inside = false
    for (let i = 0, j = plane.polygon.length-1; i < plane.polygon.length; j = i++) {
      const a = plane.polygon[i], b = plane.polygon[j]
      if ((a.z > z) !== (b.z > z) && x < (b.x-a.x)*(z-a.z)/(b.z-a.z)+a.x) inside = !inside
    }
    if (inside) return { x: hit.x, y: hit.y, z: hit.z }
  }
  return null
}

export function direction(center: Hit, right: Hit) {
  const dx = right.x-center.x, dz = right.z-center.z
  const span = Math.hypot(dx,dz)
  if (!Number.isFinite(span) || span < .5 || !(Math.abs(center.y-right.y) <= .02)) return null
  return { span, yaw: -Math.atan2(dz,dx) }
}
