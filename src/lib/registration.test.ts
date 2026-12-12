import { describe,it,expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { move, inverse, register, varianceMm, wallCorners, recommend, type Quality, type WallSegment } from './registration'
import { phonePlan, fieldReport } from './transfer'
import { newSession, setFloor, type LayoutLine } from './session'

const quality:Quality={views:6,scatter:2,range:2,incidence:.8}
const transform={x:2.7,z:-.98,angle:1.5}
const points=[{x:0,z:0},{x:4,z:0},{x:4,z:1.2},{x:2.21,z:1.2},{x:2.21,z:3.7},{x:0,z:3.7}]
const lines: LayoutLine[]=[{id:'L',plane:'floor',label:'Alcove',source:'manual',pts:points.map(p=>[p.x,-1,p.z])}]
const obs=points.map(p=>({...move(p,transform),...quality}))

// Stop one wall half a meter short to hide one corner from wallCorners.
function bay(x:number, angle:number, cropped=false):WallSegment[] {
  const pose={x,z:0,angle}
  return points.map((p,i)=>{
    const a=move(cropped && i===0 ? {...p,x:.5} : p,pose)
    const b=move(points[(i+1)%points.length],pose)
    return {...quality,a:[a.x,a.z],b:[b.x,b.z]}
  })
}

describe('shared registration',()=>{
  it('infers metric correspondence without matching IDs, rejecting extra clutter',()=>{
    const fit=register(lines,[...obs.slice(0,5).reverse(),{...obs[3],x:19}])
    expect(fit.state).toBe('match')
    expect(fit.count).toBe(5)
    expect(fit.angle).toBeCloseTo(transform.angle,6)
    expect(fit.x).toBeCloseTo(transform.x,6)
    expect(fit.z).toBeCloseTo(transform.z,6)
    expect(fit.errorMm).toBeGreaterThan(0)
    expect(move(obs[1],inverse(fit)).x).toBeCloseTo(4,6)
  })
  it('abstains for a repeated bay, scale change, reflection or unrelated site',()=>{
    expect(register(lines,obs.concat(obs.map(p=>({...p,x:p.x+7})))).state).toBe('ambiguous')
    for(const scale of [1.1,2]) expect(register(lines,obs.map(p=>({...p,x:p.x*scale,z:p.z*scale}))).state).toBe('no-match')
    expect(register(lines,obs.map(p=>({...p,x:-p.x}))).state).not.toBe('match')
    expect(register(lines,obs.slice(0,2)).state).toBe('no-match')
    expect(register(lines,obs.map(p=>({...p,views:1}))).state).toBe('no-match')
  })
  it.each([0,1.1])('abstains for a competing bay rotated by %f with one hidden corner in either order',angle=>{
    const partial=bay(0,angle,true), complete=bay(7,0)
    const walls=[...partial,...complete]
    const reversed=walls.slice().reverse().map(w=>({...w,a:w.b,b:w.a}))
    for(const input of [walls,reversed]) {
      const corners=wallCorners(input)
      expect(corners).toHaveLength(11)
      expect(register(lines,corners).state).toBe('ambiguous')
    }
  })
  it('recognizes a second viable bay when one entire wall and both its corners are missing',()=>{
    const partial=wallCorners(bay(0,1.1).slice(1)), complete=wallCorners(bay(7,0))
    const single=register(lines,partial)
    expect(single).toMatchObject({state:'match',count:4})
    expect(single.angle).toBeCloseTo(1.1,8)
    expect(register(lines,[...complete,...partial]).state).toBe('ambiguous')
    expect(register(lines,[...partial,...complete]).state).toBe('ambiguous')
  })
  it.each([4,6])('keeps a disjoint %i-corner fit with more scatter than a perfect alternative',count=>{
    // A radial displacement about the centroid leaves the optimal rigid
    // pose unchanged. Set reduced chi-square to 6, within the limit of 8.
    const visible=points.slice(-count)
    const cx=visible.reduce((s,p)=>s+p.x,0)/count, cz=visible.reduce((s,p)=>s+p.z,0)/count
    const spread=visible.reduce((s,p)=>s+(p.x-cx)**2+(p.z-cz)**2,0)
    const delta=.001*Math.sqrt(6*(2*count-3)*(varianceMm(quality)+1)/spread)
    const noisy=visible.map(({x,z})=>({...quality,x:x+delta*(x-cx),z:z+delta*(z-cz)}))
    expect(register(lines,noisy)).toMatchObject({state:'match',count})
    expect(register(lines,[...noisy,...wallCorners(bay(7,0))]).state).toBe('ambiguous')
  })
  it('retains the unique partial bay with unrelated walls and no second fit',()=>{
    const turns=wallCorners([...bay(0,1.1,true),...bay(7,0).slice(0,3)])
    expect(turns).toHaveLength(7)
    const fit=register(lines,turns)
    expect(fit).toMatchObject({state:'match',count:5})
    expect(fit.angle).toBeCloseTo(1.1,8)
    expect(fit.x).toBeCloseTo(0,8)
  })
  it('does not turn a symmetric subset of the same observed corners into a second bay',()=>{
    // A half turn fits the four rectangle corners. Only the actual heading
    // also explains the distinctive fifth point on the left.
    const shape=[[0,0],[4,0],[4,2],[0,2],[-.7,.9]]
    const plan:LayoutLine={...lines[0],pts:shape.map(([x,z])=>[x,-1,z])}
    const hits=shape.map(([x,z])=>({...move({x,z},transform),...quality}))
    const fit=register([plan],hits)
    expect(fit).toMatchObject({state:'match',count:5})
    expect(fit.angle).toBeCloseTo(transform.angle,8)
  })
  it('weights quality, including uncertainty at the end of long runs',()=>{
    expect(varianceMm({...quality,range:4,incidence:.3})).toBeGreaterThan(varianceMm(quality))
    const hard=obs.map(p=>({...p,range:4,incidence:.35,scatter:6}))
    expect(register(lines,hard).errorMm).toBeGreaterThan(register(lines,obs).errorMm)
    expect(varianceMm({...quality,scatter:NaN})).toBe(Infinity)
  })
  it('builds corners from finite AR wall segments and matches through the native bundle',async()=>{
    const s=newSession('wall')
    setFloor(s, 1)
    s.features.layout.properties.lines=lines
    const text=await phonePlan(s).text()
    const walls:WallSegment[]=obs.map((p,i)=>{const q=obs[(i+1)%obs.length];return {...quality,a:[p.x,p.z],b:[q.x,q.z]}})
    const payload=JSON.stringify({walls})
    expect(wallCorners(walls)).toHaveLength(6)
    const ctx={RetwinRegistration:{} as {validPlan:(s:string)=>boolean;recommend:typeof recommend}}
    runInNewContext(readFileSync('native/shared/generated/registration.js','utf8'),ctx)
    expect(ctx.RetwinRegistration.validPlan(text)).toBe(true)
    expect(ctx.RetwinRegistration.validPlan(await fieldReport(s).text())).toBe(false)
    const altered=JSON.parse(text)
    altered.features.layout.properties.lines[0].pts[0][0]+=1
    expect(ctx.RetwinRegistration.validPlan(JSON.stringify(altered))).toBe(false)
    delete altered.attributes.handoff
    altered.features.layout.properties.lines = lines
    expect(JSON.parse(recommend(JSON.stringify(altered),payload)).state).toBe('match')
    expect(JSON.parse(ctx.RetwinRegistration.recommend(JSON.stringify(altered),payload)).state).toBe('no-match')
    expect(JSON.parse(ctx.RetwinRegistration.recommend(text,payload))).toEqual(JSON.parse(recommend(text,payload)))
    expect(JSON.parse(recommend(text,payload)).state).toBe('match')
    expect(JSON.parse(recommend(text,'{}')).state).toBe('no-match')
  })
})
