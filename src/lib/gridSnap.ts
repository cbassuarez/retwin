/** Rigid placement in world XZ meters. Positive yaw turns +X toward -Z. */
export type Point = { x: number; z: number }
export type Pose = Point & { yaw: number }
// Walls are one-sided. A raised footprint is a closed, two-sided veto,
// never an alignment reference, even if the observer stands directly above.
export type Barrier = { a: Point; b: Point; normal: Point; obstacle?: Point[] }
export type FloorPatch = Point[]
type Input = { target: Pose; grid: Pose; paths: Point[][]; walls: Barrier[]; floors: FloorPatch[]; previous?: Pose }
type Snap = Pose & { kind: 'grid' | 'wall'; shifted: boolean }

const pitch = .25, gap = .08, reach = 1.25, quarter = Math.PI / 2
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.z)
const valid = (p: Pose) => finite(p) && Number.isFinite(p.yaw)
const cross = (a: Point,b: Point,p: Point) => (b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)
const dist = (a: Point,b: Point) => Math.hypot(a.x-b.x,a.z-b.z)
const delta = (a: number,b: number) => Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))
const prepared = new WeakSet<Point[]>()

function convex(points: Point[]) {
  points.sort((a,b) => a.x-b.x || a.z-b.z)
  function side(list: Point[]) {
    const out: Point[] = []
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length-2],out[out.length-1],p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return side(points).concat(side(points.reverse()))
}

// Use the outer edges of the actual tape. If the hull itself is very dense,
// intersect supporting lines instead of dropping vertices and cutting inside
// curves. The envelope can only reject extra placements. Never draw it.
export function snapHull(paths: Point[][]): Point[] {
  if (paths.length === 1 && prepared.has(paths[0])) return paths[0]
  const points = paths.flat()
  if (!points.length || !points.every(finite)) return []
  let hull = convex(points)
  if (hull.length < 3) {
    // Preserve a nonzero envelope for a single point or straight guide.
    hull = convex([points[0],points[points.length-1]].flatMap(({x,z}) => [
      {x:x-1e-6,z:z-1e-6},{x:x-1e-6,z:z+1e-6},{x:x+1e-6,z:z-1e-6},{x:x+1e-6,z:z+1e-6}
    ]))
  }
  const n = 64
  if (hull.length > n) {
    const lines = Array.from({length:n}, (_,i) => {
      const angle = i*2*Math.PI/n, x = Math.cos(angle), z = Math.sin(angle)
      let d = -Infinity
      for (const p of hull) d = Math.max(d,x*p.x+z*p.z)
      return {x,z,d:d+1e-7}
    })
    hull = lines.map((a,i) => {
      const b = lines[(i+1)%n], det = a.x*b.z-b.x*a.z
      return { x:(a.d*b.z-b.d*a.z)/det, z:(a.x*b.d-b.x*a.d)/det }
    })
  }
  const immutable = hull.map(({x,z}) => Object.freeze({x,z}))
  prepared.add(immutable)
  Object.freeze(immutable)
  return immutable
}

function world(hull: Point[], pose: Pose) {
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw)
  return hull.map(p => ({ x:pose.x+c*p.x+s*p.z, z:pose.z-s*p.x+c*p.z }))
}

type Edge = { a: Point; b: Point }
const at = ({a,b}: Edge,x: number) => a.z + (b.z-a.z)*((x-a.x)/(b.x-a.x))

// Decompose the union of observed floor patches into vertical trapezoids.
// At every vertex or edge crossing, start another slab. Inside a slab the
// ordered boundaries are linear. Checking both ends and every hull vertex
// catches narrow notches and interior holes that corner tests cannot see.
function floorTest(floors: FloorPatch[]) {
  if (!floors.length) return () => true // No polygon API. Caller still needs a fresh level floor hit.
  const reject = () => false
  // A single convex AR plane needs no subdivision. Verify one full turn
  // as well as local winding so a self-crossing star cannot take this path.
  if (floors.length === 1 && floors[0].length <= 2048) {
    const p = floors[0].filter((a,i,all) => dist(a,all[(i+1)%all.length]) > 0)
    let turn = 0, direction = 0
    if (p.length >= 3 && floors[0].every(finite)) {
      for (let i=0; i<p.length; i++) {
        const a=p[i], b=p[(i+1)%p.length], c=p[(i+2)%p.length]
        const bend=cross(a,b,c)
        if (bend*direction < 0) { direction=0; break }
        direction ||= Math.sign(bend)
        turn+=Math.atan2(bend,(b.x-a.x)*(c.x-b.x)+(b.z-a.z)*(c.z-b.z))
      }
      if (direction && Math.abs(Math.abs(turn)-2*Math.PI)<1e-6) {
        return (foot:Point[]) => {
          for (let i=0; i<p.length; i++) {
            const a=p[i], b=p[(i+1)%p.length]
            for (const point of foot) if (direction*cross(a,b,point) < -1e-12) return false
          }
          return true
        }
      }
    }
  }
  const xs = new Set<number>(), edges: Edge[] = []
  const polygons: Edge[][] = []
  for (const patch of floors) {
    if (patch.length < 3 || !patch.every(finite)) return reject
    const polygon: Edge[] = []
    for (let i=0; i<patch.length; i++) {
      const a = patch[i], b = patch[(i+1)%patch.length]
      xs.add(a.x)
      if (a.x === b.x) continue
      const line = a.x < b.x ? {a,b} : {a:b,b:a}
      polygon.push(line)
      edges.push(line)
    }
    if (polygon.length < 2) return reject
    polygons.push(polygon)
  }
  // Bound work on pathological plane payloads. Never truncate a boundary.
  if (edges.length > 1024) return reject
  for (let i=0; i<edges.length; i++) for (let j=0; j<i; j++) {
    const a = edges[i], b = edges[j]
    const l = Math.max(a.a.x,b.a.x), r = Math.min(a.b.x,b.b.x)
    if (l >= r) continue
    const u = at(a,l)-at(b,l), v = at(a,r)-at(b,r)
    if (u*v < 0) xs.add(l + (r-l)*u/(u-v))
    if (xs.size > 2048) return reject
  }
  const cuts = [...xs].sort((a,b) => a-b)
  const columns: {l:number;r:number;union:{low:Edge;high:Edge}[]}[] = []
  for (let i=1; i<cuts.length; i++) {
    const l = cuts[i-1], r = cuts[i], mid = (l+r)/2
    const bands: {low:Edge; high:Edge}[] = []
    for (const polygon of polygons) {
      const hits = polygon.filter(e => e.a.x <= l && e.b.x >= r).sort((a,b) => at(a,mid)-at(b,mid))
      if (hits.length%2) return reject
      for (let k=0; k<hits.length; k+=2) bands.push({low:hits[k],high:hits[k+1]})
    }
    bands.sort((a,b) => at(a.low,mid)-at(b.low,mid))
    const union: typeof bands = []
    for (const band of bands) {
      const last = union[union.length-1]
      if (!last || at(last.high,mid)+1e-9 < at(band.low,mid)) union.push(band)
      else if (at(last.high,mid) < at(band.high,mid)) last.high = band.high
    }
    columns.push({l,r,union})
  }
  return (foot: Point[]) => {
    let lo = Infinity, hi = -Infinity
    for (const p of foot) { lo=Math.min(lo,p.x); hi=Math.max(hi,p.x) }
    if (lo < cuts[0]-1e-9 || hi > cuts[cuts.length-1]+1e-9 || lo >= hi) return false
    for (const {l,r,union} of columns) {
      if (r <= lo || l >= hi) continue
      // A convex footprint must lie in one connected band of each slab.
      const covered = union.some(({low,high}) => {
        const inside = (x:number,z:number) => at(low,x)-1e-9 <= z && z <= at(high,x)+1e-9
        for (let i=0; i<foot.length; i++) {
          const a = foot[i], b = foot[(i+1)%foot.length]
          if (a.x >= l && a.x <= r && !inside(a.x,a.z)) return false
          for (const x of [l,r]) {
            if ((a.x-x)*(b.x-x) < 0 && !inside(x,at({a,b},x))) return false
          }
        }
        return true
      })
      if (!covered) return false
    }
    return true
  }
}

// Convex separation tests both sets of edges, including the two containment
// cases that segment intersection alone misses. Preserve a 20 mm guard.
function separates(poly: Point[], other: Point[]) {
  for (let i=0; i<poly.length; i++) {
    const a=poly[i], b=poly[(i+1)%poly.length]
    const length=dist(a,b)
    if (length < 1e-9) continue
    if (other.every(p=>cross(a,b,p) < -.02*length)) return true
  }
  return false
}

function envelope(poly: Point[]) {
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity
  for (const {x,z} of poly) {
    left=Math.min(x,left); right=Math.max(x,right)
    top=Math.min(z,top); bottom=Math.max(z,bottom)
  }
  return {left,right,top,bottom,poly}
}

type Wall = { a: Point; nx:number; nz:number; tx:number; tz:number; length:number }
function geometry(paths: Point[][], barriers: Barrier[], floors: FloorPatch[]) {
  const hull = snapHull(paths)
  if (!hull.length || barriers.length > 256) return null
  const walls: Wall[] = []
  const obstacles: ReturnType<typeof envelope>[] = []
  for (const {a,b,normal,obstacle} of barriers) {
    if (obstacle) {
      const polygon = snapHull([obstacle])
      if (polygon.length < 3) return null
      obstacles.push(envelope(polygon))
      continue
    }
    if (![a,b,normal].every(finite)) return null
    const length = dist(a,b)
    if (length < 1e-5) return null
    const tx = (b.x-a.x)/length, tz = (b.z-a.z)/length
    const inward = tz*normal.x - tx*normal.z
    if (Math.abs(inward) < 1e-5) return null
    const sign = Math.sign(inward)
    walls.push({a,tx,tz,nx:tz*sign,nz:-tx*sign,length})
  }
  const onFloor = floorTest(floors)
  function fits(pose: Pose) {
    const foot = world(hull,pose)
    for (const wall of walls) {
      const {lo,hi,clearance} = bounds(foot,wall)
      // Keep the footprint on the observed side. Projection overlap also
      // catches a short obstacle completely enclosed by long tape runs.
      if (hi >= -.02 && lo <= wall.length+.02 && clearance < .02-1e-8) return false
    }
    if (obstacles.length) {
      const box = envelope(foot)
      for (const item of obstacles) {
        if (box.right+.02 < item.left || box.left-.02 > item.right ||
            box.bottom+.02 < item.top || box.top-.02 > item.bottom) continue
        if (!separates(item.poly,foot) && !separates(foot,item.poly)) return false
      }
    }
    return onFloor(foot)
  }
  return {hull,walls,fits}
}

function bounds(foot: Point[],wall: Wall) {
  let lo=Infinity, hi=-Infinity, clearance=Infinity
  for (const p of foot) {
    const x=p.x-wall.a.x, z=p.z-wall.a.z
    const along=wall.tx*x+wall.tz*z
    lo=Math.min(lo,along); hi=Math.max(hi,along)
    clearance=Math.min(clearance,wall.nx*x+wall.nz*z)
  }
  return {lo,hi,clearance}
}

/** Recheck the exact accepted pose when tracking or observed geometry changes.
 * Never move an already locked plan to repair a collision. */
export function fitsRoom(pose: Pose, paths: Point[][], walls: Barrier[], floors: FloorPatch[]) {
  return valid(pose) && (geometry(paths,walls,floors)?.fits(pose) ?? false)
}

function heading(base:number, target:number, previous?:Pose) {
  const snapped = (angle:number) => base + quarter*Math.round((angle-base)/quarter)
  if (previous && delta(previous.yaw,snapped(previous.yaw)) < .04 &&
      delta(target,snapped(previous.yaw)) < quarter/2+.08) return snapped(previous.yaw)
  return snapped(target)
}

/** Target is intent only. Search a bounded neighborhood of rigid lattice nodes,
 * plus parallel wall registrations. Revalidate even the previous winner. */
export function snapToRoom({target,grid,paths,walls,floors,previous}:Input): Snap|null {
  if (!valid(target) || !valid(grid)) return null
  const room = geometry(paths,walls,floors)
  if (!room) return null
  const candidates: {pose:Snap; score:number}[] = []
  const nearest = (distance:number) => Math.round(distance/pitch)*pitch
  const add = (x:number,z:number,yaw:number,kind:Snap['kind'],shifted:boolean,bonus=0) => {
    const pose = {x,z,yaw,kind,shifted}
    const distance = dist(pose,target)
    if (!valid(pose) || distance > reach) return
    const retained = previous && dist(previous,pose) < .025 && delta(previous.yaw,yaw) < .04
    candidates.push({pose,score:distance-bonus-(retained ? .045 : 0)})
  }

  const c=Math.cos(grid.yaw), s=Math.sin(grid.yaw)
  const dx=target.x-grid.x, dz=target.z-grid.z
  const gx=nearest(c*dx-s*dz), gz=nearest(s*dx+c*dz)
  const yaw=heading(grid.yaw,target.yaw,previous)
  const radius=Math.ceil(reach/pitch)
  for (let i=-radius;i<=radius;i++) for (let j=-radius;j<=radius;j++) {
    const u=gx+pitch*i, v=gz+pitch*j
    add(grid.x+c*u+s*v,grid.z-s*u+c*v,yaw,'grid',i!==0||j!==0)
  }

  for (const wall of room.walls) {
    if (wall.length < .50) continue // short obstacles only veto placements
    const {nx,nz,tx,tz}=wall
    const parallel = heading(Math.atan2(nx,nz),target.yaw,previous)
    const {lo,hi,clearance} = bounds(world(room.hull,{...target,yaw:parallel}),wall)
    const correction = gap-clearance
    if (hi < 0 || lo > wall.length || correction < -.20 || correction > reach) continue
    const along = dx*tx+dz*tz
    const step = nearest(along)-along
    for (let i=-radius;i<=radius;i++) {
      const slide = step+i*pitch
      if (lo+slide > wall.length || hi+slide < 0) continue
      add(target.x+correction*nx+slide*tx, target.z+correction*nz+slide*tz, parallel,
        'wall',i!==0 || clearance < -.05,.19)
    }
  }
  // Hysteresis only affects rankings. A stale proposal cannot bypass a new
  // wall or loss of support, and unsnapped target coordinates never escape.
  candidates.sort((a,b) => a.score-b.score)
  for (const {pose} of candidates) if (room.fits(pose)) return pose
  return null
}
