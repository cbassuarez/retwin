/// <reference types="webxr" />
import { afterEach, expect, it, vi } from 'vitest'
import { Vector3, type Scene, type Group } from 'three'
import { roomGuide } from './roomGuide'
import { placeXR, type XRControls } from './roomXR'
import { newSession } from './session'

// Drive the real session loop with simulated tracking events. Only the GPU
// renderer and browser XR objects are replaced. No camera accuracy implied.
const gpu = vi.hoisted(()=>({
  space:new EventTarget(),
  loop: null as ((t:number,f:XRFrame)=>void) | null,
  mesh: null as Group | null,
  dispose:vi.fn(),
}))
vi.mock('three',async importOriginal=>({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer:class {
    xr={setReferenceSpaceType:vi.fn(),setSession:vi.fn(),getReferenceSpace:()=>gpu.space}
    setAnimationLoop(fn:typeof gpu.loop) { gpu.loop = fn }
    render(scene:Scene) { gpu.mesh = scene.children[0] as Group }
    dispose = gpu.dispose
  }
}))
afterEach(()=>{ vi.unstubAllGlobals(); vi.clearAllMocks() })

it.each(['drift','invalid pose','replayed time','stalled stream'])(
  'withdraws a previously placed rigid guide on %s and cleans up',async fault=>{
  const plan = newSession('rim')
  plan.features.layout.properties.lines = [{id:'f',label:'floor',source:'manual',plane:'floor',pts:[[2,0,4],[6,0,6]]}]
  const cancel = vi.fn(), remove = vi.fn()
  const anchor = {anchorSpace:{},delete:remove}
  const session = Object.assign(new EventTarget(),{
    domOverlayState:{type:'screen'}, visibilityState:'visible',
    requestReferenceSpace:async()=>({}), requestHitTestSource:async()=>({cancel}),
    end:async()=>{session.dispatchEvent(new Event('end'))},
  })
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}})
  vi.stubGlobal('XRRigidTransform',class {})
  const controls = {root:{classList:{add:vi.fn(),remove:vi.fn()},dataset:{}},reset:{},hint:{},accept:{},exit:{}} as unknown as XRControls
  const controller = new AbortController()
  const run = placeXR(roomGuide(plan)!, controls, controller.signal)
  await vi.waitFor(()=>expect(gpu.loop).toBeTruthy())
  const pose = (x:number,y:number,z:number)=>({transform:{position:{x,y,z},matrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]}})
  let sample = pose(0,0,0), origin = pose(0,0,0)
  const frame = {
    getViewerPose:()=>pose(0,1.5,0),
    getHitTestResults:()=>[{getPose:()=>sample}],
    getPose:()=>origin,
    createAnchor:async()=>anchor,
  } as unknown as XRFrame
  let time=0
  const tick = (n=1)=>{for(let i=0;i<n;i++)gpu.loop!(time+=33,frame)}
  const tap = ()=>controls.accept.onclick!({} as PointerEvent)
  tick(14)
  expect(controls.accept.disabled).toBe(false)
  tap(); tick()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  sample = pose(.1,0,0)
  tick(14)
  expect(controls.accept.disabled).toBe(true)
  sample = pose(0,0,2)
  tick(14)
  expect(controls.accept.disabled).toBe(false)
  tap(); tick(2)
  expect(gpu.mesh!.visible).toBe(true)
  expect(new Vector3(1,0,0).applyQuaternion(gpu.mesh!.quaternion).z).toBeCloseTo(1)
  if (fault === 'stalled stream') {
    await run
    expect(gpu.loop).toBeNull()
  } else if (fault === 'replayed time') gpu.loop!(time,frame)
  else {
    origin = pose(fault === 'drift' ? .035 : NaN,0,0)
    tick()
  }
  expect(gpu.mesh!.visible).toBe(false)
  expect(remove).toHaveBeenCalledOnce()
  expect(controls.accept.disabled).toBe(true)
  if (gpu.loop) tick(14)
  gpu.space.dispatchEvent(new Event('reset'))
  expect(controls.accept.disabled).toBe(true)
  controller.abort()
  await run
  expect(gpu.dispose).toHaveBeenCalledOnce()
  expect(cancel).toHaveBeenCalledOnce()
  expect(gpu.loop).toBeNull()
})

it('hides the guide until both returns, rejects a transverse slip and allows a fresh attempt',async()=>{
  const sessionPlan = newSession('rim')
  sessionPlan.features.layout.properties.lines = [{id:'m',label:'marks',source:'manual',plane:'floor',
    pts:[[0,0,0],[3,0,0],[3,0,2],[0,0,2]]}]
  const plan = roomGuide(sessionPlan)!
  const session = Object.assign(new EventTarget(),{
    domOverlayState:{type:'screen'}, visibilityState:'visible', requestReferenceSpace:async()=>({}),
    requestHitTestSource:async()=>({cancel:vi.fn()}),
    end:async()=>{session.dispatchEvent(new Event('end'))},
  })
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}})
  const controls = {root:{classList:{add:vi.fn(),remove:vi.fn()},dataset:{}},reset:{},hint:{},accept:{},exit:{}} as unknown as XRControls
  const controller = new AbortController()
  const run = placeXR(plan,controls,controller.signal,true)
  await vi.waitFor(()=>expect(gpu.loop).toBeTruthy())
  let time=0
  function sight(x:number,z:number) {
    const pose = (y:number)=>({transform:{position:{x,y,z},matrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]}})
    const frame = {getViewerPose:()=>pose(1.5),getHitTestResults:()=>[{getPose:()=>pose(0)}]} as unknown as XRFrame
    const tick = ()=>gpu.loop!(time+=33,frame)
    for(let i=0;i<14;i++)tick()
    expect(gpu.mesh!.visible).toBe(false)
    expect(controls.accept.disabled).toBe(false)
    controls.accept.onclick!({} as PointerEvent)
    tick();tick()
  }
  sight(0,0);sight(3,.03);sight(0,0);sight(3,0)
  expect(gpu.mesh!.visible).toBe(false)
  expect(controls.hint.textContent).toContain('sightings of B')
  expect(controls.accept.textContent).toBe('Set A')
  sight(0,0);sight(3,0);sight(0,0);sight(3,0)
  expect(gpu.mesh!.visible).toBe(true)
  expect(gpu.mesh!.position.x).toBeCloseTo(1.5)
  expect(gpu.mesh!.position.z).toBeCloseTo(plan.center.z-plan.a.z)
  expect(controls.hint.textContent).toContain('Unanchored preview')
  session.dispatchEvent(new Event('visibilitychange'))
  expect(gpu.mesh!.visible).toBe(false)
  expect(controls.accept.textContent).toBe('Set A')
  controller.abort()
  await run
})
