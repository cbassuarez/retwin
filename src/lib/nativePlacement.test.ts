import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { newSession, parseSession, setFloor } from './session'
import { phonePlan, fieldReport, importTransfer, reportSource } from './transfer'
import { checkResult } from './checks'
import { planRevision } from './lineage'
import type * as bridge from '../../native/shared/bridge'

const host={RetwinRegistration:{} as typeof bridge}
runInNewContext(readFileSync('native/shared/generated/registration.js','utf8'),host)
const api=host.RetwinRegistration
const plan=newSession('wall')
setFloor(plan, 1)
plan.features.layout.properties.lines=[{
  id:'door', label:'Door',source:'manual',plane:'floor',lane:{side:'right'},pts:[[0,-1,0],[2,-1,0]],
}]
plan.features.site.properties.measuredTapeWidth=.043
const capture={platform:'ios',method:'manual',angle:.6,x:1,z:3,floorY:-1,count:0,
  marks:[{lineId:'door',index:0,missMm:0},{lineId:'door',index:1,missMm:8.2}]}

describe('native lanes and ungraded observation return',()=>{
  for(const platform of ['ios','android']) it('round trips '+platform+' offsets, width, side and misses',async()=>{
    const text=await phonePlan(plan).text()
    const [lane]=JSON.parse(api.nativeLanes(text))
    expect(lane.side).toBe('right')
    expect(lane.band[1][0][2]).toBeCloseTo(.043)
    const ar={...capture,platform}
    const result=api.nativeReport(text,JSON.stringify(ar),api.planBinding(text))
    const returned=await importTransfer(parseSession(result),[plan],async()=>false)
    expect(returned.features.site.properties.nativePlacement).toEqual(ar)
    expect(reportSource(returned,[plan])).toMatchObject({fieldChanged:false,localChanged:false})
    expect(checkResult(returned)).toMatchObject({count:0,pass:false})
    expect(parseSession(await fieldReport(returned).text()).features.site.properties.nativePlacement).toEqual(ar)
    const bad=JSON.parse(result)
    bad.features.site.properties.nativePlacement.marks[0].missMm=1
    expect(()=>parseSession(JSON.stringify(bad))).toThrow()
  })
  it('declines mismatched points, negative misses, unknown platforms and impossible match counts',async()=>{
    const text=await phonePlan(plan).text()
    for(const change of [{marks:[{lineId:'door',index:4,missMm:1}]},{platform:'other'},
      {method:'match'},{method:'match',count:3},{angle:100},{count:2},{marks:[{lineId:'door',index:1,missMm:-2}]}]) {
      expect(api.nativeReport(text,JSON.stringify({...capture,...change}),api.planBinding(text))).toBe('')
    }
  })
  it('requires the exact issued phone plan, including origin and revision', async () => {
    const text = await phonePlan(plan).text()
    const binding = api.planBinding(text)
    const marks = [{lineId:'door',index:0,missMm:17},{lineId:'door',index:0,missMm:0}]
    const observation = JSON.stringify({...capture,marks})
    const other = JSON.parse(text)
    expect(binding).toBeTruthy()
    expect(api.nativeReport(text,observation,'')).toBe('')
    expect(api.nativeReport(await phonePlan(plan).text(),observation,binding)).toBe('')
    other.attributes.handoff.planId = 'retwin:different-office'
    expect(api.validPlan(JSON.stringify(other))).toBe(true)
    expect(api.nativeReport(JSON.stringify(other),observation,binding)).toBe('')
    const changed = JSON.parse(text)
    changed.features.layout.properties.lines[0].pts[1][0] = 4
    changed.attributes.handoff.revision = planRevision(changed)
    expect(api.validPlan(JSON.stringify(changed))).toBe(true)
    expect(api.nativeReport(JSON.stringify(changed),observation,binding)).toBe('')
    const report = parseSession(api.nativeReport(text,observation,binding))
    expect(report.attributes.handoff).toMatchObject({jobId:other.thingId,kind:'report'})
    expect(report.features.site.properties.nativePlacement?.marks).toEqual(marks)
    expect(api.validPlan(JSON.stringify(report))).toBe(false)
  })
  it('never converts native confidence or a zero miss into a passing check', async () => {
    const text = await phonePlan(plan).text()
    const payload = {...capture, pass:true, grade:'green', trust:10, errorMm:0,
      marks:[{lineId:'door',index:0,missMm:0,grade:'green'}]}
    const report = parseSession(api.nativeReport(text,JSON.stringify(payload),api.planBinding(text)))
    expect(report.features.site.properties.nativePlacement).toEqual({
      ...capture, marks:[{lineId:'door',index:0,missMm:0}]
    })
    expect(report.features.checks.properties).toEqual({entries:[], trust:1})
    expect(checkResult(report)).toMatchObject({count:0, pass:false})
  })
  it('declines unissued backups and invalid geometry even with a recomputed revision', async () => {
    const text = await phonePlan(plan).text()
    const binding = api.planBinding(text)
    const bad = [
      JSON.stringify(plan),
      await fieldReport(plan).text(),
      ...[
        (s:typeof plan) => { s.features.site.properties.floorToCenter = 1.4 },
        (s:typeof plan) => { s.features.camera.properties.calibrated = true },
        (s:typeof plan) => { s.features.layout.properties.lines.push(s.features.layout.properties.lines[0]) },
        (s:typeof plan) => { s.features.layout.properties.lines[0].pts[1] = [0,-1,0] },
        (s:typeof plan) => { s.features.layout.properties.lines[0].lane = {side:'outside'} },
        (s:typeof plan) => { s.features.layout.properties.lines[0].lane!.stockId = 'unknown' },
      ].map(edit => {
        const s = parseSession(text)
        edit(s)
        s.attributes.handoff!.revision = planRevision(s)
        return JSON.stringify(s)
      })
    ]
    for (const file of bad) {
      expect(api.planBinding(file)).toBe('')
      expect(api.validPlan(file)).toBe(false)
      expect(api.nativeLanes(file)).toBe('[]')
      expect(api.nativeReport(file,JSON.stringify(capture),binding)).toBe('')
      expect(JSON.parse(api.recommend(file,'[]')).state).toBe('no-match')
    }
  })
})

it('retains a source warning on a native handoff without transferring attachments',async()=>{
  const source=structuredClone(plan)
  source.features.twin.properties.scans.push({id:'a',name:'Sample',blobs:[{id:'local-source',name:'sample.glb',size:1,type:'model/gltf-binary'}],
    triangles:1,visible:true,reviewNote:'Check the source floor.'})
  const text=await phonePlan(source).text()
  const [lane]=JSON.parse(api.nativeLanes(text))
  expect(lane.reviewNote).toBe('Check the source floor.')
  expect(text).not.toContain('local-source')
})

const routine = 'Check the source scale and floor independently before taping.'
const mismatch = 'Source measurements disagree. Preview only.'
const missing = 'Source floor missing. Preview only.'
const custom = 'Recheck the north wall.'

it.each([
  [routine, missing, missing],
  [mismatch, missing, missing],
  [custom, mismatch, mismatch],
  ['  ', custom, custom],
  ['', '  ', undefined],
])('selects the native warning for "%s" and "%s" in either scan order', async (a, b, expected) => {
  const source = structuredClone(plan)
  const scans = source.features.twin.properties.scans
  scans.push({ id:'a', name:'North', triangles:1, visible:true, blobs:[], reviewNote:a },
    { id:'b', name:'South', triangles:1, visible:true, blobs:[], reviewNote:b })
  for (const order of [[a,b], [b,a]]) {
    const text = await phonePlan(source).text()
    const [lane] = JSON.parse(api.nativeLanes(text))
    expect(lane.reviewNote).toBe(expected)
    const report = parseSession(api.nativeReport(text, JSON.stringify(capture), api.planBinding(text)))
    expect(report.features.twin.properties.scans.map(scan => scan.reviewNote)).toEqual(order)
    scans.reverse()
  }
})
