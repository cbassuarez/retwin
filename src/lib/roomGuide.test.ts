import { describe, it, expect } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { Box3, Mesh } from 'three'
import { roomGuide, reach, checkSpan, nearestCorner } from './roomGuide'
import { roomMesh, disposeRoom, roomUSDZ } from './roomMesh'
import { newSession } from './session'
import type { Vec3 } from './linalg'
import { FloorAim, direction } from './floorAim'

function example(pts: Vec3[], side: 'center' | 'left' | 'right' = 'center') {
  const s = newSession('rim')
  s.features.site.properties.measuredTapeWidth = .025
  s.features.layout.properties.lines = [
    {id:'floor',label:'A',plane:'floor',source:'manual',pts,lane:{side}},
    {id:'wall',label:'B',plane:'wall',source:'manual',pts:[[12,24,0],[13,24,0]]}
  ]
  return roomGuide(s)!
}

describe('placing a plan in a different room',()=>{
  it('keeps real bounds off the origin, handles both axis orders and preserves handedness',()=>{
    for (const tall of [false,true]) {
      const pts: Vec3[] = [[2,5],[5,5],[5,7],[3,7],[2,5]].map(([x,z])=>tall ? [z,-1,x] : [x,-1,z])
      const plan = example(pts)
      expect(plan.tall).toBe(tall)
      expect(plan.span).toBe(3)
      expect(plan.runs.length).toBe(1)
      expect(plan.corners.length).toBe(4)
      expect(checkSpan(plan).length).toBeCloseTo(Math.sqrt(13),8)
      for (const p of plan.corners) {
        const q = reach(plan,p)
        const projected = (q.fromA**2 - q.fromB**2 + 9)/6
        const offset = Math.sqrt(q.fromA**2-projected**2) * (['left of','above'].includes(q.side)?-1:1)
        expect(plan.a.x + (tall ? offset : projected)).toBeCloseTo(p.x,8)
        expect(plan.a.z + (tall ? projected : offset)).toBeCloseTo(p.z,8)
      }
    }
  })
  it('handles a straight run with one rule and flags shallow angles',()=>{
    const straight = example([[1,0,1],[2,0,1],[3,0,1]])
    expect(reach(straight,straight.corners[1])).toMatchObject({along:1,onLine:true,square:true})
    const narrow = example([[1,0,1],[2,0,1.01],[3,0,1]])
    expect(narrow.clearance).toBeGreaterThan(0)
    expect(reach(narrow,narrow.corners[1]).square).toBe(false)
    expect(reach({...narrow, a:{x:1,z:1}, b:{x:3,z:1}},narrow.corners[1]).square).toBe(true)
    expect(example([[1,0,1],[1,0,1]])).toBeNull()
  })
  it('places both sights outside a dense shallow scan, with an exact compact fallback',()=>{
    const s = newSession('rim')
    const pts: Vec3[] = Array.from({length:101},(_,i)=>[i/25,-1,.05*Math.sin(i)])
    s.features.layout.properties.lines = [{id:'d',label:'sweep',pts,plane:'floor',source:'manual'}]
    const plan = roomGuide(s)!, compact = roomGuide(s,true)!
    expect(plan.clearance).toBeGreaterThan(0)
    expect(plan.corners.every(p=>p.z<plan.a.z && !reach(plan,p).square)).toBe(true)
    expect(compact.a.z).toBeLessThanOrEqual(.05)
    expect(compact.corners.some(p=>reach(compact,p).square)).toBe(true)
    expect(plan.corners).toEqual(compact.corners)
    expect(nearestCorner(plan,{x:1.601,z:pts[40][2]})).toBe(40)
  })
  it.each(['left','center','right'] as const)('meshes the measured %s side, white reference, A and B sights with upward faces',side=>{
    const plan = example([[4,-2,8],[6,-2,8]],side)
    const mesh = roomMesh(plan)
    try {
      const [blue,white,rings] = mesh.children.map(child=>new Box3().setFromObject(child))
      const min = side==='left' ? -.025 : side==='right' ? 0 : -.0125
      expect(blue.min.x).toBeCloseTo(-1)
      expect(blue.max.x).toBeCloseTo(1)
      expect(Math.min(blue.min.z,white.min.z)).toBeCloseTo(min,6)
      expect(Math.max(blue.max.z,white.max.z)).toBeCloseTo(min+.025,6)
      expect(white.max.z-white.min.z).toBeCloseTo(.004,6)
      expect((white.max.z+white.min.z)/2).toBeCloseTo(side==='center'?0:side==='left'?-.002:.002,6)
      expect(rings.min.x).toBeCloseTo(-1.042,6)
      expect(rings.max.x).toBeCloseTo(1.042,6)
      for (const child of mesh.children as Mesh[]) {
        const normals = child.geometry.getAttribute('normal')
        for (let i=0; i<normals.count; i++) if (normals.getY(i)<.999) throw Error('Flipped face')
      }
    } finally { disposeRoom(mesh) }
  })
  it('generates a horizontal metre-scale USDZ with no external textures',async()=>{
    const file = await roomUSDZ(example([[4,-2,8],[6,-2,8]]))
    expect(file.type).toBe('model/vnd.usdz+zip')
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
    const model = strFromU8(files['model.usda'])
    expect(Object.keys(files)).toHaveLength(4)
    expect(model).toContain('metersPerUnit = 1')
    expect(model).toContain('upAxis = "Y"')
    expect(model).toContain('alignment = "horizontal"')
    expect(model.match(/prepend references/g)).toHaveLength(3)
  })
})

describe('browser floor aim',()=>{
  const eye = {x:0,y:1.5,z:0}, p = {x:0,y:0,z:0}
  it('rejects high, distant, tilted, drifting or stale data and recovers after a fresh window',()=>{
    const aim = new FloorAim()
    for (let i=1; i<=40; i++) {
      expect(aim.observe(i*33,{...p,x:i*.002},1,eye)).toBeNull()
    }
    for (const [hit,up] of [[{...p,y:1.3},1],[{...p,x:4},1],[p,.7],[null,1],[{...p,z:NaN},1]] as const) {
      aim.reset()
      for(let i=0;i<12;i++)aim.observe(33*i,p,1,eye)
      expect(aim.observe(405,hit,up,eye)).toBeNull()
      for(let i=1;i<12;i++)expect(aim.observe(405+33*i,p,1,eye)).toBeNull()
      expect(aim.observe(801,p,1,eye)).toEqual(p)
      expect(aim.observe(1000,p,1,eye)).toBeNull()
    }
  })
  it('rejects short and stepped baselines and rotates +X to the sighted direction at unit scale',()=>{
    expect(direction(p,{...p,x:.49})).toBeNull()
    expect(direction(p,{...p,y:.021,z:2})).toBeNull()
    expect(direction(p,{...p,z:2})!.yaw).toBeCloseTo(-Math.PI/2)
    expect(direction(p,{...p,z:-3})!.yaw).toBeCloseTo(Math.PI/2)
  })
})
