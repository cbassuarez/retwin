import { expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { grabIntent, opacityAt, projectAnchor, aimRay } from './cameraInteraction'
import { cameraFootprint, withCameraStock } from './cameraStock'
import { newSession } from './session'
import { roomGuide } from './roomGuide'
import { fitsRoom } from './gridSnap'
import { measuredStock } from './tape'

it('keeps the selected grab stable with no ring jump and no grip through an opening',()=>{
  const origin={x:195,y:470}
  const ring=grabIntent(origin,{x:205,y:455},false,()=>true)
  expect(ring).toEqual({direct:false,relative:true,offset:{x:-10,y:15}})
  const wall=grabIntent(origin,{x:155,y:232},false,()=>true)
  expect(wall).toEqual({direct:true,relative:true,offset:{x:40,y:238}})
  const empty=grabIntent(origin,{x:155,y:232},false,()=>false)
  expect(empty).toEqual({direct:false,relative:false,offset:{x:0,y:-66}})
  expect(grabIntent(origin,origin,true,()=>true)).toEqual(empty)
})
it('uses the current optical projection for picking and hides targets behind the camera',()=>{
  const cam=new PerspectiveCamera(63,.62,.02,60)
  cam.position.set(.81,1.43,2.11)
  cam.lookAt(.15,0,-1.2)
  cam.updateMatrixWorld()
  const frame={world:cam.matrixWorld,projection:cam.projectionMatrix}
  for(const target of [new Vector3(.25,0,-1),new Vector3(.5,1,-1.5),new Vector3(-.25,0,-2)]){
    const point=projectAnchor(frame,target,420,740)!
    const ray=aimRay(frame,{x:point.x/210-1,y:1-point.y/370})
    expect(ray.ray.distanceToPoint(target)).toBeLessThan(1e-8)
  }
  expect(projectAnchor(frame,new Vector3(1,2,4),420,740)).toBeNull()
})
it('reverses a comparison at the current opacity without flashing the end state',()=>{
  const halfway=opacityAt(1,0,117.5)
  expect(halfway).toBeCloseTo(.5)
  expect(opacityAt(halfway,1,0)).toBe(halfway)
  expect(opacityAt(halfway,1,170)).toBe(1)
  expect(opacityAt(.2,.2,0)).toBe(.2)
  const samples=Array.from({length:32},(_,i)=>opacityAt(1,0,i*10))
  expect(samples.every((v,i)=>v>=0&&v<=(samples[i-1]??1))).toBe(true)
})
it('a wider roll can invalidate the exact same pose without editing the reference path',()=>{
  const session=newSession('wall')
  session.features.layout.properties.lines=[{id:'a',label:'Edge',source:'manual',plane:'floor',pts:[[-.8,0,0],[.8,0,0]]}]
  const plan=roomGuide(session)!
  const before=structuredClone(plan)
  const wider=withCameraStock(plan,measuredStock(120))!
  const wall={a:{x:-1,z:-.06},b:{x:1,z:-.06},normal:{x:0,z:1}}
  const pose={x:0,z:0,yaw:0}
  expect(fitsRoom(pose,cameraFootprint(plan),[wall],[])).toBe(true)
  expect(fitsRoom(pose,cameraFootprint(wider),[wall],[])).toBe(false)
  expect(wider.runs[0].line.pts).toEqual(plan.runs[0].line.pts)
  expect(plan).toEqual(before)
  expect(withCameraStock(plan,measuredStock(NaN))).toBeNull()
  const mixed={...plan,runs:[...plan.runs,{...plan.runs[0],width:.19}]}
  expect(withCameraStock(mixed,measuredStock(30))).toBeNull()
})
