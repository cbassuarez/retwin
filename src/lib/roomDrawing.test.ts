import { expect, it } from 'vitest'
import { portableDesign } from './accountPlan'
import { checkResult } from './checks'
import { drawingBounds, runSchedule } from './fieldSheet'
import { planRevision } from './lineage'
import { newSession, parseSession } from './session'
import { printedRoom, projectRoom, recordRoom, validRoom, type RoomOutline } from './roomDrawing'
import { fieldReport, phonePlan } from './transfer'

const room: RoomOutline = {
  floors: [[[-2,3],[2,3],[2,6]]],
  walls: [[[1,-1],[9,-1]]],
}

function job(){
  const s = newSession('wall','Example')
  const y = -s.features.site.properties.floorToCenter
  s.features.layout.properties.lines = [{id:'run',source:'manual',label:'Run',plane:'floor',pts:[[1,y,2],[5,y,4]]}]
  return s
}

it('inverts translation, center and a right-angle rotation without closing a floor into walls',()=>{
  const a={x:2,z:5},b={x:2,z:3},c={x:3,z:3}
  const map = projectRoom([[a,b,c]],[{a,b}],{x:-3,z:4},a,Math.PI/2)
  expect(map.floors).toEqual([[[-3,4],[-1,4],[-1,5]]])
  expect(map.walls).toEqual([[[-3,4],[-1,4]]])
  expect(drawingBounds({left:1,right:5,near:2,far:4},room)).toEqual({left:-2,right:9,near:-1,far:6})
})

it('preserves only local and report evidence with no change to plan, schedule or checks',async()=>{
  const s=job()
  const before=planRevision(s), runs=runSchedule(s), result=checkResult(s)
  recordRoom(s,room)
  expect(planRevision(s)).toBe(before)
  expect(runSchedule(s)).toEqual(runs)
  expect(checkResult(s)).toEqual(result)
  const backup=parseSession(JSON.stringify(s))
  const report=parseSession(await fieldReport(s).text())
  for(const copy of [backup,report])expect(printedRoom(copy)).toEqual({...room,revision:before})
  report.features.site.properties.roomDrawing!.floors[0][0][0]++
  expect(()=>parseSession(JSON.stringify(report))).toThrow()
  const fresh=parseSession(await phonePlan(s).text())
  for(const copy of [fresh,portableDesign(s)])expect(copy.features.site.properties.roomDrawing).toBeUndefined()
  fresh.features.site.properties.roomDrawing=s.features.site.properties.roomDrawing
  expect(()=>parseSession(JSON.stringify(fresh))).toThrow()
})

it('omits outdated and missing observations, and keeps partial observations separate',()=>{
  const s=job()
  expect(printedRoom(s)).toBeUndefined()
  recordRoom(s,{floors:[],walls:room.walls})
  expect(printedRoom(s)?.walls).toEqual(room.walls)
  recordRoom(s,{floors:room.floors,walls:[]})
  expect(printedRoom(s)?.walls).toEqual([])
  s.features.layout.properties.lines[0].pts[0][0]++
  expect(printedRoom(s)).toBeUndefined()
  recordRoom(s,{floors:[],walls:[]})
  expect(printedRoom(s)).toBeUndefined()
})

it('rejects invalid polygons, wall endpoints, coordinates, counts and total vertex budget',()=>{
  const polygon=Array.from({length:2048},(_,i)=>[Math.cos(i),Math.sin(i)])
  for(const bad of [
    null,{}, {walls:[],floors:[[[0,0],[1,1],[2,2]]]},
    {...room,walls:[[[1,1],[1,1]]]}, {...room,walls:[[[0,0],[1,2],[3,4]]]},
    {...room,walls:[[[0,0],[1001,2]]]}, {...room,walls:[[[0,0],[NaN,2]]]},
    {...room,floors:Array(65).fill(room.floors[0])}, {...room,walls:Array(193).fill(room.walls[0])},
    {...room,floors:[polygon.concat([[1,2]])]}, {...room,floors:Array(4).fill(polygon)}
  ]) expect(validRoom(bad as RoomOutline)).toBe(false)
  const s=job()
  recordRoom(s,room)
  s.features.site.properties.roomDrawing!.revision='invalid'
  expect(()=>parseSession(JSON.stringify(s))).toThrow()
})
