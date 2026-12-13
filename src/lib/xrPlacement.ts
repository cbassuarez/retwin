import { t as tr, displayMeasure } from '../i18n'
import { measure, regionalUnits, type Units } from './units'
/// <reference types="webxr" />
import { ArrowHelper, GreaterDepth, Group, Matrix4, Mesh, Vector3, type Scene,type WebGLRenderer } from 'three'
import { snapToRoom, fitsRoom, type Point, type Pose } from './gridSnap'
import { projectRoom } from './roomDrawing'
import { XRRoom } from './xrRoom'
import { XRGrid } from './xrGrid'
import { roomMesh,disposeRoom } from './roomMesh'
import type { RoomGuide } from './roomGuide'
import type { Hit } from './floorAim'
import { cameraFootprint, registerCameraTape, withCameraStock } from './cameraStock'
import { cameraTwin } from './cameraTwin'
import { CameraInteraction, type CameraTools, type ViewFrame } from './cameraInteraction'
import type { ScanMeta } from './session'
import { blueprint, SplatContrast } from './splatContrast'
import { XRSplat } from './xrSplat'
import { XRTape, type Check } from './xrTape'

type Node = {x:number;y:number}
type Tracked = {center:Hit;yaw:number}
export type SpatialOverlay = {
  turn:HTMLButtonElement; back:HTMLButtonElement; next:HTMLButtonElement; isolate:HTMLButtonElement
  scan?:{meta:ScanMeta;object:Group};floorY:number
  tools?:CameraTools
  visualBounds?:Point[]
}

export function floorPoint(pointer:Node, projection:Matrix4,world:Matrix4,height:number,maxDistance=8){
  const start = new Vector3().setFromMatrixPosition(world)
  const d=new Vector3(pointer.x,pointer.y,.5).applyMatrix4(projection.clone().invert()).applyMatrix4(world).sub(start).normalize()
  if(d.y>-.12)return null
  const dist=(height-start.y)/d.y
  if(!(dist>.02&&dist<=maxDistance))return null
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

export class Walk {
  proposal?:Tracked
  private active='place'
  private units:Units
  private brief=false
  private readingKey=''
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
  private floorSeenAt=-Infinity
  private startedAt=0
  private motion=typeof matchMedia==='undefined'?undefined:matchMedia('(prefers-reduced-motion: reduce)')
  private get reduce(){return !!this.motion?.matches}
  private indicator=new ArrowHelper(new Vector3(1,0,0),new Vector3(),.15,0xffab25)
  private twin:ReturnType<typeof cameraTwin>
  private splat?:XRSplat
  private studioContrast = new SplatContrast()
  private tape?:XRTape
  private input?:CameraInteraction
  private inTray=false
  private rejected=false
  private dropped=false
  private saved?:{target:Tracked;tray:boolean}
  private ready=false
  private simulated=false
  private studioDistance=8
  private message(value:string){if(this.hint.textContent!==value)this.hint.textContent=value}
  // The camera's center glyph asks for more scanning: no floor yet, or not enough clear floor for the plan.
  private scanning(need?:'floor'|'more'){
    if(!need)delete this.root.dataset.scan
    else if(this.root.dataset.scan!==need)this.root.dataset.scan=need
  }
  private action(value:string){if(this.accept.textContent!==value)this.accept.textContent=value}
  private rollback(){
    if(this.saved){
      this.target=this.saved.target
      this.inTray=this.saved.tray
    }
    this.saved=undefined
    this.dropped=this.rejected=false
    this.seenAt=-Infinity
    this.accept.disabled=true
  }
  private move(aim:Tracked){
    this.target=aim
    this.inTray=this.rejected=false
    this.seenAt=-Infinity
    this.accept.disabled=true
  }
  pick(){
    if(this.active!=='place'||!this.ready||!this.target||this.input?.dragging)return
    this.move(this.proposal??this.target)
    this.saved=undefined
  }
  get tray(){return this.inTray}
  tick(){this.input?.tick()}
  needsFrame(time:number){
    return !!this.input?.animating||time-this.snapAt<160||time-this.startedAt<310
  }
  magnify(canvas:HTMLCanvasElement){
    this.input?.magnify(canvas,!this.simulated,this.basis,this.proposal)
  }

  private events=new AbortController()
  constructor(private plan:RoomGuide,private root:HTMLElement,private ui:SpatialOverlay,private mesh:Group, private hint:HTMLElement,
    private accept:HTMLButtonElement,session:XRSession|undefined,renderer:WebGLRenderer,scene:Scene){
    this.units=root.dataset.units==='mm'||root.dataset.units==='in'?root.dataset.units:regionalUnits()
    this.paths=ui.visualBounds?[ui.visualBounds]:cameraFootprint(plan)
    // Only this walk owns the replaceable list of bands. Caller, session and
    // baseline remain immutable. Every change keeps the same center and yaw.
    this.plan={...plan}
    registerCameraTape(root,stock=>{
      const locked=this.active==='tape'||this.active==='check'
      if((!locked&&this.active!=='place')||this.input?.dragging||this.dropped||this.rejected||ui.visualBounds||
        !this.room.valid||(!this.inTray&&(!this.proposal||!this.mesh.visible)))return false
      const next=withCameraStock(this.plan,stock)
      if(!next)return false
      const paths=cameraFootprint(next)
      if(locked){
        // The tracked anchor can differ slightly from the original proposal.
        // Test the wider band here, without asking the solver to move the twin.
        const {x,z}=mesh.position
        if(!fitsRoom({x,z,yaw:mesh.rotation.y},paths,this.room.walls,this.room.floors))return false
      }else if(!this.inTray&&this.proposal){
        const pose={x:this.proposal.center.x,z:this.proposal.center.z,yaw:this.proposal.yaw}
        if(!this.basis||!fitsRoom(pose,paths,this.room.walls,this.room.floors))return false
        const winner=snapToRoom({target:pose,paths,grid:this.basis,walls:this.room.walls,floors:this.room.floors,previous:this.lastSnap})
        if(!winner||Math.hypot(winner.x-pose.x,winner.z-pose.z)>1e-6||Math.abs(winner.yaw-pose.yaw)>1e-6)return false
        this.target=this.proposal
      }
      const fresh=roomMesh(next,false)
      const old=new Group()
      old.add(...mesh.children.filter(c=>c instanceof Mesh))
      disposeRoom(old)
      mesh.add(...fresh.children)
      this.plan.runs=next.runs
      this.styleTape()
      this.paths=paths
      if(locked){
        // Keep the run, observation mode and lock. Offsets sampled against the
        // previous band cannot be applied to the replacement.
        this.select(this.run)
      }else{
        this.tape?.clear()
        this.seenAt=-Infinity
        this.accept.disabled=true
        this.snapAt=performance.now()
      }
      root.dispatchEvent(new Event('retwin-tape'))
      return true
    },this.events.signal)
    if(session&&!ui.visualBounds)this.tape=new XRTape(session,renderer,this.plan)
    this.simulated=!session
    this.path=new Group()
    this.twin=cameraTwin(plan,ui)
    if(ui.tools)this.input=new CameraInteraction(root,ui.tools,this.twin,{
      current:()=>this.active==='place'&&this.ready?(this.proposal??this.target):undefined,
      begin:()=>{
        if(this.target)this.saved={target:this.proposal??this.target,tray:this.inTray}
        this.accept.disabled=true
      },
      pick:()=>this.pick(),place:aim=>this.move(aim),
      floor:p=>this.matrix&&this.floorY!==undefined?floorPoint(p,this.matrix.projection,this.matrix.world,this.floorY,this.studioDistance):null,
      cancel:()=>this.rollback(),release:()=>{this.dropped=true},
      reject:()=>{this.rejected=true;this.accept.disabled=true},
    })
    if(session && this.twin.source!=='empty')this.splat=new XRSplat(session,renderer)
    mesh.add(this.path,this.twin.group)
    scene.add(this.grid,this.indicator);this.indicator.visible=false
    const options={signal:this.events.signal}
    if(!this.input){
      root.addEventListener('pointerdown',this.pointer,options)
      root.addEventListener('pointermove',this.pointer,options)
      root.addEventListener('pointerup',this.pointer,options)
      root.addEventListener('pointercancel',this.pointer,options)
    }
    ui.turn.onclick=()=>{if(this.target&&this.active==='place'&&!this.inTray&&!this.input?.dragging){
      this.saved={target:this.proposal??this.target,tray:false}
      this.dropped=true
      this.target={...this.target,yaw:(this.proposal??this.target).yaw-Math.PI/2}
      this.accept.disabled=true;this.gesture=undefined
    }}
    ui.back.onclick=()=>this.select(this.run-1)
    ui.next.onclick=()=>this.select(this.run+1)
    if(!this.input)ui.isolate.onclick=()=>{this.twin.group.visible=!this.twin.group.visible;ui.isolate.textContent=this.twin.group.visible?tr("Tape only"):tr("Show twin")}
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
  /** Real-world depth is in the depth buffer (xrDepth.ts): real objects hide the tape. */
  occluded=false
  private layerTape(child:Mesh, order:number){
    if(Array.isArray(child.material))return
    const face=child.material
    const masked=this.twin.hasMask||this.occluded
    face.depthTest=masked
    face.depthWrite=false
    child.renderOrder=order
    if(!masked||child.children.length)return
    // Keep a faint outline at occluded pixels. The unobstructed tape stays
    // full strength and the entire run returns as the twin fades away.
    const ghost=face.clone()
    ghost.depthFunc=GreaterDepth
    const behind=new Mesh(child.geometry,ghost)
    behind.renderOrder=order
    behind.onBeforeRender=()=>{ghost.opacity=face.opacity*(1-.78*(this.occluded?1:this.twin.occlusion))}
    child.add(behind)
  }
  private styleTape(){
    for(const child of this.mesh.children)if(child instanceof Mesh){
      child.visible=true
      child.material.transparent=true
      child.material.opacity=this.active==='place'?.98:.15
      this.layerTape(child,4)
    }
  }
  reset(keepRoom=false){
    this.splat?.reset()
    this.studioContrast=new SplatContrast()
    this.twin.tint(blueprint)
    this.input?.reset()
    this.brief=false
    this.readingKey=''
    delete this.root.dataset.brief
    delete this.root.dataset.evidence
    this.ready=this.dropped=this.rejected=false
    this.saved=undefined
    this.inTray=!!this.input&&this.twin.source!=='empty'
    this.input?.update(undefined,undefined,tr("Finding floor"),false,this.inTray)
    this.scanning('floor')
    this.tape?.clear()
    this.floorSeenAt=this.seenAt=-Infinity;this.grid.reset()
    this.target=this.proposal=undefined;this.matrix=undefined
    this.lastSnap=undefined
    if(!keepRoom){this.room=new XRRoom();this.basis=undefined;this.floorY=undefined}
    delete this.root.dataset.snap
    this.pointers.clear();this.gesture=undefined
    this.active='place'
    this.accept.hidden=false
    this.root.dataset.step=this.active
    this.ui.turn.hidden=this.ui.back.hidden=this.ui.next.hidden=this.ui.isolate.hidden=true
    this.twin.group.visible=true;if(!this.input)this.ui.isolate.textContent=tr("Tape only")
    this.indicator.visible=this.path.visible=false
    this.styleTape()
    this.action(this.inTray?tr("Preview on grid"):this.input?tr("Lock position"):tr("Place here"))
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
      this.ready=false
      this.input?.update(undefined,undefined,tr("Finding floor"),true,this.inTray)
      this.scanning('floor')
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
    this.propose(time,floor?.transform.position,floor?.transform.matrix[5],stable)
    if(this.mesh.visible)this.splat?.observe(time,pose,this.twin)
  }

  // A studio frame has no tracking or camera evidence. It exercises the same
  // controller and snap solver without manufacturing XR hits or measurements.
  studio(view:ViewFrame,time:number,halfWidth:number,depth:number){
    this.matrix=view
    this.studioDistance=Math.max(8,halfWidth*4)
    if(this.active!=='place')return
    if(!this.basis){
      this.floorY=0
      this.target={center:{x:0,y:0,z:0},yaw:0}
      this.basis={x:0,z:0,yaw:0}
      this.room.floors=[[{x:-halfWidth,z:-depth},{x:halfWidth,z:-depth},{x:halfWidth,z:depth},{x:-halfWidth,z:depth}]]
      this.room.walls=[
        {a:{x:-halfWidth,z:-depth},b:{x:halfWidth,z:-depth},normal:{x:0,z:1}},
        {a:{x:-halfWidth,z:-depth},b:{x:-halfWidth,z:depth},normal:{x:1,z:0}},
      ]
      this.startedAt=time
    }
    this.propose(time,undefined,undefined,null)
  }
  studioInk(view:ViewFrame,score:(uv:number[])=>number|undefined){
    if(!this.simulated||!this.mesh.visible)return
    const uv=this.twin.backdrop(view.projection.clone().multiply(view.world.clone().invert()))
    if(uv.length)this.twin.tint(this.studioContrast.choose(score(uv),false))
  }
  private propose(time:number,p:Hit|undefined,up:number|undefined,stable:Hit|null){
    this.accept.disabled=true
    if(!this.target||!this.basis||this.floorY===undefined)return
    this.ready=this.room.valid

    const y=this.floorY
    const {walls,floors,valid}=this.room
    // A device with only hit tests has no persistent floor polygon. Retire
    // the last hit after a brief dropout, including while the tray is open.
    // Require the same stable observation as initial acquisition to resume.
    if(this.input&&!this.simulated&&!floors.length){
      const level=p&&up!==undefined&&up>=.98&&Math.abs(p.y-y)<.02
      if(level&&(stable||time-this.floorSeenAt<500))this.floorSeenAt=time
      if(time-this.floorSeenAt>=500){
        this.input.interrupt()
        if(this.dropped)this.rollback()
        this.ready=this.mesh.visible=this.grid.visible=false
        this.proposal=undefined
        this.seenAt=-Infinity
        delete this.root.dataset.snap
        this.input.update(undefined,undefined,tr("Finding floor"),true,this.inTray)
        this.scanning('floor')
        this.message(tr("Look around, then hold still over a clear floor."))
        return
      }
    }
    const intended={x:this.target.center.x,z:this.target.center.z,yaw:this.target.yaw}
    const candidate=valid&&!this.rejected?snapToRoom({target:intended,grid:this.basis,paths:this.paths,walls,floors,previous:this.lastSnap}):null
    const snap=candidate&&(!this.input||Math.hypot(candidate.x-intended.x,candidate.z-intended.z)<=.4)?candidate:null
    if(this.dropped){
      if(!snap){
        this.rollback()
        this.proposal=undefined
        this.mesh.visible=false
        this.input?.update(undefined,undefined,tr("No clear snap"),true,this.inTray)
        this.scanning('more')
        this.snapAt=time
        return
      }
      this.dropped=false
      this.saved=undefined
    }
    this.grid.visible=valid
    if(valid)this.grid.update(this.basis,floors,walls,time,stable??undefined)
    const reveal=this.reduce?1:Math.min(1,(time-this.startedAt)/300)
    for(const child of this.grid.children) if(child instanceof Mesh){
      child.userData.alpha??=child.material.opacity
      child.material.opacity=child.userData.alpha*reveal
    }
    const hasTwin=this.twin.source!=='empty'
    const tray=this.inTray||!!this.input?.lifting
    this.ui.turn.hidden=tray
    this.ui.isolate.hidden=tray||!hasTwin
    if(this.ui.tools){
      this.ui.tools.visibility.disabled=!!this.input?.dragging
      this.ui.tools.isolate.disabled=!!this.input?.dragging
    }
    if(this.input)this.action(tray?tr('Preview on grid'):this.ui.visualBounds?tr('Pin preview'):tr('Lock position'))
    if(tray&&valid&&!this.rejected){
      this.accept.hidden=false
      this.mesh.visible=false
      this.proposal=undefined
      delete this.root.dataset.snap
      this.input?.update(this.matrix,undefined,tr("Floor found"),false,true)
      this.scanning()
      this.message(tr("Drag up to aim"))
      this.accept.disabled=!snap||!!this.input?.dragging
      return
    }
    if(!snap){
      this.mesh.visible=false
      this.proposal=undefined;this.lastSnap=undefined;this.seenAt=-Infinity
      delete this.root.dataset.snap
      this.input?.update(this.matrix,undefined,tr("No clear snap"),true,tray)
      this.scanning('more')
      this.message(tr("Scan more floor or drag to a clear space."))
      return
    }
    const previous=this.lastSnap
    const changed=!previous||Math.hypot(snap.x-previous.x,snap.z-previous.z)>.01||Math.abs(snap.yaw-previous.yaw)>.01
    if(changed){
      this.snapAt=time
      this.input?.pulse()
      this.seenAt=-Infinity
      if(previous&&time>=this.nextBuzz){
        if(!this.reduce&&!this.simulated)navigator.vibrate?.(7)
        this.nextBuzz=time+85
      }
    }
    this.lastSnap=snap
    if(this.root.dataset.snap!==snap.kind)this.root.dataset.snap=snap.kind
    const center={x:snap.x,z:snap.z,y}
    this.proposal={center,yaw:snap.yaw}
    this.mesh.position.copy(center);this.mesh.rotation.y=snap.yaw
    this.mesh.visible=true
    this.input?.update(this.matrix,center,snap.kind==='wall'?tr('Wall snap'):tr('Grid snap'),false,false)
    this.scanning()
    if(p&&up!==undefined&&up>.98&&Math.abs(p.y-y)<.02&&
       Math.hypot(p.x-center.x,p.z-center.z)<(floors.length?1.25:.45))this.seenAt=time
    const supported=this.simulated||time-this.seenAt<500
    this.grid.visible=supported||floors.length>0
    this.accept.hidden=false
    this.accept.disabled=!!this.input?.dragging||this.pointers.size>0||!supported||time-this.snapAt<125
    if(!supported){
      this.message(tr("Aim near the center of the twin to confirm the floor."))
      return
    }
    if(this.input){
      this.message(this.input.moving?tr("Release to preview"):snap.shifted?tr("Moved to a nearby clear snap. Check the fit."):hasTwin?tr("Drag the twin or the target"):tr("Drag the target or tap the floor to move the tape."))
      return
    }
    this.hint.textContent=snap.shifted?tr("Moved to a nearby clear snap. Check the fit."):
      snap.kind==='wall'?tr("Snapped to wall. Drag along the wall or turn."):
      tr("Snapped to grid. Drag or turn to the next snap.")
  }
  supported(frame:XRFrame,space:XRReferenceSpace,pose:XRViewerPose,floor:XRPose|null,time:number){
    this.room.observe(frame,space,pose.transform.position,floor,time,this.floorY)
    const {x,z}=this.mesh.position
    const supported=this.room.valid&&fitsRoom({x,z,yaw:this.mesh.rotation.y},this.paths,this.room.walls,this.room.floors)
    if(supported)this.splat?.observe(time,pose,this.twin)
    return supported
  }
  private select(i:number){
    this.tape?.clear()
    this.readingKey=''
    this.reading()
    this.run=Math.min(this.plan.runs.length-1,Math.max(0,i))
    disposeRoom(this.path);this.path.clear()
    const single=roomMesh({...this.plan,runs:[this.plan.runs[this.run]]},false)
    this.path.add(single)
    this.path.visible=true;this.indicator.visible=false
    const {back,next}=this.ui
    back.hidden=next.hidden=this.plan.runs.length===1
    back.disabled=this.run===0
    next.disabled=this.run===this.plan.runs.length-1
    if(this.ui.tools){
      this.ui.tools.count.textContent=this.plan.runs.length===1?'':tr('Run {current} of {total}',{current:this.run+1,total:this.plan.runs.length})
      this.message(this.simulated?'':
        this.active==='tape'?tr('Tape the highlighted line. Keep the phone still.'):tr('Aim at a straight section of tape to see the offset here.'))
    }else this.message(this.active==='tape'?tr("Follow the highlighted tape. Check a corner before continuing."):tr("Aim at the tape from two angles."))
    for(const child of single.children)if(child instanceof Mesh){
      child.material.transparent=true;child.material.opacity=this.active==='tape'?.94:.18
      this.layerTape(child,5)
    }
  }
  private reading(check?:Check){
    const tools=this.ui.tools
    if(!tools)return
    const {offset,evidence}=check??{}
    const amount=offset==null?NaN:Math.abs(offset)
    const hasReading=!!evidence&&Number.isFinite(amount)
    const visual=this.simulated||check?.visualOnly===true
    const mode=hasReading?evidence:visual?'visual':'waiting'
    const key=mode+':'+amount
    if(key===this.readingKey)return
    this.readingKey=key
    this.root.dataset.evidence=mode
    // No fractional millimeters or exact zero. Display an unsigned local
    // distance. The world-space arrow supplies its actual direction.
    const limit=this.units==='in' ? .00127 : .001
    const distance=displayMeasure(measure(Math.max(amount,limit),this.units,this.units==='in'?2:0))
    tools.distance.textContent=hasReading?(amount<limit?tr('Under {distance}',{distance}):distance):'—'
    tools.verdict.textContent=hasReading?(evidence==='steady'?tr('Single-view estimate'):tr('Multi-view estimate')):
      visual?tr('Visual check only'):tr('No reading yet')
  }
  edit(){
    if(this.active==='place'||!this.proposal||!this.input)return
    this.input.edit()
    this.tape?.clear()
    this.readingKey=''
    this.brief=false
    delete this.root.dataset.brief
    delete this.root.dataset.evidence
    this.root.dataset.fixed='false'
    this.root.dataset.step=this.active='place'
    this.target=this.proposal
    this.inTray=this.dropped=this.rejected=false
    this.saved=undefined
    this.seenAt=-Infinity
    this.snapAt=performance.now()
    this.accept.disabled=true
    this.accept.hidden=false
    this.action(this.ui.visualBounds?tr('Pin preview'):tr('Lock position'))
    this.path.visible=this.indicator.visible=false
    this.ui.back.hidden=this.ui.next.hidden=true
    this.styleTape()
    this.root.focus?.({preventScroll:true})
  }
  drawing(){
    if(this.simulated||this.ui.visualBounds||!this.room.valid||!this.mesh.visible||
       (this.active!=='tape'&&this.active!=='check'))return
    return projectRoom(this.room.floors,this.room.observedWalls,this.plan.center,
      this.mesh.position,this.mesh.rotation.y)
  }
  locked(){
    this.scanning()
    this.grid.visible=false
    this.pointers.clear()
    this.ui.turn.hidden=true
    this.ui.isolate.hidden=this.twin.source==='empty'
    this.input?.lock()
    if(this.ui.visualBounds){
      // A visual pin has no tape, observations, grade or persistence.
      this.root.dataset.step=this.active='view'
      if(this.ui.tools)this.ui.tools.status.textContent=tr('Preview only')
      this.accept.hidden=this.accept.disabled=true
      this.message(tr('Move around the twin. Edit placement to move it again.'))
      this.ui.tools?.edit.focus?.({preventScroll:true})
      return
    }
    if(this.ui.tools){
      this.root.dataset.brief='true'
      this.brief=true
      this.ui.tools.status.textContent=tr('Locked')
    }
    this.active='tape';this.root.dataset.step=this.active
    for(const child of this.mesh.children)if(child instanceof Mesh)child.material.opacity=.15
    this.select(0)
    this.accept.disabled=false
    this.action(this.brief?tr('Start taping'):tr('Check tape'))
    if(!this.reduce&&!this.simulated)navigator.vibrate?.(15)
  }
  advance(){
    if(this.active==='place'||this.active==='view')return
    if(this.brief){
      this.brief=false
      delete this.root.dataset.brief
      this.action(tr('Check tape'))
      return
    }
    this.active=this.active==='tape'?'check':'tape'
    this.root.dataset.step=this.active
    this.accept.textContent=this.active==='tape'?tr("Check tape"):tr("Back to tape")
    this.select(this.run)
  }
  check(frame:XRFrame,pose:XRViewerPose){
    if(!this.tape||this.active==='place'||(!this.input&&this.active!=='check'))return
    this.mesh.updateMatrixWorld(true)
    this.indicator.visible=false
    const check=this.tape.observe(frame,pose,this.mesh,this.run)
    const {message,point,correction}=check
    this.reading(check)
    this.message(this.active==='tape'&&!check.evidence&&!check.visualOnly?
      tr('Tape the highlighted line. Keep the phone still.'):tr(message))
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
    if(this.ui.tools)this.ui.tools.edit.onclick=null
    this.ui.turn.onclick=this.ui.back.onclick=this.ui.next.onclick=this.ui.isolate.onclick=null
    this.grid.removeFromParent();this.grid.dispose();disposeRoom(this.grid)
    this.input?.dispose();this.twin.dispose()
    this.splat?.dispose()
    this.tape?.dispose();this.indicator.dispose()
  }
}
