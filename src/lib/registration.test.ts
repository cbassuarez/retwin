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
