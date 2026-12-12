import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { it, expect } from 'vitest'
import { floorPoint, rigidGesture } from './xrPlacement'
import { readLabel } from './label'
import { newSession } from './session'
import { roomGuide } from './roomGuide'
import { disposeRoom, roomMesh } from './roomMesh'

it('uses perspective floor hits and refuses rays parallel to the floor',()=>{
 const c=new PerspectiveCamera(60,.5,.01,30)
 c.position.set(1,1.5,1)
 c.updateMatrixWorld()
 expect(floorPoint({x:0,y:0},c.projectionMatrix,c.matrixWorld,0)).toBeNull()
 c.lookAt(2,0,-.5);c.updateMatrixWorld()
 const p=floorPoint({x:0,y:0},c.projectionMatrix,c.matrixWorld,0)!
 expect(p.distanceTo(new Vector3(2,0,-.5))).toBeLessThan(1e-8)
})
it('turns around the touch midpoint and ignores a simultaneous pinch',()=>{
 const start={center:{x:2,y:0,z:1},yaw:0}
 const a=[new Vector3(0,0,1),new Vector3(2,0,1)]
 const b=[new Vector3(0,0,3),new Vector3(0,0,-3)]
 const v=rigidGesture(start,a,b)
 expect(v.yaw).toBeCloseTo(Math.PI/2)
 expect(v.center.z).toBeCloseTo(-1)
 expect(v.center.x).toBeCloseTo(0)
 expect(Object.keys(v)).toEqual(['center','yaw'])
 expect(rigidGesture(start,[a[0]],[b[0]]).center.z).toBeCloseTo(3)
})
it('renders an unmarked full-scale tape model without measurement rings',()=>{
 const s=newSession('wall')
 s.features.layout.properties.lines=[{id:'line',plane:'floor',source:'manual',label:'',pts:[[0,0,0],[2,0,0]]}]
 const mesh=roomMesh(roomGuide(s)!,false)
 expect(mesh.children).toHaveLength(2)
 expect(mesh.matrix.equals(new Matrix4())).toBe(true)
 disposeRoom(mesh)
})
it('requires evidence of model, unique width and color before offering a roll',()=>{
 expect(readLabel('3M ScotchBlue original 2090 48 mm')?.id).toBe('painters-blue-48')
 expect(readLabel('Pro Gaff Black 48 mm')?.id).toBe('gaffer-black-48')
 for(const s of ['Pro Gaff 48 mm','48 mm','3M ScotchBlue 2 in','FrogTape 48mm 24mm','FrogTape ScotchBlue 24 mm','FrogTape 50 mm'])expect(readLabel(s)).toBeUndefined()
})

it('keeps the actual ink of every line and groups identical materials only',async()=>{
 const { Color, Mesh, MeshStandardMaterial }=await import('three')
 const s=newSession('wall')
 s.features.layout.properties.lines=['a','b','c'].map((id,i)=>({
   id,plane:'floor',source:'manual',label:id,pts:[[0,0,i],[2,0,i]],
   lane:{side:'center',stockId:i===1?'gaffer-black-48':'painters-blue-48'}
 }))
 const plan=roomGuide(s)!
 const mesh=roomMesh(plan,false)
 try {
   expect(mesh.children).toHaveLength(3)
   const colors=mesh.children.map(c=>{
     if(!(c instanceof Mesh) || !(c.material instanceof MeshStandardMaterial))throw Error('Unexpected floor material')
     return c.material
   })
   expect(colors[0].color.equals(colors[1].color)).toBe(false)
   for(const run of plan.runs)expect(colors.some(({color})=>color.equals(new Color('rgb('+run.color.join(',')+')')))).toBe(true)
 }finally{disposeRoom(mesh)}
})

it('puts a local copy of the source on a metric floor while the transfer omits the original mesh',async()=>{
 const {Group,Mesh,BoxGeometry,MeshBasicMaterial,Box3}=await import('three')
 const {localModel}=await import('./surveyGrid')
 const {roomUSDZ}=await import('./roomMesh')
 const {unzipSync}=await import('fflate')
 const s=newSession('wall')
 s.features.layout.properties.lines=[{id:'a',plane:'floor',source:'manual',label:'a',pts:[[-1,-1,0],[1,-1,0]]}]
 const plan=roomGuide(s)!
 const object=new Group()
 const block=new Mesh(new BoxGeometry(.5,1,.5),new MeshBasicMaterial())
 block.position.y=-.5;object.add(block)
 const meta={id:'b',name:'sample',blobs:[],visible:true,triangles:12,toKey:new Matrix4().identity().toArray()}
 const local={scan:{object,meta},floorY:-1}
 const overlay=localModel(plan,local)
 try{
   expect(overlay.children).toHaveLength(5)
   const bounds=new Box3().setFromObject(overlay.children[4])
   expect(bounds.min.y).toBeCloseTo(0)
   expect(bounds.max.y).toBeCloseTo(1)
   expect(bounds.getSize(new Vector3()).x).toBeCloseTo(.5)
   const entries=async(input?:typeof local)=>Object.keys(unzipSync(new Uint8Array(await (await roomUSDZ(plan,false,input)).arrayBuffer())))
   expect((await entries(local)).length-(await entries()).length).toBe(5)
   expect(block.position.y).toBe(-.5)
 }finally{disposeRoom(overlay);block.geometry.dispose();block.material.dispose()}
})
