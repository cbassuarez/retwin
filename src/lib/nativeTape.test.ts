import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import type * as bridge from '../../native/shared/bridge'
import { checkResult } from './checks'
import { runSchedule } from './fieldSheet'
import { planRevision } from './lineage'
import { newSession, parseSession, setFloor, setStock } from './session'
import { catalogue, tapeModels } from './tapeCatalogue'
import { laneGeometry, measureRoll, stockById } from './tape'
import { importTransfer, phonePlan, reportSource } from './transfer'

// Run the package delivered to JavaScriptCore and Android WebView without
// browser globals, structuredClone or a network connection.
const context = { RetwinRegistration:{} as typeof bridge }
runInNewContext(readFileSync('native/shared/generated/registration.js','utf8'),context)
const api = context.RetwinRegistration
const changed = 'gaffer-fluorescent-yellow-48'
const observation = { platform:'ios', x:1.025, z:-3.75, angle:Math.PI/2,
  floorY:-1.2, method:'manual', count:0, marks:[{lineId:'inside',index:1,missMm:7.6}] }

function job() {
  const s = newSession('wall')
  s.attributes.units = 'in'
  setFloor(s,1.2)
  setStock(s,measureRoll(stockById('painters-blue-24'),.02386))
  s.features.twin.properties.scans.push({id:'scan',name:'Exhibit',visible:true,blobs:[],triangles:12,
    reviewNote:'Check the source floor.'})
  s.features.layout.properties.lines = [
    { id:'inside', label:'Left', plane:'floor', source:'manual', lane:{side:'inside',stockId:'measured'},
      pts:[[0,-1.2,0],[2,-1.2,0],[2,-1.2,1],[0,-1.2,1],[0,-1.2,0]] },
    { id:'edge',label:'Edge',plane:'floor',source:'manual',lane:{side:'right'},pts:[[0,-1.2,2],[2,-1.2,2]] },
  ]
  return s
}

describe('locked field rolls',()=>{
  it('supplies the original caliper value and every catalog variant grouped by model',async()=>{
    const text = await phonePlan(job()).text()
    const {units,options} = JSON.parse(api.nativeTapeOptions(text))
    expect(units).toBe('in')
    expect(options[0]).toMatchObject({id:'',model:'original',width:.02386,brand:'3M',name:'ScotchBlue Original 2090'})
    expect(options.slice(1).map((o:{id:string})=>o.id)).toEqual(catalogue.map(o=>o.id))
    for (const model of tapeModels) {
      const rolls = options.filter((o:{model:string})=>o.model===model.id)
      for (const width of model.widths) {
        const choices = rolls.filter((o:{width:number})=>o.width===width/1000)
        expect(choices.filter((o:{preferred:boolean})=>o.preferred)).toHaveLength(1)
      }
    }
    for (const roll of options.slice(1)) {
      const [first] = JSON.parse(api.nativeLanes(text,roll.id))
      expect(first.color).toEqual(roll.color)
      expect(first.width).toBe(roll.width)
    }
  })

  it.each(['ios','android'])('round-trips the actual roll and issued revision on %s',async platform=>{
    const original = job()
    const text = await phonePlan(original).text()
    const issued = parseSession(text)
    const binding = api.planBinding(text)
    const before = JSON.parse(api.nativeLanes(text))
    const after = JSON.parse(api.nativeLanes(text,changed))
    expect(after[0].baseline).toEqual(before[0].baseline)
    expect(after[0].reviewNote).toBe('Check the source floor.')
    expect(after[0].band).not.toEqual(before[0].band)
    for (const [i,lane] of after.entries()) {
      const {id,pts,side} = before[i]
      expect(lane).toMatchObject({id,pts,side,width:.048,color:stockById(changed).color})
      expect(lane.band).toEqual(laneGeometry(pts,'floor',side,.048).band)
    }
    const room = {floors:[[[0,0],[2,0],[2,2]]],walls:[[[1,2],[2,2]]]}
    const capture = {...observation,platform,room}
    expect(api.nativeReport(text,JSON.stringify({...capture,room:{...room,walls:[[[1,2]]]}}),binding,changed)).toBe('')
    const reportText = api.nativeReport(text,JSON.stringify(capture),binding,changed)
    const report = await importTransfer(parseSession(reportText),[original],async()=>false)
    expect(report.attributes.handoff).toMatchObject({jobId:issued.thingId,revision:planRevision(original),
      reportRevision:after[0].reportRevision})
    expect(report.features.site.properties.roomDrawing).toEqual({...room,revision:after[0].reportRevision})
    const altered = structuredClone(report)
    altered.features.site.properties.roomDrawing!.walls[0][0][0] += .01
    expect(()=>parseSession(JSON.stringify(altered))).toThrow()
    expect(reportSource(report,[original])).toMatchObject({localChanged:false,fieldChanged:true})
    expect(report.features.key).toEqual(issued.features.key)
    expect(report.features.tagMap).toEqual(issued.features.tagMap)
    expect(report.features.site.properties).toMatchObject({nativePlacement:{...observation,platform},tapeStockId:changed,tapeWidth:.048})
    expect(report.features.site.properties.measuredTapeWidth).toBeUndefined()
    expect(report.features.layout.properties.lines[0].lane?.stockId).toBe(changed)
    expect(runSchedule(report).map(line=>line.width)).toEqual([.048,.048])
    expect(checkResult(report)).toMatchObject({pass:false,fail:true,count:0})
    expect(api.nativeLanes(text,'')).toBe(JSON.stringify(before))
    const restored = parseSession(api.nativeReport(text,JSON.stringify(capture),binding,''))
    expect(restored.features.site.properties.measuredTapeWidth).toBe(.02386)
    expect(reportSource(restored,[original]).fieldChanged).toBe(false)
    expect(api.planBinding(text)).toBe(binding)
  })

  it.each(['ios','android'])('preserves per-reading rolls, the original caliper width and all misses on %s', async platform=>{
    const original = job()
    const text = await phonePlan(original).text()
    const binding = api.planBinding(text)
    const marks = [
      {lineId:'inside',index:1,missMm:1.25,rollId:''},
      {lineId:'inside',index:1,missMm:2.5,rollId:changed},
      {lineId:'inside',index:1,missMm:7.6,rollId:''},
      {lineId:'inside',index:1,missMm:0,rollId:changed},
    ]
    const observationText = JSON.stringify({...observation,platform,marks})
    const expected = marks.map(m=>({...m,tapeStockId:m.rollId || 'measured',tapeWidth:m.rollId ? .048 : .02386}))
    for (const current of [changed,'']) {
      const report = await importTransfer(parseSession(api.nativeReport(text,observationText,binding,current)),[original],async()=>false)
      expect(report.features.site.properties.nativePlacement).toEqual({...observation,platform,marks:expected})
      expect(checkResult(report)).toMatchObject({pass:false,fail:true,count:0})
      expect(checkResult(report).nativeOverLimit.map(m=>m.missMm)).toEqual([7.6])
      expect(report.features.site.properties.nativePlacement?.marks.map(m=>m.missMm)).toEqual([1.25,2.5,7.6,0])
      expect(parseSession(JSON.stringify(report)).features.site.properties.nativePlacement?.marks).toEqual(expected)
    }
    // Roll metadata comes from the issued plan/catalogue, never from a client label.
    const fake = {...marks[0],tapeStockId:'painters-blue-48',tapeWidth:.048}
    const normal = parseSession(api.nativeReport(text,JSON.stringify({...observation,platform,marks:[fake]}),binding,changed))
    expect(normal.features.site.properties.nativePlacement?.marks[0]).toEqual(expected[0])
    for (const rollId of ['missing','measured','__proto__',null,1]) {
      expect(api.nativeReport(text,JSON.stringify({...observation,marks:[{...marks[0],rollId}]}),binding,changed)).toBe('')
    }
  })

  it('retains a legacy default roll whose stock ID was implicit', async()=>{
    const original = newSession('wall')
    setFloor(original,1.2)
    original.features.layout.properties.lines = job().features.layout.properties.lines
    const site = original.features.site.properties
    delete site.tapeStockId
    delete site.customStock
    site.tapeWidth = .048
    site.measuredTapeWidth = .0475
    delete original.features.layout.properties.lines[0].lane!.stockId
    const text = await phonePlan(original).text()
    const marks = [{lineId:'inside',index:1,missMm:1.25,rollId:''}]
    const report = parseSession(api.nativeReport(text,JSON.stringify({...observation,marks}),api.planBinding(text),changed))
    expect(report.features.site.properties.nativePlacement?.marks).toEqual([
      {...marks[0],tapeStockId:'painters-blue-48',tapeWidth:.0475},
    ])
  })

  it('cannot replace a mixed layout, invent a variant or rebind a different job', async()=>{
    const s = job()
    const text = await phonePlan(s).text()
    const capture = JSON.stringify(observation)
    for (const id of ['missing','measured','__proto__','floor-purple-1in']) {
      expect(api.nativeLanes(text,id)).toBe('[]')
      expect(api.nativeReport(text,capture,api.planBinding(text),id)).toBe('')
    }
    expect(api.nativeReport(await phonePlan(s).text(),capture,api.planBinding(text),changed)).toBe('')
    s.features.layout.properties.lines[1].lane!.stockId = 'gaffer-black-24'
    const mixed = await phonePlan(s).text()
    expect(JSON.parse(api.nativeTapeOptions(mixed)).options).toEqual([])
    expect(JSON.parse(api.nativeLanes(mixed))).toHaveLength(2)
    expect(api.nativeLanes(mixed,changed)).toBe('[]')
    expect(api.nativeReport(mixed,capture,api.planBinding(mixed),changed)).toBe('')
    expect(JSON.parse(api.nativeTapeOptions('invalid')).options).toEqual([])
  })
})
