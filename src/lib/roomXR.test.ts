/// <reference types="webxr" />
import { afterEach, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Vector3, type Scene, type Group } from 'three'
import { roomGuide } from './roomGuide'
import { placeXR, type XRControls } from './roomXR'
import { newSession } from './session'
import { XRTape } from './xrTape'
import { changeCameraTape } from './cameraStock'
import { measuredStock } from './tape'

// Drive the real session loop with simulated tracking events. Only the GPU
// renderer and browser XR objects are replaced. No camera accuracy implied.
const gpu = vi.hoisted(()=>({
  space:new EventTarget(),
  loop: null as ((t:number,f:XRFrame)=>void) | null,
  mesh: null as Group | null,
  presenting: false,
  dispose:vi.fn(),
}))
vi.mock('three',async importOriginal=>({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer:class {
    xr={setReferenceSpaceType:vi.fn(),setSession:vi.fn(),getReferenceSpace:()=>gpu.space,isPresenting:gpu.presenting}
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

it.each(['visibility loss','exit'])('requires both returns before measured placement and handles %s',async mode=>{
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
    const plane = {planeSpace:{},polygon:[[0,0],[3,0],[3,2]].map(([x,z])=>({x,y:0,z}))}
    const frame = {getViewerPose:()=>pose(1.5),getHitTestResults:()=>[{getPose:()=>pose(0)}],
      detectedPlanes:new Set([plane]), getPose:()=>pose(0)} as unknown as XRFrame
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
  if(mode==='exit'){
    controls.exit.onclick!({} as PointerEvent)
    const room = await run
    expect(room?.floors).toHaveLength(1)
    expect(room?.floors[0][0][0]).toBeCloseTo(3)
    expect(room?.walls).toEqual([])
    return
  }
  session.dispatchEvent(new Event('visibilitychange'))
  expect(gpu.mesh!.visible).toBe(false)
  expect(controls.accept.textContent).toBe('Set A')
  controller.abort()
  await run
})

it.each(['plane','hit only','exit','abort','lost'])('takes the spatial path from stable floor to tape, local check and tracking loss without typing or marks (%s)',async mode=>{
  const plan=newSession('wall')
  plan.features.layout.properties.lines=[
    {id:'a',label:'a',plane:'floor',source:'manual',pts:[[0,0,0],[2,0,0]]},
    {id:'b',label:'b',plane:'floor',source:'manual',pts:[[2,0,0],[2,0,1]]},
  ]
  const session=Object.assign(new EventTarget(),{
    domOverlayState:{type:'screen'},visibilityState:'visible',
    requestReferenceSpace:async()=>({}),requestHitTestSource:async()=>({cancel:vi.fn()}),
    end:async()=>session.dispatchEvent(new Event('end'))
  })
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}})
  const controls={root:Object.assign(new EventTarget(),{classList:{add:vi.fn(),remove:vi.fn()},dataset:{}}),
    reset:{},accept:{},hint:{},exit:{},spatial:{back:{},next:{},turn:{},isolate:{},floorY:0}} as unknown as XRControls
  const controller=new AbortController()
  const run=placeXR(roomGuide(plan)!,controls,controller.signal)
  await vi.waitFor(()=>expect(gpu.loop).toBeTruthy())
  const pose=(x:number,y:number,z:number)=>({views:[],transform:{position:{x,y,z},matrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]}})
  let lost=false,time=0, hit=true
  const view=new PerspectiveCamera(62,.55,.02,30)
  view.position.set(0,1.6,0)
  view.lookAt(0,0,-1)
  view.updateMatrixWorld()
  const camera={...pose(0,1.6,0),views:[{transform:{matrix:view.matrixWorld.elements},projectionMatrix:view.projectionMatrix.elements}]}
  Object.assign(controls.root,{setPointerCapture:vi.fn(),getBoundingClientRect:()=>({left:0,top:0,width:440,height:800})})
  const drag=(type:string,x:number,z:number)=>{
    const p=new Vector3(x,0,z).project(view)
    controls.root.dispatchEvent(Object.assign(new Event(type),{pointerId:1,clientX:(1+p.x)*220,clientY:(1-p.y)*400}))
  }
  const frame={session,getViewerPose:()=>lost?null:camera,getHitTestResults:()=>hit?[{getPose:()=>pose(0,0,-1)}]:[]} as unknown as XRFrame
  const tick=(n=1)=>{for(let i=0;i<n;i++)gpu.loop!(time+=33,frame)}
  const tap=(b:HTMLButtonElement)=>b.onclick!({} as PointerEvent)
  tick(14)
  expect(gpu.mesh!.visible).toBe(true)
  expect(controls.accept.textContent).toBe('Place here')
  const grid=gpu.mesh!.parent!.getObjectByName('Floor grid')!
  expect(grid.visible).toBe(true)
  const gridRotation=grid.rotation.y
  drag('pointerdown',0,-1)
  for(const [x,cell] of [[.098,0],[.19,.25],[.123,.25],[.085,0]]){
    drag('pointermove',x,-.97)
    tick(6)
    expect(gpu.mesh!.position.x).toBeCloseTo(cell,7)
    expect(gpu.mesh!.position.z).toBeCloseTo(-1,7)
    expect(gpu.mesh!.scale.toArray()).toEqual([1,1,1])
    expect(controls.accept.disabled).toBe(true)
    expect(grid.position.x).toBe(0)
  }
  drag('pointerup',.085,-.97);tick(6)
  expect(controls.accept.disabled).toBe(false)
  hit=false;tick(22)
  expect(controls.accept.disabled).toBe(true)
  expect(grid.visible).toBe(false)
  tap(controls.accept);tick(2)
  expect(controls.root.dataset.step).toBe('place')
  hit=true;tick(14)
  expect(grid.visible).toBe(true)
  expect(controls.root.dataset.snap).toBe('grid')
  tap(controls.spatial!.turn);tick()
  expect(controls.accept.disabled).toBe(true)
  tick(5)
  expect(grid.rotation.y).toBe(gridRotation)
  expect(gpu.mesh!.rotation.y).toBeCloseTo(-Math.PI/2)
  tap(controls.accept);tick(2)
  expect(controls.root.dataset.step).toBe('tape')
  expect(grid.visible).toBe(false)
  tap(controls.spatial!.next);tick()
  expect(controls.spatial!.next.disabled).toBe(true)
  const held=gpu.mesh!
  held.updateMatrixWorld()
  const poseAtLock=held.matrixWorld.clone()
  expect(changeCameraTape(controls.root,measuredStock(24))).toBe(true)
  tick()
  held.updateMatrixWorld()
  expect(held.matrixWorld.equals(poseAtLock)).toBe(true)
  expect(controls.spatial!.next.disabled).toBe(true)
  expect(controls.spatial!.back.disabled).toBe(false)
  expect(controls.accept.disabled).toBe(false)
  tap(controls.accept);tick()
  expect(controls.root.dataset.step).toBe('check')
  expect(controls.hint.textContent).toContain('by eye')
  lost=true;tick()
  expect(gpu.mesh!.visible).toBe(false)
  expect(controls.accept.disabled).toBe(true)
  expect(controls.root.dataset.step).toBe('place')
  lost=false;tick(19)
  expect(controls.accept.textContent).toBe('Place here')
  tap(controls.accept);tick(2)
  expect(controls.root.dataset.step).toBe('tape')
  if(mode==='hit only'){
    // A high return inside the lock persists after the user looks away.
    const level=frame.getHitTestResults
    Object.assign(frame,{getHitTestResults:()=>[{getPose:()=>pose(0,.7,-1)}]})
    tick(4)
    expect(controls.root.dataset.step).toBe('place')
    expect(gpu.mesh!.visible).toBe(false)
    tick(22)
    expect(controls.accept.disabled).toBe(true)
    expect(grid.position.y).toBe(0)
    Object.assign(frame,{getHitTestResults:level})
    tick(19)
    expect(controls.root.dataset.step).toBe('place')
    expect(grid.position.z).toBe(-1)
    expect(gpu.mesh!.visible).toBe(true)
    // The two runs form an L. Moving back one cell separates its diagonal
    // hull edge from the observed area. The center of the grid stays put.
    const {x,z}=gpu.mesh!.position
    expect(x).toBeCloseTo(0)
    expect(z).toBeCloseTo(-1.25)
    const job=roomGuide(plan)!
    const signed=job.runs.flatMap(r=>r.band.flatMap(side=>side.map(([u,,v])=>
      z+1+v-job.center.z-.5*(x+u-job.center.x))))
    expect(Math.max(...signed)).toBeLessThan(-.08*1.5)
    controller.abort()
    await run
    return
  }
  // A wall 50 mm beyond the centerline clears the 24 mm roll, but a
  // 140 mm roll would cross it. Reject the swap without moving anything.
  const boundary={planeSpace:{},polygon:[[-2,-1],[2,-1],[2,1],[-2,1]].map(([x,z])=>({x,y:0,z}))}
  const area={planeSpace:{},polygon:[[-4,-4],[4,-4],[4,4],[-4,4]].map(([x,z])=>({x,y:0,z}))}
  let wallZ=-1.55
  Object.assign(frame,{detectedPlanes:new Set([boundary,area]),getPose:(key:object)=>key===area.planeSpace?pose(0,0,0):
      {transform:{matrix:[1,0,0,0,0,0,1,0,0,-1,0,0,0,1,wallZ,1]}}})
  tick()
  expect(controls.root.dataset.step).toBe('tape')
  const before=held.position.clone(), bands=held.children.map(c=>c.uuid)
  expect(changeCameraTape(controls.root,measuredStock(140))).toBe(false)
  tick()
  expect(controls.root.dataset.step).toBe('tape')
  expect(held.position.equals(before)).toBe(true)
  expect(held.children.map(c=>c.uuid)).toEqual(bands)
  if(mode==='exit'||mode==='lost'||mode==='abort') {
    if(mode==='lost'){lost=true;tick()}
    if(mode==='abort')controller.abort()
    else tap(controls.exit)
    const drawing=await run
    if(mode!=='exit')expect(drawing).toBeUndefined()
    else {
      expect(drawing?.walls).toHaveLength(1)
      expect(drawing?.floors).toHaveLength(1)
      expect(drawing?.floors[0]).toHaveLength(4)
      const center=roomGuide(plan)!.center
      const corner=new Vector3(-4,0,-4).sub(held.position).applyQuaternion(held.quaternion.clone().invert())
      expect(drawing!.floors[0][0][0]).toBeCloseTo(center.x+corner.x)
      expect(drawing!.floors[0][0][1]).toBeCloseTo(center.z+corner.z)
    }
    return
  }
  // A wall through the current run must still withdraw the guide.
  wallZ=-1
  tick()
  expect(controls.root.dataset.step).toBe('place')
  expect(gpu.mesh!.visible).toBe(false)
  expect(controls.accept.disabled).toBe(true)
  controller.abort();await run
})

it.each(['tape plan','visual only'])('routes camera tray, cloud hits and tracking interruption through the XR loop (%s)', async mode=>{
  const { BufferGeometry, Float32BufferAttribute, Group, Matrix4, Points, WebGLRenderer } = await import('three')
  const { cameraNodes } = await import('../app/CameraControls')
  const plan = newSession('wall')
  plan.features.layout.properties.lines = [{id:'a',label:'a',plane:'floor',source:'manual',pts:[[-.5,0,0],[.5,0,0]]}]
  const geometry = new BufferGeometry()
    .setAttribute('position',new Float32BufferAttribute([-.25,.6,0, .25,.6,0],3))
    .setAttribute('color',new Float32BufferAttribute([1,0,0, 0,1,0],3))
  const scan = {
    object:new Group().add(new Points(geometry)),
    meta:{id:'cloud',name:'Cloud',triangles:0,visible:true,blobs:[],toKey:new Matrix4().toArray()},
  }
  // The real camera controller binds to the same controls as CameraControls.
  // Supply only DOM and renderer shape. Keep projection, picking, snapping,
  // release, tracking checks and the decision to commit in production code.
  const el = (style='')=>{
    const target = new EventTarget()
    return Object.assign(target,{
      dataset:{style},style:{setProperty:vi.fn()},setAttribute:vi.fn(),setPointerCapture:vi.fn(),
      getContext:()=>null,querySelector:()=>({getContext:()=>null}),contains:(n:unknown)=>n===target,
    })
  }
  const root = Object.assign(new EventTarget(),{
    classList:{add:vi.fn(),remove:vi.fn()},dataset:{},setPointerCapture:vi.fn(),
    getBoundingClientRect:()=>({left:0,top:0,width:440,height:800}),
    querySelector:()=>el(),querySelectorAll:()=>['splat','surface','wireframe'].map(el),
  }) as unknown as HTMLDivElement
  const nodes = cameraNodes(root), tools = nodes.spatial
  const visualBounds = mode==='visual only' ? [{x:-.5,z:0},{x:.5,z:0},{x:.5,z:.3},{x:-.5,z:.3}] : undefined
  const controls:XRControls = {...nodes,spatial:{...tools,tools,scan,floorY:0,visualBounds}}
  const session = Object.assign(new EventTarget(),{
    domOverlayState:{type:'screen'},visibilityState:'visible',
    requestReferenceSpace:async()=>({}),requestHitTestSource:async()=>({cancel:vi.fn()}),
    end:async()=>session.dispatchEvent(new Event('end')),
  })
  vi.stubGlobal('window',new EventTarget())
  vi.stubGlobal('matchMedia',()=>({matches:true}))
  vi.stubGlobal('ResizeObserver',class { observe(){} disconnect(){} })
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}})
  const proto = WebGLRenderer.prototype
  const original = Object.getPrototypeOf(proto)
  Object.setPrototypeOf(proto,{setSize:vi.fn(),forceContextLoss:vi.fn()})
  const controller = new AbortController()
  const run = placeXR(roomGuide(plan)!,controls,controller.signal)
  // Edit and roll gestures timestamp their snap with performance.now().
  // Use the same clock for gestures and XR frames, including under CPU load.
  let time=0
  const clock=vi.spyOn(performance,'now').mockImplementation(()=>time)
  try {
    await vi.waitFor(()=>expect(gpu.loop).toBeTruthy())
    const view = new PerspectiveCamera(62,.55,.02,30)
    view.position.set(0,1.6,0)
    view.lookAt(0,0,-1)
    view.updateMatrixWorld()
    const transform = {position:view.position,matrix:view.matrixWorld.elements}
    const viewer = {transform,views:[{transform,projectionMatrix:view.projectionMatrix.elements}]}
    const floor = {transform:{position:{x:0,y:0,z:-1},matrix:new Matrix4().makeTranslation(0,0,-1).elements}}
    let lost=false,hasFloor=true
    const frame = {session,getViewerPose:()=>lost?null:viewer,getHitTestResults:()=>hasFloor?[{getPose:()=>floor}]:[]} as unknown as XRFrame
    const tick = (n=1)=>{for(let i=0;i<n;i++)gpu.loop!(time+=33,frame)}
    const tap = ()=>controls.accept.onclick!({} as PointerEvent)
    const pointer = (type:string,x:number,y:number,target:EventTarget=root)=>{
      const event = Object.assign(new Event(type),{isPrimary:true,button:0,pointerId:1,clientX:x,clientY:y})
      // A tray pointerdown bubbles to the root, which captures later events.
      Object.defineProperty(event,'target',{value:target})
      root.dispatchEvent(event)
    }
    tick(16)
    expect(root.dataset.source).toBe('cloud')
    expect(root.dataset.tray).toBe('true')
    expect(gpu.mesh!.visible).toBe(false)
    expect(tools.appearance.hidden).toBe(true)
    expect(tools.tray.disabled).toBe(false)
    hasFloor=false
    tick(16)
    expect(tools.tray.disabled).toBe(true)
    expect(controls.accept.disabled).toBe(true)
    expect(gpu.mesh!.parent!.getObjectByName('Floor grid')!.visible).toBe(false)
    tap()
    hasFloor=true
    tick(2)
    expect(tools.tray.disabled).toBe(true)
    tick(14)
    expect(tools.tray.disabled).toBe(false)
    expect(root.dataset.tray).toBe('true')
    pointer('pointerdown',60,745,tools.tray)
    pointer('pointermove',70,725)
    expect(tools.lift.hidden).toBe(false)
    pointer('pointermove',220,20)
    tick()
    expect(root.dataset.blocked).toBe('true')
    expect(controls.accept.disabled).toBe(true)
    tap()
    pointer('pointerup',220,20)
    tick(8)
    expect(root.dataset.tray).toBe('true')
    expect(root.dataset.fixed).toBe('false')
    expect(gpu.mesh!.visible).toBe(false)

    pointer('pointerdown',60,745,tools.tray)
    pointer('pointermove',220,466) // Offset ray through the viewport center.
    tick(8)
    expect(root.dataset.grab).toBe('offset')
    expect(tools.loupe.hidden).toBe(false)
    expect(controls.accept.disabled).toBe(true)
    pointer('pointerup',220,466)
    tick(8)
    expect(gpu.mesh!.position.toArray()).toEqual([0,0,-1])
    expect(controls.accept.disabled).toBe(false)
    expect(tools.ring.hidden).toBe(false)
    // Out of the tray, a tap on the tile offers another model and leaves the twin in place.
    expect(root.dataset.tray).toBe('false')
    expect(tools.tray.setAttribute).toHaveBeenLastCalledWith('aria-label','Change model')
    let offered=0
    tools.tray.addEventListener('rc-model',()=>offered++)
    pointer('pointerdown',60,745,tools.tray)
    pointer('pointerup',60,745)
    tick(8)
    expect(offered).toBe(1)
    expect(gpu.mesh!.position.toArray()).toEqual([0,0,-1])
    expect(controls.accept.disabled).toBe(false)
    const poseBefore=gpu.mesh!.position.toArray()
    const replacement=measuredStock(32)
    expect(changeCameraTape(root,replacement)).toBe(!visualBounds)
    expect(gpu.mesh!.position.toArray()).toEqual(poseBefore)
    expect(controls.accept.disabled).toBe(!visualBounds)
    tick(9)
    const p = new Vector3(-.25,.6,-1).project(view)
    const x=(1+p.x)*220, y=(1-p.y)*400
    pointer('pointerdown',x,y)
    expect(root.dataset.grab).toBe('direct')
    expect(changeCameraTape(root,replacement)).toBe(false)
    pointer('pointermove',x+85,y)
    tick(6)
    expect(gpu.mesh!.position.x).toBeCloseTo(.25)
    expect(tools.loupe.hidden).toBe(true)
    pointer('pointercancel',x+85,y)
    tick(8)
    expect(gpu.mesh!.position.toArray()).toEqual([0,0,-1])
    tools.isolate.dispatchEvent(new Event('click'))
    tick()
    expect(tools.visibility.value).toBe('0')
    expect(tools.ring.hidden).toBe(false)
    pointer('pointerdown',x,y)
    expect(root.dataset.grab).toBe('offset')
    lost=true
    tick()
    pointer('pointerup',x,y)
    tap()
    expect(controls.accept.disabled).toBe(true)
    expect(root.dataset.grab).toBeUndefined()
    expect(gpu.mesh!.visible).toBe(false)
    lost=false
    tick(16)
    expect(root.dataset.tray).toBe('true')
    tap()
    tick(8)
    expect(root.dataset.fixed).toBe('false')
    expect(controls.accept.disabled).toBe(false)
    expect(controls.accept.textContent).toBe(visualBounds?'Pin preview':'Lock position')
    vi.stubGlobal('XRRigidTransform',class {})
    const anchor = {anchorSpace:{},delete:vi.fn()}
    Object.assign(frame,{createAnchor:async()=>anchor,getPose:()=>floor})
    tools.visibility.value='67'
    tools.visibility.dispatchEvent(new Event('input'))
    tap()
    tick(2)
    expect(root.dataset.step).toBe(visualBounds?'view':'tape')
    expect(root.dataset.fixed).toBe('true')
    const yellow=measuredStock(24,{color:[207,220,4]})
    expect(changeCameraTape(root,yellow)).toBe(!visualBounds)
    await Promise.resolve()
    expect(root.dataset.anchor).toBe('tracked')
    if(visualBounds){
      expect(root.dataset.evidence).toBeUndefined()
      expect(controls.accept.hidden).toBe(true)
      tap()
      tick(2)
      expect(root.dataset.step).toBe('view')
      tools.edit.onclick!({} as PointerEvent)
      tick(16)
      expect(root.dataset.step).toBe('place')
      expect(controls.accept.textContent).toBe('Pin preview')
      return
    }
    expect(root.dataset.evidence).toBe('waiting')
    tick()
    expect(root.dataset.brief).toBe('true')
    expect(tools.visibility.value).toBe('67')
    expect(tools.distance.textContent).toBe('—')
    expect(tools.verdict.textContent).toBe('Visual check only')
    expect(controls.accept.textContent).toBe('Start taping')
    const observe=vi.spyOn(XRTape.prototype,'observe')
    try {
      observe.mockReturnValueOnce({message:'Hold still with both tape edges in view.',evidence:'steady',offset:-.012})
      tick()
      expect(root.dataset.evidence).toBe('steady')
      expect(tools.distance.textContent).toMatch(/^(12 mm|0[.,]47 in)$/)
      expect(tools.verdict.textContent).toBe('Single-view estimate')
      const held=gpu.mesh!
      held.updateMatrixWorld()
      const transform=held.matrixWorld.clone()
      expect(changeCameraTape(root,replacement)).toBe(true)
      expect(root.dataset.fixed).toBe('true')
      expect(root.dataset.brief).toBe('true')
      expect(root.dataset.anchor).toBe('tracked')
      expect(anchor.delete).not.toHaveBeenCalled()
      expect(controls.accept.disabled).toBe(false)
      expect(tools.distance.textContent).toBe('—')
      expect(root.dataset.evidence).toBe('waiting')
      held.updateMatrixWorld()
      expect(held.matrixWorld.equals(transform)).toBe(true)
      observe.mockReturnValueOnce({message:'Hold still with both tape edges in view.',evidence:'multiview',offset:0})
      tick()
      expect(tools.distance.textContent).toMatch(/^Under /)
      expect(tools.verdict.textContent).toBe('Multi-view estimate')
      tick()
      expect(tools.distance.textContent).toBe('—')
      expect(root.dataset.evidence).toBe('visual')
    } finally {observe.mockRestore()}
    tap()
    expect(root.dataset.brief).toBeUndefined()
    const mesh=gpu.mesh!
    mesh.updateMatrixWorld()
    const start=mesh.matrixWorld.clone()
    const cloud=mesh.children.find(o=>o.children.some(child=>child instanceof Points))!
    expect(cloud.visible).toBe(true)
    // A complete walk around the anchor. No new center hits are required,
    // even while the camera is facing back toward the original viewpoint.
    hasFloor=false
    for(let i=0;i<=24;i++){
      const angle=Math.PI*i/12
      view.position.set(Math.sin(angle),1.6,Math.cos(angle)-1)
      view.lookAt(0,0,-1)
      view.updateMatrixWorld()
      pointer('pointerdown',220,400)
      pointer('pointermove',360,500)
      pointer('pointerup',360,500)
      tick()
      expect(root.dataset.fixed).toBe('true')
      expect(root.dataset.grab).toBeUndefined()
      expect(mesh.visible&&cloud.visible).toBe(true)
      expect(mesh.matrixWorld.equals(start)).toBe(true)
    }
    tap()
    tick(2)
    expect(root.dataset.step).toBe('check')
    expect(changeCameraTape(root,yellow)).toBe(true)
    tick()
    mesh.updateMatrixWorld()
    expect(mesh.matrixWorld.equals(start)).toBe(true)
    expect(mesh.children).toContain(cloud)
    expect(cloud.visible).toBe(true)
    expect(tools.visibility.value).toBe('67')
    expect(root.dataset.step).toBe('check')
    expect(root.dataset.fixed).toBe('true')
    expect(controls.accept.disabled).toBe(false)
    expect(anchor.delete).not.toHaveBeenCalled()
    tools.edit.onclick!({} as PointerEvent)
    expect(anchor.delete).toHaveBeenCalledOnce()
    hasFloor=true
    tick(16)
    expect(root.dataset.tray).toBe('false')
    expect(root.dataset.step).toBe('place')
    expect(root.dataset.fixed).toBe('false')
    expect(tools.visibility.value).toBe('67')
    expect(mesh.position.toArray()).toEqual([0,0,-1])
    expect(controls.accept.disabled).toBe(false)
    // An anchor from a previous lock must never attach after Edit.
    const late={anchorSpace:{},delete:vi.fn()}
    Object.assign(frame,{createAnchor:async()=>late})
    tap()
    tick()
    tools.edit.onclick!({} as PointerEvent)
    await Promise.resolve()
    expect(late.delete).toHaveBeenCalledOnce()
    expect(root.dataset.anchor).toBeUndefined()
    tick(16)
    expect(root.dataset.fixed).toBe('false')
    Object.assign(frame,{createAnchor:undefined})
    tap()
    tick(2)
    expect(root.dataset.anchor).toBe('local')
    lost=true
    tick()
    expect(root.dataset.evidence).toBeUndefined()
    expect(root.dataset.brief).toBeUndefined()
    expect(root.dataset.fixed).toBe('false')
    expect(mesh.visible).toBe(false)
  } finally {
    controller.abort()
    clock.mockRestore()
    Object.setPrototypeOf(proto,original)
    await run
  }
})

it('ignores page animation frames while the session presents, and stops without one', async () => {
  const plan = newSession('rim')
  plan.features.layout.properties.lines = [{id:'f',label:'floor',source:'manual',plane:'floor',pts:[[2,0,4],[6,0,6]]}]
  const session = Object.assign(new EventTarget(),{
    domOverlayState:{type:'screen'}, visibilityState:'visible',
    requestReferenceSpace:async()=>({}), requestHitTestSource:async()=>({cancel:vi.fn()}),
    end:async()=>{session.dispatchEvent(new Event('end'))},
  })
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}})
  vi.stubGlobal('XRRigidTransform',class {})
  const controls = {root:{classList:{add:vi.fn(),remove:vi.fn()},dataset:{}},reset:{},hint:{},accept:{},exit:{}} as unknown as XRControls
  const pose = (x:number,y:number,z:number)=>({transform:{position:{x,y,z},matrix:[1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]}})
  const frame = {getViewerPose:()=>pose(0,1.5,0), getHitTestResults:()=>[{getPose:()=>pose(0,0,0)}], getPose:()=>pose(0,0,0)} as unknown as XRFrame
  for (const presenting of [true,false]) {
    gpu.presenting = presenting
    const controller = new AbortController()
    const run = placeXR(roomGuide(plan)!, controls, controller.signal)
    await vi.waitFor(()=>expect(gpu.loop).toBeTruthy())
    let time = 0
    for (let i = 0; i < 14; i++) {
      gpu.loop!(time += 33, frame)
      gpu.loop!(time += 1, undefined as unknown as XRFrame)
      if (!presenting) break
    }
    if (presenting) {
      expect(gpu.loop).toBeTruthy()
      expect(controls.accept.disabled).toBe(false)
      controller.abort()
    }
    await run
    expect(gpu.loop).toBeNull()
  }
  gpu.presenting = false
})
