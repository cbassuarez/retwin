import { t as tr } from '../i18n'
/// <reference types="webxr" />
import { ArrowHelper, BufferGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, Vector3, type Scene,type WebGLRenderer } from 'three'
import { snapToRoom, snapHull, fitsRoom, type Point, type Pose } from './gridSnap'
import { XRRoom } from './xrRoom'
import { XRGrid } from './xrGrid'
import { roomMesh,disposeRoom } from './roomMesh'
import type { RoomGuide } from './roomGuide'
import type { Hit } from './floorAim'
import { previewFrame } from './previewFrame'
import type { ScanMeta } from './session'
import { XRTape } from './xrTape'

type Node = {x:number;y:number}
type Tracked = {center:Hit;yaw:number}
export type SpatialOverlay = {
  turn:HTMLButtonElement; back:HTMLButtonElement; next:HTMLButtonElement; isolate:HTMLButtonElement
  scan?:{meta:ScanMeta;object:Group};floorY:number
}

export function floorPoint(pointer:Node, projection:Matrix4,world:Matrix4,height:number){
  const start = new Vector3().setFromMatrixPosition(world)
  const d=new Vector3(pointer.x,pointer.y,.5).applyMatrix4(projection.clone().invert()).applyMatrix4(world).sub(start).normalize()
  if(d.y>-.12)return null
  const dist=(height-start.y)/d.y
  if(!(dist>.02&&dist<=8))return null
  return start.addScaledVector(d,dist)
}

// Raw gestures feed the snap search. A gesture pose is never rendered.
export function rigidGesture(start:Tracked,a:Vector3[],b:Vector3[]):Tracked{
  if(!a.length||a.length!==b.length)return start
  const bearing=(p:Vector3[])=>Math.atan2(p[1].z-p[0].z,p[1].x-p[0].x)
  const mid=(p:Vector3[])=>p.length>1 ? p[0].clone().lerp(p[1],.5):p[0]
  const turn=a.length>1 && a[0].distanceTo(a[1])>.04 && b[0].distanceTo(b[1])>.04 ? bearing(a)-bearing(b):0
  const c=new Vector3().copy(start.center).sub(mid(a)).applyAxisAngle(new Vector3(0,1,0),turn).add(mid(b))
  return {center:{x:c.x,y:start.center.y,z:c.z},yaw:start.yaw+turn}
}

export function ghostFor(plan:RoomGuide,overlay:Pick<SpatialOverlay,'scan'|'floorY'>) {
  const ghost=new Group(), scan=overlay.scan
  if(!scan?.meta.toKey)return ghost
  const {placement}=previewFrame(scan.meta,overlay.floorY)
  placement.elements[12]-=plan.center.x;placement.elements[14]-=plan.center.z
  scan.object.updateMatrixWorld(true)
  scan.object.traverse(o=>{
    if(!(o instanceof Mesh)||!o.geometry.attributes.position)return
    const g=new BufferGeometry()
    g.setAttribute('position',o.geometry.attributes.position)
    g.setIndex(o.geometry.index)
    const mat=new MeshBasicMaterial({color:0x75b7ff,transparent:true,opacity:.19,depthWrite:false,side:DoubleSide})
    const m=new Mesh(g,mat)
    m.matrixAutoUpdate=false
    m.matrix.multiplyMatrices(placement,o.matrixWorld)
    m.renderOrder=-2
    ghost.add(m)
  })
  return ghost
}

export class Walk {
  proposal?:Tracked
  private active='place'
  private run=0
  private pointers=new Map<number,Node>()
  private matrix?:{projection:Matrix4;world:Matrix4}
  private gesture?:{original:Tracked;points:Vector3[]}
  private room=new XRRoom()
  private paths:Point[][]
  private target?:Tracked
  private basis?:Pose
  private lastSnap?:Pose
  private nextBuzz=0
  private floorY?:number
  private snapAt=0
  private path:Group
  // Separate scene sibling. Moving or rotating the twin cannot move the
  // floor texture. Hit tests establish position only, never clearance.
  private grid=new XRGrid()
  private seenAt=-Infinity
  private startedAt=0
  private reduce=typeof matchMedia!=='undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  private indicator=new ArrowHelper(new Vector3(1,0,0),new Vector3(),.15,0xffab25)
  private twin:Group
  private tape:XRTape
  private events=new AbortController()
  constructor(private plan:RoomGuide,private root:HTMLElement,private ui:SpatialOverlay,private mesh:Group, private hint:HTMLElement,
    private accept:HTMLButtonElement,session:XRSession,renderer:WebGLRenderer,scene:Scene){
    this.paths=[snapHull(plan.runs.flatMap(run=>run.band.map(edge=>edge.map(([x,,z])=>({
      x:x-plan.center.x,z:z-plan.center.z
    })))))]
    this.tape=new XRTape(session,renderer,plan)
    this.path=new Group()
    this.twin=ghostFor(plan,ui)
    mesh.add(this.path,this.twin)
    scene.add(this.grid,this.indicator);this.indicator.visible=false
    const options={signal:this.events.signal}
    root.addEventListener('pointerdown',this.pointer,options)
    root.addEventListener('pointermove',this.pointer,options)
    root.addEventListener('pointerup',this.pointer,options)
    root.addEventListener('pointercancel',this.pointer,options)
    ui.turn.onclick=()=>{if(this.target&&this.active==='place'){
      this.target={...this.target,yaw:(this.proposal??this.target).yaw-Math.PI/2}
      this.accept.disabled=true;this.gesture=undefined
    }}
    ui.back.onclick=()=>this.select(this.run-1)
    ui.next.onclick=()=>this.select(this.run+1)
    ui.isolate.onclick=()=>{this.twin.visible=!this.twin.visible;ui.isolate.textContent=this.twin.visible?tr("Tape only"):tr("Show twin")}
    this.reset()
  }
  private points(){
    const m=this.matrix
    if(!m||!this.target)return []
    const pts=[...this.pointers.values()].map(p=>floorPoint(p,m.projection,m.world,this.target!.center.y))
    return pts.every(p=>p!==null)?pts as Vector3[]:[]
  }
  private pointer=(e:PointerEvent)=>{
    if(this.active!=='place'||!this.target)return
    const type=e.type
    const start=type==='pointerdown'
    if(start){
      if(e.target!==this.root||this.pointers.size>=2)return
      this.root.setPointerCapture(e.pointerId)
    }else if(!this.pointers.has(e.pointerId))return
    const box=this.root.getBoundingClientRect()
    if(start||type==='pointermove')this.pointers.set(e.pointerId,{x:2*(e.clientX-box.left)/box.width-1,y:1-2*(e.clientY-box.top)/box.height})
    else this.pointers.delete(e.pointerId)
    const pts=this.points()
    if(type!=='pointermove'||!this.gesture){
      this.gesture=pts.length?{original:this.proposal??this.target,points:pts}:undefined
      this.accept.disabled=true
    }else if(pts.length===this.gesture.points.length){
      const proposal=rigidGesture(this.gesture.original,this.gesture.points,pts)
      if(this.matrix && new Vector3().copy(proposal.center).distanceTo(new Vector3().setFromMatrixPosition(this.matrix.world))<8){
        this.target=proposal
        this.seenAt=-Infinity
      }
    }
  }
  reset(keepRoom=false){
    this.tape.clear()
    this.seenAt=-Infinity;this.grid.reset()
    this.target=this.proposal=undefined;this.matrix=undefined
    this.lastSnap=undefined
    if(!keepRoom){this.room=new XRRoom();this.basis=undefined;this.floorY=undefined}
    delete this.root.dataset.snap
    this.pointers.clear();this.gesture=undefined
    this.active='place'
    this.root.dataset.step=this.active
    this.ui.turn.hidden=this.ui.back.hidden=this.ui.next.hidden=this.ui.isolate.hidden=true
    this.twin.visible=true;this.ui.isolate.textContent=tr("Tape only")
    this.indicator.visible=this.path.visible=false
    for(const child of this.mesh.children)if(child instanceof Mesh){child.visible=true;child.material.transparent=true;child.material.opacity=.85}
    this.accept.textContent=tr("Place here")
    this.hint.textContent=tr("Look around, then hold still over a clear floor.")
  }
  // Gesture coordinates are intent only. Only a checked snap may reach
  // the renderer or become the accepted origin of a tracked anchor.
  preview(pose:XRViewerPose,floor:XRPose|null,stable:Hit|null,time:number,frame:XRFrame,space:XRReferenceSpace){
    const m=pose.transform.matrix
    if(pose.views?.[0])this.matrix={world:new Matrix4().fromArray(pose.views[0].transform.matrix),projection:new Matrix4().fromArray(pose.views[0].projectionMatrix)}
    this.accept.disabled=true
    this.floorY??=stable?.y
    this.room.observe(frame,space,pose.transform.position,floor,time,this.floorY)
    // An elevated return is an obstruction, never a new floor origin.
    // A lower, stable plane can indicate that we started on a tabletop.
    if(stable&&this.floorY!==undefined&&Math.abs(stable.y-this.floorY)>.025){
      if(stable.y<this.floorY)this.reset()
      this.mesh.visible=false
      this.proposal=undefined
      this.seenAt=-Infinity
      this.grid.visible=false
      this.hint.textContent=tr("Floor height changed. Aim at a clear, level patch.")
      return
    }
    if(!this.target&&stable&&this.basis){
      this.target={center:{...stable},yaw:this.basis.yaw}
      this.startedAt=time
    }
    if(!this.target && stable){
      let yaw=-Math.atan2(m[2],m[0])
      const reference=this.room.walls.filter(w=>!w.obstacle).map(w=>{
        const dx=w.b.x-w.a.x,dz=w.b.z-w.a.z,length=Math.hypot(dx,dz)
        const t=Math.min(1,Math.max(0,((stable.x-w.a.x)*dx+(stable.z-w.a.z)*dz)/(length*length)))
        return {...w,length,dist:Math.hypot(w.a.x+t*dx-stable.x,w.a.z+t*dz-stable.z)}
      }).filter(w=>w.length>=.5&&w.dist<3).sort((a,b)=>a.dist-b.dist)[0]
      if(reference){
        const n=Math.atan2(reference.normal.x,reference.normal.z)
        yaw=n+Math.round((yaw-n)/(Math.PI/2))*Math.PI/2
      }
      this.target={center:{...stable},yaw}
      this.basis={x:stable.x,z:stable.z,yaw}
      this.grid.position.copy(stable)
      this.grid.rotation.y=yaw
      this.startedAt=time
    }
    if(!this.target||!this.basis||this.floorY===undefined)return
    const y=this.floorY
    const {walls,floors,valid}=this.room
    const intended={x:this.target.center.x,z:this.target.center.z,yaw:this.target.yaw}
    const snap=valid?snapToRoom({target:intended,grid:this.basis,paths:this.paths,walls,floors,previous:this.lastSnap}):null
    this.grid.visible=valid
    if(valid)this.grid.update(this.basis,floors,walls,time,stable??undefined)
    const reveal=this.reduce?1:Math.min(1,(time-this.startedAt)/300)
    for(const child of this.grid.children) if(child instanceof Mesh){
      child.userData.alpha??=child.material.opacity
      child.material.opacity=child.userData.alpha*reveal
    }
    this.ui.turn.hidden=false
    if(!snap){
      this.mesh.visible=false
      this.proposal=undefined;this.lastSnap=undefined;this.seenAt=-Infinity
      delete this.root.dataset.snap
      this.hint.textContent=tr("Scan more floor or drag to a clear space.")
      return
    }
    const previous=this.lastSnap
    const changed=!previous||Math.hypot(snap.x-previous.x,snap.z-previous.z)>.01||Math.abs(snap.yaw-previous.yaw)>.01
    if(changed){
      this.snapAt=time
      this.seenAt=-Infinity
      if(previous&&time>=this.nextBuzz){
        if(!this.reduce)navigator.vibrate?.(7)
        this.nextBuzz=time+85
      }
    }
    this.lastSnap=snap
    this.root.dataset.snap=snap.kind
    const center={x:snap.x,z:snap.z,y}
    this.proposal={center,yaw:snap.yaw}
    this.mesh.position.copy(center);this.mesh.rotation.y=snap.yaw
    this.mesh.visible=true;this.ui.isolate.hidden=!this.twin.children.length
    const p=floor?.transform.position
    if(p&&floor&&floor.transform.matrix[5]>.98&&Math.abs(p.y-y)<.02&&
       Math.hypot(p.x-center.x,p.z-center.z)<(floors.length?1.25:.45))this.seenAt=time
    const supported=time-this.seenAt<500
    this.grid.visible=supported||floors.length>0
    this.accept.disabled=this.pointers.size>0||!supported||time-this.snapAt<125
    if(!supported){
      this.hint.textContent=tr("Aim near the center of the twin to confirm the floor.")
      return
    }
    this.hint.textContent=snap.shifted?tr("Moved to a nearby clear snap. Check the fit."):
      snap.kind==='wall'?tr("Snapped to wall. Drag along the wall or turn."):
      tr("Snapped to grid. Drag or turn to the next snap.")
  }
  supported(frame:XRFrame,space:XRReferenceSpace,pose:XRViewerPose,floor:XRPose|null,time:number){
    this.room.observe(frame,space,pose.transform.position,floor,time,this.floorY)
    const {x,z}=this.mesh.position
    return this.room.valid&&fitsRoom({x,z,yaw:this.mesh.rotation.y},this.paths,this.room.walls,this.room.floors)
  }
  private select(i:number){
    this.tape.clear()
    this.run=Math.min(this.plan.runs.length-1,Math.max(0,i))
    disposeRoom(this.path);this.path.clear()
    const single=roomMesh({...this.plan,runs:[this.plan.runs[this.run]]},false)
    this.path.add(single)
    this.path.visible=true;this.indicator.visible=false
    const {back,next}=this.ui
    back.hidden=next.hidden=this.plan.runs.length===1
    back.disabled=this.run===0
    next.disabled=this.run===this.plan.runs.length-1
    this.hint.textContent=this.active==='tape'?tr("Follow the highlighted tape. Check a corner before continuing."):tr("Aim at the tape from two angles.")
    for(const child of single.children)if(child instanceof Mesh){
      child.material.transparent=true;child.material.opacity=this.active==='tape'?.94:.18
      child.material.depthTest=false
      child.renderOrder=3
    }
  }
  locked(){
    this.grid.visible=false
    this.pointers.clear()
    this.ui.turn.hidden=this.ui.isolate.hidden=true
    this.twin.visible=false
    this.active='tape';this.root.dataset.step=this.active
    for(const child of this.mesh.children)if(child instanceof Mesh)child.material.opacity=.15
    this.select(0)
    this.accept.disabled=false;this.accept.textContent=tr("Check tape")
    navigator.vibrate?.(15)
  }
  advance(){
    if(this.active==='place')return
    this.active=this.active==='tape'?'check':'tape'
    this.root.dataset.step=this.active
    this.accept.textContent=this.active==='tape'?tr("Check tape"):tr("Back to tape")
    this.select(this.run)
  }
  check(frame:XRFrame,pose:XRViewerPose){
    if(this.active!=='check')return
    this.mesh.updateMatrixWorld(true)
    this.indicator.visible=false
    const {message,point,correction}=this.tape.observe(frame,pose,this.mesh,this.run)
    this.hint.textContent=tr(message)
    if(point&&correction&&correction.length()>.001){
      const length=correction.length()
      this.indicator.position.copy(point);this.indicator.position.y+=.008
      this.indicator.setDirection(correction.clone().normalize())
      this.indicator.setLength(length,Math.min(.024,length*.45),Math.min(.018,length*.38))
      this.indicator.visible=true
    }
  }
  dispose(){
    this.events.abort()
    this.ui.turn.onclick=this.ui.back.onclick=this.ui.next.onclick=this.ui.isolate.onclick=null
    this.grid.removeFromParent();this.grid.dispose();disposeRoom(this.grid)
    this.tape.dispose();this.indicator.dispose()
  }
}
