import {describe,it,expect} from 'vitest'
import { cameraCenter, project } from './camera'
import { rng, v3, type Vec2 } from './linalg'
import { tagCorners } from './scene'
import { distance } from './drawing'
import { farCheck, mappedTags, floorView, checkNextView, combineViews, longest, mapIssue } from './floorMap'
import { parseSession } from './session'
import { KeyTracker } from './keying'
import { renderScene } from './render'
import { detectTags } from './vision'
import { K, scene, marks, map, frame, s, h } from '../../training/floor-fixture'
import { captureCheck,checkResult } from './checks'
import { phonePlan,fieldReport,importTransfer } from './transfer'

describe('independent floor survey',()=>{
  it('infers an arbitrary map and relative tag rotations using three views',()=>{
    const views=[-.28,0,.31].map(x=>floorView(frame(x).tags,.15,K.fx))
    const found=combineViews(views)
    for(const [i,p] of found.entries()){
      expect(p.x).toBeCloseTo(marks[i].x,6)
      expect(p.z).toBeCloseTo(marks[i].z,6)
      expect(p.angle).toBeCloseTo(marks[i].angle,6)
    }
    expect(()=>floorView(frame(0).tags.slice(0,3),.15,K.fx)).toThrow()
    expect(()=>combineViews(views.slice(0,2))).toThrow()
    expect(()=>combineViews([views[0],views[1],views[0]])).toThrow(/different view/)
    expect(()=>combineViews([views[0],views[1],{...views[2],marks:views[2].marks.slice(1)}])).toThrow(/same set/)
    expect(mapIssue(map,.00635)).toBeUndefined()
    expect(mapIssue({...map,baseline:map.baseline+.01},.00635)).toBeTruthy()
    expect(mapIssue({...map,survey:{model:1,views:1}},.00635)).toBeTruthy()
    expect(mapIssue({...map,confirmedAt:'invalid'},.00635)).toBeTruthy()
  })
  it('suggests an independent far mark in the measured coordinate frame',()=>{
    const point=farCheck([
      {id:'w', label:'wall', plane:'wall', source:'manual', pts:[[0,0,0],[50,50,0]]},
      {id:'f', label:'floor', plane:'floor', source:'manual', pts:[[0,-h,0],[6,-h,0]]},
    ],{...map,placement:{x:.5,z:1,angle:Math.PI/2}})
    expect(point).toMatchObject({label:'floor',index:1})
    expect(point!.x).toBeCloseTo(.5)
    expect(point!.z).toBeCloseTo(7)
  })
  it('requires separate camera positions even if the phone rolls far enough to move a tag across the screen',()=>{
    const first=floorView(frame(0).tags,map.size,K.fx,K)
    const rolled=frame(0).tags
    const c=Math.cos(.32),s=Math.sin(.32)
    for(const tag of rolled) tag.corners=tag.corners.map(([u,v])=>[
      K.cx+c*(u-K.cx)-s*(v-K.cy),K.cy+s*(u-K.cx)+c*(v-K.cy)
    ])
    const second=floorView(rolled,map.size,K.fx,K)
    expect(Math.abs(first.centre[0]-second.centre[0])).toBeGreaterThan(first.width)
    expect(()=>checkNextView([first],second)).toThrow(/sideways/)
    expect(()=>combineViews([first,second,floorView(frame(.3).tags,map.size,K.fx,K)])).toThrow(/sideways/)
    expect(()=>combineViews([first,first,first])).toThrow(/sideways/)
  })
  it('flags a shifted tag even when neither endpoint of the independent check moved',()=>{
    const first=floorView(frame(-.33).tags,map.size,K.fx,K)
    const {tags,pose}=frame(0)
    tags[3].corners=tagCorners(scene.tags[3]).map(([x,y,z])=>project(K,pose,[x+.02,y,z])!)
    const next=floorView(tags,map.size,K.fx,K)
    expect(longest(next.marks).span).toBeCloseTo(map.baseline,6)
    expect(()=>checkNextView([first],next)).toThrow(/55/)
    expect(()=>floorView([...tags,tags[1]],map.size,K.fx,K)).toThrow(/duplicate/)
    tags[3].id=88
    expect(()=>checkNextView([first],floorView(tags,map.size,K.fx,K))).toThrow(/same set/)
  })
  it('measures each print against the others before accepting a common scale',()=>{
    const views=[-.33,0,.33].map(x=>{
      const {pose,tags}=frame(x)
      const oversized={...scene.tags[3],size:map.size*1.03}
      tags[3].corners=tagCorners(oversized).map(p=>project(K,pose,p)!)
      return floorView(tags,map.size,K.fx,K)
    })
    expect(()=>combineViews(views)).toThrow(/size/)
  })
  it('fits noisy corners across views while keeping the print scale independent of guessed FOV',()=>{
    // 150 walks on one known layout, 0.16 px independent noise per coordinate.
    // Before the joint fit the p95 of these 450 non-origin centres was 4.87 mm.
    const g=rng(1551),errors:number[]=[]
    for(let i=0;i<150;i++){
      const views=[-.33,0,.33].map(x=>{
        const {tags}=frame(x+g.range(-.07,.07))
        for(const tag of tags) tag.corners=tag.corners.map(p=>p.map(q=>q+g.gauss()*.16) as Vec2)
        return floorView(tags,map.size,K.fx,K)
      })
      const found=combineViews(views)
      errors.push(...found.slice(1).map((m,j)=>distance(m,marks[j+1])))
      expect(Math.abs(longest(found).span-map.baseline)).toBeLessThan(.00635)
      expect(found.every(m=>m.sigma>=.002)).toBe(true)
    }
    expect(errors.sort((a,b)=>a-b)[Math.ceil(.95*errors.length)-1]).toBeLessThan(.0036)
    const offset=[-.33,0,.33].map(x=>floorView(frame(x).tags,map.size,K.fx*1.08,K))
    expect(longest(combineViews(offset)).span).toBeCloseTo(map.baseline,6)
  },15000)
  it('cold starts the live solver on a level floor with no wall seed and stops on missing evidence',()=>{
    const {tags,eye}=frame(.18)
    const empty={width:0,height:0,data:new Float32Array()}
    const tracker=new KeyTracker(K,scene)
    const res=tracker.solve(tags,empty)
    expect(res.ok).toBe(true)
    expect(res.flags).toEqual([])
    expect(res.consistency).toBeLessThan(.1)
    expect(v3.norm(v3.sub(eye,cameraCenter(res.sol!.pose)))).toBeLessThan(.00001)
    expect(tracker.solve(tags.slice(0,3),empty).ok).toBe(false)
    expect(tracker.solve(tags.concat(tags[0]),empty).ok).toBe(false)
  })
  it('detects actual marker pixels and estimates the camera from rendered views',()=>{
    const views=[-.24,0,.2].map(x=>{
      const {pose,eye}=frame(x)
      const image=renderScene(scene,K,pose,{supersample:1})
      const detections=detectTags(image.data,K.width,K.height)
      const result=new KeyTracker(K,scene).process(image)
      expect(result.ok).toBe(true)
      expect(v3.norm(v3.sub(eye,cameraCenter(result.sol!.pose)))).toBeLessThan(.02)
      return floorView(detections,map.size,K.fx,K)
    })
    const found=combineViews(views)
    expect(found.length).toBe(4)
    expect(Math.abs(longest(found).span-map.baseline)).toBeLessThan(.00635)
  },20000)
  it('keeps the design coordinates intact across placement, phone transfer and report history',async()=>{
    const twin=structuredClone(s)
    twin.features.layout.properties.lines=[{id:'l',label:'floor',source:'manual',plane:'floor',pts:[[0,-h,0],[2,-h,0]]}]
    expect(() => phonePlan(twin)).toThrow(/three camera views/)
    twin.features.site.properties.floorMap = {...map, survey:{views:3,model:1}, confirmedAt:'2026-01-01T00:00:00.000Z'}
    const copy=await importTransfer(parseSession(await phonePlan(twin).text()),[],async()=>false)
    expect(copy.features.site.properties.floorMap).toBeUndefined()
    const placement = copy.features.site.properties.floorMap = structuredClone(map)
    expect(checkResult(copy).issue).toMatch(/three camera views/)
    placement.survey = {views:3,model:1}
    expect(checkResult(copy).issue).toMatch(/independent far mark/)
    placement.confirmedAt = '2026-01-01T00:00:00.000Z'
    copy.features.camera.properties.calibrated = true
    const line=copy.features.layout.properties.lines[0]
    copy.features.checks.properties.entries=[0,.4,.8,1.2,1.6].map(x=>({...captureCheck(copy,line,{X:[x,-h,0],predicted:.002,displayed:.003}),independent:true,measured:0}))
    expect(checkResult(copy).pass).toBe(true)
    const returned=parseSession(await fieldReport(copy).text())
    expect(checkResult(returned).pass).toBe(true)
    const reconfirmed=structuredClone(copy)
    reconfirmed.features.site.properties.floorMap!.confirmedAt=new Date().toISOString()
    expect(checkResult(reconfirmed).count).toBe(0)
    const clustered=structuredClone(copy)
    clustered.features.checks.properties.entries.forEach((e,i)=>e.X[0]=i*.1)
    expect(checkResult(clustered)).toMatchObject({pass:false,points:5,coverageHint:'Check the right end of the layout.'})
    const changed=structuredClone(copy)
    changed.features.layout.properties.lines.push({...line,id:'extra'})
    expect(checkResult(changed).count).toBe(0)
    copy.features.site.properties.floorMap!.placement.angle=Math.PI/2
    expect(checkResult(copy).count).toBe(0)
    expect(line.pts).toEqual([[0,-h,0],[2,-h,0]])
    expect(mappedTags(copy.features.site.properties.floorMap!,h)[0].angle).toBeCloseTo(Math.PI/2)
  })
})
