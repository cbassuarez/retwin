/// <reference types="webxr" />
import { describe, it, expect } from 'vitest'
import { Matrix4 } from 'three'
import { XRRoom } from './xrRoom'
import { snapToRoom, fitsRoom } from './gridSnap'

const space={} as XRReferenceSpace
const eye={x:0,y:1.6,z:1}
const paths=[[{x:-.5,z:-.5},{x:.5,z:-.5},{x:.5,z:.5},{x:-.5,z:.5}]]
const grid={x:0,z:0,yaw:0}
const plane=(transform:Matrix4,extent=2)=>({
  planeSpace:transform,
  polygon:[[-extent,-extent],[extent,-extent],[extent,extent],[-extent,extent]].map(([x,z])=>({x,y:0,z}))
})
const pose=(transform:Matrix4)=>({transform:{matrix:transform.toArray()}} as unknown as XRPose)
const frame=(...planes:ReturnType<typeof plane>[])=>({detectedPlanes:new Set(planes),getPose:pose} as unknown as XRFrame)
const wall=(z:number)=>new Matrix4().makeRotationX(Math.PI/2).setPosition(0,.9,z)

describe('turning actual observed geometry into snap constraints',()=>{
  it('uses the plane pose, snaps parallel to a finite wall and rejects a newly discovered obstruction',()=>{
    const room=new XRRoom()
    const floor=plane(new Matrix4())
    const boundary=plane(wall(-.535))
    room.observe(frame(floor,boundary),space,eye,null,0,0)
    const {walls,floors}=room
    expect(walls).toHaveLength(1)
    expect(walls[0].normal.z).toBeCloseTo(1)
    const chosen=snapToRoom({target:{x:.143,z:-.01,yaw:.06},grid,paths,walls,floors})!
    expect(chosen.kind).toBe('wall')
    expect(chosen.x).toBeCloseTo(.25)
    expect(chosen.z).toBeCloseTo(.045)
    expect(chosen.yaw).toBeCloseTo(0)
    expect(fitsRoom(chosen,paths,walls,floors)).toBe(true)
    const raised=plane(new Matrix4().makeTranslation(.35,.6,.1),.08)
    room.observe(frame(floor,boundary,raised),space,eye,null,140,0)
    expect(fitsRoom(chosen,paths,room.walls,room.floors)).toBe(false)
    room.observe(frame(floor),space,eye,null,220,0)
    expect(fitsRoom(chosen,paths,room.walls,room.floors)).toBe(false)
    room.observe(frame(),space,eye,null,300,0)
    expect(room.valid).toBe(false)
  })
  it('keeps repeated wall hits on devices without a polygon API and resists an isolated hit',()=>{
    const room=new XRRoom()
    for(const time of [10,55,100]){
      room.observe({} as XRFrame,space,eye,pose(wall(-.3)),time,0)
      expect(room.walls.length).toBe(time===100?1:0)
    }
    expect(fitsRoom(grid,paths,room.walls,[])).toBe(false)
    room.observe({} as XRFrame,space,eye,null,130,0)
    expect(room.walls.length).toBe(1)
  })
})


it('requires real floor support after seeing mapped surfaces and refuses a table as the initial floor',()=>{
  const room=new XRRoom()
  const table={...plane(new Matrix4().makeTranslation(0,.7,0)),semanticLabel:'table'}
  room.observe(frame(table),space,eye,null,0,.7)
  expect(room.valid).toBe(false)
  room.observe(frame(),space,eye,null,33,.7)
  expect(room.valid).toBe(false)
  room.observe(frame(plane(new Matrix4())),space,eye,null,65,0)
  expect(room.valid).toBe(true)
})

it('excludes an entire raised tabletop from every camera position without creating wall snaps',()=>{
  const floor=plane(new Matrix4(),4)
  const table=plane(new Matrix4().makeTranslation(0,.75,0),1)
  const room=new XRRoom()
  for (const z of [0,2,-2]) {
    room.observe(frame(floor,table),space,{...eye,z},null,0,0)
    expect(room.valid).toBe(true)
    expect(room.walls).toHaveLength(1)
    expect(room.walls[0].obstacle).toHaveLength(4)
    expect(fitsRoom(grid,paths,room.walls,room.floors)).toBe(false)
    expect(snapToRoom({target:grid,grid,paths,walls:room.walls,floors:room.floors})).toBeNull()
    for (const side of [-2,2]) {
      const target={...grid,z:side}
      expect(snapToRoom({target,grid,paths,walls:room.walls,floors:room.floors})).toMatchObject({...target,kind:'grid'})
    }
  }
  room.observe(frame(floor),space,eye,null,120,0)
  expect(fitsRoom(grid,paths,room.walls,room.floors)).toBe(false)
})

it('keeps a detected cabinet side out of the wall heading candidates',()=>{
  const room=new XRRoom()
  const side={...plane(wall(0),.75),semanticLabel:'cabinet'}
  room.observe(frame(plane(new Matrix4()),side),space,eye,null,0,0)
  expect(room.walls[0].obstacle).toBeDefined()
  expect(fitsRoom(grid,paths,room.walls,room.floors)).toBe(false)
})

it('remembers repeated changes of level when only individual hits are available',()=>{
  for (const height of [.72,-.11]) {
    const room=new XRRoom()
    const hit=pose(new Matrix4().makeTranslation(.3,height,.12))
    const read=(time:number,h:XRPose|null)=>room.observe({} as XRFrame,space,eye,h,time,0)
    read(10,hit); read(42,hit); read(42,hit); read(500,null)
    expect(room.walls).toHaveLength(0)
    read(600,hit); read(640,hit)
    expect(room.walls).toHaveLength(0)
    read(680,hit); read(1700,null)
    expect(room.walls[0].obstacle).toHaveLength(4)
    expect(fitsRoom(grid,paths,room.walls,[])).toBe(false)
    const snap=snapToRoom({target:grid,grid,paths,walls:room.walls,floors:[]})
    expect(snap).toMatchObject({kind:'grid',shifted:true})
    expect(fitsRoom(snap!,paths,room.walls,[])).toBe(true)
  }
})
