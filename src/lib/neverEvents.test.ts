import { describe, expect, it } from 'vitest'
import { canCapture, captureCheck, checkResult, measuredCheck } from './checks'
import { FieldFrames, usableSolve } from './fieldFrames'
import { fieldTolerance, grade, physicalLimit } from './layout'
import { newSession, parseSession, setFloor, type LayoutLine } from './session'
import { fieldReport, phonePlan } from './transfer'

function job(calibrated = true) {
  const s = newSession('rim')
  setFloor(s, 1.5)
  const f = s.features
  f.camera.properties.calibrated = calibrated
  const line: LayoutLine = {id:'north', plane:'floor', source:'manual', label:'North', pts:[[0,-1.5,0],[9,-1.5,0]]}
  f.layout.properties.lines.push(line)
  const entries = f.checks.properties.entries
  const freeze = (x:number, displayed = .004) => captureCheck(s,line,{X:[x,-1.5,0], predicted:.003, displayed})
  const record = (x:number, miss = .002, displayed = .004) =>
    entries.push(measuredCheck(s,freeze(x,displayed),miss,true))
  return {s, f, line, entries, freeze, record}
}

describe('Never give an unsupported field clearance', () => {
  it('distinguishes an explicitly measured zero from a prediction or an unattested entry', () => {
    const {s,freeze,entries} = job()
    const point = freeze(0)
    expect(point).not.toHaveProperty('measured')
    expect(() => measuredCheck(s,point,0,false)).toThrow()
    for (const invalid of [NaN,Infinity,-.001]) expect(() => measuredCheck(s,point,invalid,true)).toThrow()
    entries.push(measuredCheck(s,point,0,true))
    expect(checkResult(s)).toMatchObject({count:1,points:1,pass:false})
    expect(() => measuredCheck(s,point,0,true)).toThrow()
  })

  it('refuses off-guide points and invalidates frozen points when any run or its camera changes', () => {
    const {s,f,line,freeze} = job()
    expect(() => measuredCheck(s,freeze(11),0,true)).toThrow()
    const point = freeze(0)
    f.layout.properties.lines.push({...line,id:'other'})
    expect(() => measuredCheck(s,point,0,true)).toThrow()
    const next = freeze(1)
    f.camera.properties.hfovDeg += 2
    expect(() => measuredCheck(s,next,0,true)).toThrow()
  })

  it('never lets a generous prediction, a repeat zero or a wider target mask a real miss', async () => {
    const {s,f,entries,record} = job()
    for (let i=0;i<9;i++) record(i)
    record(9,.008,.012)
    record(9,0)
    f.key.properties.tolerance = {green:.09,yellow:.1}
    expect(physicalLimit(.09)).toBeCloseTo(.00635)
    expect(grade(.0064,fieldTolerance(f.key.properties.tolerance))).not.toBe('ok')
    expect(checkResult(s)).toMatchObject({points:10,inside:10,fail:true,pass:false,overLimit:[entries[9]]})
    expect(() => phonePlan(s)).toThrow(/failed checks/)
    const report = parseSession(await fieldReport(s).text())
    expect(checkResult(report)).toMatchObject({pass:false,fail:true})
    expect(() => phonePlan(report)).toThrow()
    f.checks.properties.cycle = 'corrected'
    expect(checkResult(s)).toMatchObject({pass:false,count:0})
    expect(parseSession(await fieldReport(s).text()).features.checks.properties.entries[9].measured).toBe(.008)
  })

  it('requires calibration and explicit independent evidence even with perfect geometry', () => {
    for (const calibrated of [true,false]) {
      const {s,f,entries,record} = job(calibrated)
      for (const x of [0,2,4,6,9]) record(x)
      expect(checkResult(s).pass).toBe(calibrated)
      s.attributes.units = s.attributes.units === 'in' ? 'mm' : 'in'
      expect(checkResult(s).pass).toBe(calibrated)
      delete entries[0].independent
      expect(checkResult(s).pass).toBe(false)
      entries[0].independent = true
      f.camera.properties.calibrated = !calibrated
      expect(checkResult(s)).toMatchObject({count:0,pass:false})
    }
  })

  it('requires each guide, even when one checked guide covers the full extent', () => {
    const {s,line,f,record} = job()
    f.layout.properties.lines.push({...line,id:'south',label:'South',pts:[[0,-1.5,.2],[9,-1.5,.2]]})
    for (const x of [0,2,4,6,9]) record(x)
    expect(checkResult(s)).toMatchObject({pass:false,points:5,coverageHint:expect.stringContaining('South')})
  })

  it('flags excessive native observations while leaving even perfect AR measurements ungraded', () => {
    const {s,f} = job()
    const mark = {lineId:'north',index:0,missMm:8}
    f.site.properties.nativePlacement = {platform:'ios',x:0,z:0,angle:0,floorY:-1,method:'manual',count:0,marks:[mark]}
    expect(checkResult(s)).toMatchObject({nativeOverLimit:[mark],worstMiss:{measured:.008,limit:.00635,label:'North'},pass:false,fail:true})
    mark.missMm = 0
    expect(checkResult(s)).toMatchObject({pass:false,fail:false,count:0})
  })
})

describe('Never rely on a stale pose', () => {
  it('rechecks tracking at tap time and rejects conflicted, moving and stale views', () => {
    const view = {state:'locked', moving:false,holding:false,expiresAt:500}
    expect(canCapture('camera',view,499)).toBe(true)
    for (const invalid of [{moving:true},{holding:true},{imu:'mismatch'},{flags:['scale']},
      {rejectedTags:[2]},{recheck:()=>false},{source:'free'},{expiresAt:Infinity}])
      expect(canCapture('camera',{...view,...invalid},499)).toBe(false)
    expect(canCapture('photo',view,499)).toBe(false)
    expect(canCapture('camera',view,500)).toBe(false)
    const result = {ok:true,sol:{},flags:[],tags:[],consistency:1}
    expect(usableSolve(result,'room')).toBe(false)
    expect(usableSolve({...result,consistency:NaN})).toBe(false)
    expect(usableSolve({...result,tags:[{rejected:true}]})).toBe(false)
  })
  it('cannot revive an old solution by replaying the same media or rewinding a clock', () => {
    const gate = new FieldFrames()
    const id = gate.begin(10,200)!
    expect(gate.receive(id,199)).toBeNull()
    for (const bad of [9,10,Infinity,NaN,-1]) expect(gate.begin(bad,201)).toBeUndefined()
    expect(gate.begin(11,NaN)).toBeUndefined()
    gate.reset(true)
    expect(gate.begin(0,202)).toBeDefined()
    expect(gate.receive(id,203)).toBeUndefined()
  })
})
