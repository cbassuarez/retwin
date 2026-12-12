import { describe, expect, it } from 'vitest'
import { anchorShift, checkMark, fitControl, witnessIndices } from './roomControl'
import { distance, roomGuide, type FloorPoint } from './roomGuide'
import { newSession } from './session'
import type { Vec3 } from './linalg'

const hit = (x:number,z:number,y=0)=>({x,y,z})
const frame = {a:{x:0,z:0},b:{x:3,z:0},center:{x:1.5,z:.5},span:3}
const a = hit(0,0), b = hit(3,0)
const testPlan = (tall:boolean) => {
  const plan = newSession('rim')
  const pts: Vec3[] = [[2,1],[6,1],[6,1.7],[4,1.4],[2,1.6]].map(([x,z])=>tall?[z,-1,x]:[x,-1,z])
  plan.features.layout.properties.lines = [{id:'f',label:'floor',source:'manual',plane:'floor',pts}]
  return roomGuide(plan)!
}

describe('two-mark placement',()=>{
  it.each([false,true])('recovers an arbitrary rotation about an outside line, tall = %s',tall=>{
    const plan = testPlan(tall)
    const theta = 2.5, c = Math.cos(theta), s = Math.sin(theta)
    const map = ({x,z}:FloorPoint)=>hit(3+c*x+s*z,7-s*x+c*z,-1)
    const u = map(plan.a), v = map(plan.b), center = map(plan.center)
    const fit = fitControl(plan,u,v,u,v)
    expect(fit.ok).toBe(true)
    if (!fit.ok) throw Error(fit.reason)
    expect(fit.yaw).toBeCloseTo(theta)
    expect(distance(center,fit.center)).toBeLessThan(1e-10)
    expect(fit.center.y).toBeCloseTo(-1)
    expect(fit.closure).toBe(0)
    expect(fit.spanError).toBeLessThan(1e-10)
  })
  it('splits length residuals without scaling and rejects transverse, vertical and nonfinite errors',()=>{
    const fit = fitControl(frame,a,hit(3.010,0),a,hit(3.006,0))
    if (!fit.ok) throw Error(fit.reason)
    expect(fit.center.x).toBeCloseTo(1.504,8)
    expect(fit.center.z).toBeCloseTo(.5,8)
    expect(fit.closure).toBeCloseTo(.004,8)
    expect(fit.spanError).toBeCloseTo(.010,8)
    for (const bad of [hit(3,.03),hit(3,0,.02),hit(3,0,NaN),hit(Infinity,0),hit(3.013,0,.011)]) {
      expect(fitControl(frame,a,b,a,bad).ok).toBe(false)
    }
    expect(fitControl(frame,a,b,hit(.02,0),b).ok).toBe(false)
    expect(fitControl(frame,a,hit(2.98,0),a,hit(2.98,0)).ok).toBe(false)
    expect(fitControl({...frame,span:.3,b:{x:.3,z:0}},a,hit(.3,0),a,hit(.3,0)).ok).toBe(false)
  })
  it('tests all four A–B pairings even if the return gaps and mean span are good',()=>{
    for (const sign of [1,-1]) for (const swap of [true,false]) {
      const u = hit(-.009,0), v = hit(3.009,0)
      const pair = sign===1 ? [u,a] : [a,u]
      expect(fitControl(frame,pair[0],swap?v:b,pair[1],swap?b:v).ok).toBe(false)
    }
  })
  it('counts motion at the far end of the drawing when the near end stays put',()=>{
    const angle = .004
    expect(anchorShift({width:6,depth:0},hit(0,-3),a,a,angle,Math.PI/2)).toBeCloseTo(12*Math.sin(angle/2),8)
  })
})

describe('independent physical checks',()=>{
  it.each([false,true])('converts physical radii to a signed correction for both spots, tall = %s', tall=>{
    const plan = testPlan(tall), spots = witnessIndices(plan)
    expect(spots.length).toBe(2)
    for (const index of spots) {
      const target = plan.corners[index]
      const measured = {x:target.x+.012,z:target.z-.009}
      const end = {x:plan.b.x+(tall?0:.002),z:plan.b.z+(tall?.002:0)}
      const fromA = distance(plan.a,measured), fromB = distance(end,measured)
      const result = checkMark(plan,target,plan.span+.002,fromA,fromB,tall?measured.x>plan.a.x:measured.z>plan.a.z)
      if (!result.ok) throw Error(result.reason)
      expect(result.dx).toBeCloseTo(-.012,7)
      expect(result.dz).toBeCloseTo(.009,7)
      expect(result.error).toBeCloseTo(.015,7)
      for (const [ab,ra,rb] of [[4.007,fromA,fromB],[4,.2,.5],[4,1,3],[4,1,3.001],[4,NaN,3],[4,0,4]])
        expect(checkMark(plan,target,ab,ra,rb,true).ok).toBe(false)
    }
  })
  it('does not offer a two-distance check for a straight run',()=>{
    const plan = testPlan(false)
    expect(witnessIndices({...plan,corners:[{...plan.a},{...plan.b}]})).toEqual([])
  })
})
