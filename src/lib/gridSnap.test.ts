import { describe, expect, it } from 'vitest'
import { fitsRoom, snapHull, snapToRoom, type Barrier, type Point, type Pose } from './gridSnap'

const pose = (x=0,z=0,yaw=0): Pose => ({x,z,yaw})
const rect = (left:number,top:number,right:number,bottom:number):Point[] =>
  [pose(left,top),pose(right,top),pose(right,bottom),pose(left,bottom),pose(left,top)]
const path = [rect(-.5,-.25,.5,.25)]
const room = {grid:pose(),target:pose(),paths:path,walls:[] as Barrier[],floors:[] as Point[][]}
const wall:Barrier = {a:pose(-2,-.4),b:pose(2,-.4),normal:pose(0,1)}
const rotate = (p:Point,frame:Pose):Point => ({
  x:frame.x+Math.cos(frame.yaw)*p.x+Math.sin(frame.yaw)*p.z,
  z:frame.z-Math.sin(frame.yaw)*p.x+Math.cos(frame.yaw)*p.z
})

describe('rigid floor placement',()=>{
  it('quantizes both axes around the observed origin, including yaw in the Three.js frame',()=>{
    for (let i=0;i<180;i++) {
      const grid = pose(Math.sin(i)*2,Math.cos(i),i*.037)
      const intent = rotate({x:.43,z:-.33},grid)
      const result = snapToRoom({...room,grid,target:{...intent,yaw:grid.yaw+1.17}})
      const expected = rotate({x:.5,z:-.25},grid)
      expect(result?.kind).toBe('grid')
      expect(result!.x).toBeCloseTo(expected.x,9)
      expect(result!.z).toBeCloseTo(expected.z,9)
      expect(result!.yaw).toBeCloseTo(grid.yaw+Math.PI/2,9)
    }
  })

  it('holds a cell near halfway but never accepts an arbitrary previous position',()=>{
    expect(snapToRoom({...room,target:pose(.13,0,.81),previous:pose()})).toMatchObject({x:0,yaw:0})
    expect(snapToRoom({...room,target:pose(.17,0,.92),previous:pose()})).toMatchObject({x:.25,yaw:Math.PI/2})
    const target = pose(.103,.032,.012)
    expect(snapToRoom({...room,target,previous:target})).toMatchObject({x:0,z:0,yaw:0})
  })

  it('registers the outside tape edge to a diagonal wall and keeps the same along-wall phase as its measured span evolves',()=>{
    const frame = pose(1.22,-2.1,.39)
    const a = rotate(wall.a,frame), b = rotate(wall.b,frame)
    const normal = rotate(wall.normal,pose(0,0,frame.yaw))
    const target = {...rotate({x:.295,z:0},frame),yaw:.42}
    const grid = {...frame,yaw:0}
    for (const w of [{a,b,normal},{a:b,b:a,normal},{a:rotate({x:-1.63,z:-.4},frame),b,normal}]) {
      const result = snapToRoom({...room,grid,target,walls:[w]})
      expect(result?.kind).toBe('wall')
      const expected = rotate({x:.25,z:-.07},frame)
      expect(result!.x).toBeCloseTo(expected.x,9)
      expect(result!.z).toBeCloseTo(expected.z,9)
      expect(result!.yaw).toBeCloseTo(frame.yaw,9)
      expect(fitsRoom(result!,path,[w],[])).toBe(true)
    }
  })

  it('vetoes an embedded wall, a span through the footprint and intent on the far side',()=>{
    const inside = {a:pose(-.05,0),b:pose(.05,0),normal:pose(0,1)}
    expect(fitsRoom(pose(),path,[inside],[])).toBe(false)
    expect(fitsRoom(pose(),path,[{...inside,a:pose(-4,0),b:pose(4,0)}],[])).toBe(false)
    expect(fitsRoom(pose(0,-1),path,[wall],[])).toBe(false)
    expect(fitsRoom(pose(2.8,-1),path,[wall],[])).toBe(true)
    const result = snapToRoom({...room,walls:[inside],previous:pose()})
    expect(result).toMatchObject({kind:'grid',shifted:true,x:0,z:.5})
    expect(snapToRoom({...room,walls:[wall],target:pose(0,-2)})).toBeNull()
  })

  it('withdraws a formerly valid lock when the room gets narrower and does not squeeze the plan',()=>{
    const first = snapToRoom({...room,walls:[wall]})!
    const opposite = {a:pose(-2,.1),b:pose(2,.1),normal:pose(0,-1)}
    const walls = [wall,opposite]
    expect(fitsRoom(first,path,walls,[])).toBe(false)
    expect(snapToRoom({...room,walls,previous:first})).toBeNull()
    expect(snapToRoom({...room,walls:[wall],floors:[rect(-.49,-.5,.49,.5)]})).toBeNull()
  })

  it('checks tape boundaries and the complete floor union, including holes and narrow notches',()=>{
    const supported = (floors:Point[][]) => fitsRoom(pose(),path,[],floors)
    expect(supported([rect(-.5,-.25,.5,.25)])).toBe(true)
    expect(supported([rect(-1,-1,0,1),rect(0,-1,1,1).reverse()])).toBe(true)
    expect(supported([rect(-1,-1,.1,1),rect(.101,-1,1,1)])).toBe(false)
    const notch = [pose(-1,-1),pose(.123,-1),pose(.123,-.1),pose(.124,-.1),pose(.124,-1),
      pose(1,-1),pose(1,1),pose(-1,1)]
    expect(supported([notch])).toBe(false)
    expect(supported([notch,rect(.1,-.3,.2,0)])).toBe(true)
    const ring = [rect(-1,-1,1,-.1),rect(-1,.1,1,1),rect(-1,-1,-.05,1),rect(.05,-1,1,1)]
    expect(supported(ring)).toBe(false)
    expect(supported([...ring,rect(-.06,-.12,.06,.12)])).toBe(true)
    // Sloping patch boundaries cross in the middle. Check the union
    // on either side of their intersection, independently of winding.
    const a = [pose(-1,-1),pose(1,-1),pose(1,1)]
    const b = [pose(-1,-1),pose(-1,1),pose(1,1)]
    expect(supported([a,b])).toBe(true)
    expect(supported([a,b.map(p=>pose(p.x-.01,p.z))])).toBe(false)
  })

  it('picks the nearest supported cell and fails if only a freely positioned footprint would fit',()=>{
    const floors = [rect(.25,-1,1.75,1)]
    expect(snapToRoom({...room,floors})).toMatchObject({x:.75,z:0,shifted:true})
    expect(snapToRoom({...room,target:pose(.10),floors:[rect(-.4,-.25,.60,.25)]})).toBeNull()
    expect(snapToRoom({...room,paths:[]})).toBeNull()
    expect(snapToRoom({...room,target:pose(NaN)})).toBeNull()
    expect(snapToRoom({...room,floors:[[]]})).toBeNull()
    expect(snapToRoom({...room,walls:[{...wall,normal:pose()}]})).toBeNull()
  })

  it('treats closed raised footprints as vetoes from both sides without attracting snaps',()=>{
    const small = {...wall,obstacle:rect(-.1,-.08,.1,.08)}
    const large = {...wall,obstacle:rect(-1,-1,1,1).reverse()}
    const cross = {...wall,obstacle:rect(-.02,-2,.02,2)}
    for (const blocked of [small,large,cross]) {
      expect(fitsRoom(pose(),path,[blocked],[])).toBe(false)
      expect(fitsRoom(pose(0,0,.91),path,[blocked],[])).toBe(false)
      expect(fitsRoom(pose(1.7),path,[blocked],[])).toBe(true)
      expect(fitsRoom(pose(-1.7),path,[blocked],[])).toBe(true)
    }
    expect(fitsRoom(pose(1.51),path,[large],[])).toBe(false)
    const near={...wall,obstacle:rect(-2,-.8,2,-.4)}
    expect(snapToRoom({...room,walls:[near]})).toMatchObject({x:0,z:0,kind:'grid'})
    expect(snapToRoom({...room,walls:[large]})).toBeNull()
    const recovered=snapToRoom({...room,walls:[small],previous:pose()})
    expect(recovered?.kind).toBe('grid')
    expect(fitsRoom(recovered!,path,[small],[])).toBe(true)
  })

  it('prepares 100,000 points once and bounds the entire curved perimeter from outside',()=>{
    const scan = Array.from({length:100_000},(_,i) => {
      const a = i*2*Math.PI/100_000
      return {x:Math.cos(a),z:Math.sin(a)}
    })
    const hull = snapHull([scan])
    expect(hull.length).toBeLessThanOrEqual(64)
    expect(snapHull([hull])).toBe(hull)
    for (let i=0;i<100;i++) {
      const a = i*.173, x = Math.cos(a), z = Math.sin(a)
      expect(Math.max(...hull.map(p=>p.x*x+p.z*z))).toBeGreaterThanOrEqual(1-1e-7)
    }
    const densePlane = Array.from({length:2048},(_,i) => {
      const a = i*2*Math.PI/2048
      return {x:2*Math.cos(a),z:2*Math.sin(a)}
    })
    expect(snapToRoom({...room,paths:[hull],floors:[densePlane]})).toMatchObject({kind:'grid'})
    expect(fitsRoom(pose(1.08),[hull],[],[densePlane])).toBe(false)
  })
})
