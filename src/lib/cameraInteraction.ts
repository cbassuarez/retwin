import { Box3, HemisphereLight, Matrix4, OrthographicCamera, Raycaster, Scene, Vector3, WebGLRenderer } from 'three'
import type { Pose } from './gridSnap'
import type { cameraNodes } from '../app/CameraControls'
import type { CameraStyle, cameraTwin } from './cameraTwin'
import { t } from '../i18n'

export type CameraTools = ReturnType<typeof cameraNodes>['spatial']
export type ViewFrame = { projection: Matrix4; world: Matrix4 }
type Twin = ReturnType<typeof cameraTwin>
type XY = { x:number; y:number }
type Point = XY & { z:number }
export type Aim = { center:Point; yaw:number }
export type CameraIntent = {
  current:()=>Aim|undefined
  place:(aim:Aim)=>void
  cancel:()=>void
  begin:()=>void
  reject:()=>void
  release:()=>void
  pick:()=>void
  floor:(point:XY)=>Vector3|null
}
export const opacityAt=(from:number,to:number,elapsed:number)=>{
  if(from===to)return to
  const u=Math.min(1,Math.max(0,elapsed/(235*Math.sqrt(Math.abs(from-to)))))
  return from+(to-from)*u*u*(3-2*u)
}
const setText=(el:HTMLElement,label:string)=>{if(el.textContent!==label)el.textContent=label}
const position=(node:HTMLElement,x:number,y:number)=>{
  node.style.left=x+'px'
  node.style.top=y+'px'
}
export function projectAnchor(frame:ViewFrame,point:Point,width:number,height:number){
  const projected=new Vector3().copy(point).applyMatrix4(frame.world.clone().invert())
  if(projected.z>=-.01)return null
  projected.applyMatrix4(frame.projection)
  if(!Number.isFinite(projected.x+projected.y))return null
  return {x:(1+projected.x)*width/2,y:(1-projected.y)*height/2}
}
export function aimRay(frame:ViewFrame,p:XY) {
  const eye=new Vector3().setFromMatrixPosition(frame.world)
  const dir=new Vector3(p.x,p.y,.5).applyMatrix4(frame.projection.clone().invert()).applyMatrix4(frame.world).sub(eye).normalize()
  const ray=new Raycaster(eye,dir)
  ray.params.Points.threshold=.012
  return ray
}
export function grabIntent(ring:XY|null,contact:XY,fromTray:boolean,hit:()=>boolean){
  const onRing=!fromTray&&ring&&Math.abs(contact.x-ring.x)<=35&&Math.abs(contact.y-ring.y)<=22
  const direct=!fromTray&&!onRing&&ring&&hit()
  // Preserve contact at pickup. Never displace a grabbed ring on the first frame.
  const offset=(direct||onRing)&&ring ? {x:ring.x-contact.x,y:ring.y-contact.y} : {x:0,y:-66}
  return {direct:!!direct,relative:!!(direct||onRing),offset}
}
type Grab = ReturnType<typeof grabIntent>&{id:number;start:XY;tile:boolean;moved:boolean;lifted:boolean}

// A single short-lived renderer makes local miniatures before the first XR frame.
// Its GL resources are never shared with the XR framebuffer or the source scan.
function thumbnails(twin:Twin,ui:CameraTools){
  if(twin.source==='empty')return
  const scene=new Scene()
  const group=twin.group
  const parent=group.parent
  const renderer=new WebGLRenderer({alpha:true, antialias:true})
  try{
    scene.add(group,new HemisphereLight(0xffffff,0xcfe1ff,2.1))
    const bounds=new Box3().setFromObject(group),center=bounds.getCenter(new Vector3())
    const size=Math.max(.001,bounds.getSize(new Vector3()).length())
    const half=size*.52
    const cam=new OrthographicCamera(-half*1.18,half*1.18,half,-half,.001,size*6)
    cam.position.copy(center).addScaledVector(new Vector3(.6,.48,1).normalize(),size*2)
    cam.lookAt(center)
    renderer.setSize(160,136,false)
    for(const button of ui.styles){
      if(button.hidden)continue
      const canvas=button.querySelector('canvas')!
      twin.style(button.dataset.style as CameraStyle)
      renderer.render(scene,cam)
      canvas.getContext('2d')?.drawImage(renderer.domElement,0,0,canvas.width,canvas.height)
    }
  }finally{
    twin.style('splat')
    group.removeFromParent()
    parent?.add(group)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

export class CameraInteraction {
  private events=new AbortController()
  private grab?:Grab
  private hold?:{id:number;start:number;before:number;peek:boolean}
  private suppress=0
  private scrub?:number
  private last=1
  private from=1
  private at=0
  private goal=1
  private alpha=1
  private reduced=matchMedia('(prefers-reduced-motion: reduce)')
  private frame?:ViewFrame
  private style:CameraStyle='splat'
  private placing=true
  private anchor:XY|null=null
  private width=0
  private height=0
  private size:ResizeObserver
  private invalid=false
  get animating(){return this.alpha!==this.goal||!!(this.hold&&!this.hold.peek)}
  get dragging(){return !!this.grab}
  get lifting(){return !!this.grab?.lifted}
  get moving(){return !!this.grab?.moved}
  constructor(private root:HTMLElement, private ui:CameraTools,private twin:Twin,private intent:CameraIntent){
    const options={signal:this.events.signal}
    const {tray,visibility,isolate,styles,appearance}=ui
    this.size=new ResizeObserver(()=>this.resize())
    this.size.observe(root)
    this.resize()
    root.addEventListener('pointerdown',this.down,options)
    root.addEventListener('pointermove',this.move,options)
    root.addEventListener('pointerup',this.up,options)
    root.addEventListener('lostpointercapture',this.cancel,options)
    root.addEventListener('pointercancel',this.cancel,options)
    root.addEventListener('keydown',this.keys,options)
    window.addEventListener('blur',this.escape,options)
    tray.addEventListener('click',e=>{if(!e.detail&&this.placing)this.intent.pick()},options)
    visibility.addEventListener('pointerdown',()=>{this.scrub=this.last},options)
    visibility.addEventListener('input',()=>{
      this.fade(Number(visibility.value)/100,true)
      if(this.goal===0)this.last=this.scrub??1
    },options)
    for(const name of ['change','blur','pointercancel'])visibility.addEventListener(name,()=>{this.scrub=undefined},options)
    isolate.addEventListener('click',e=>{
      if(!e.detail||performance.now()>=this.suppress)this.fade(this.goal?0:this.last)
    },options)
    const source=twin.source
    root.dataset.source=source
    tray.hidden=source==='empty'
    appearance.hidden=twin.styles.length<2
    for(const button of styles){
      const value=button.dataset.style as CameraStyle
      button.hidden=!twin.styles.includes(value)
      if(value==='splat'){
        const name=source==='cloud'?t('Point cloud'):source==='gaussian'?t('Gaussian splat'):t('Splat approximation')
        button.title=name
        tray.title=name
        if(source!=='mesh')setText(button.querySelector('span')!,name)
      }
      button.addEventListener('click',()=>this.select(value),options)
    }
    thumbnails(twin,ui)
    this.select('splat')
  }
  private resize(){
    const b=this.root.getBoundingClientRect()
    this.width=b.width
    this.height=b.height
  }
  private select(style:CameraStyle){
    if(!this.twin.styles.includes(style))return
    this.style=style
    this.twin.style(this.style)
    this.twin.opacity(this.alpha)
    for(const b of this.ui.styles){
      const selected=b.dataset.style===style
      b.setAttribute('aria-pressed',String(selected))
      if(!selected)continue
      for(const canvas of [this.ui.thumbnail,this.ui.lift]){
        const c=canvas.getContext('2d')
        c?.clearRect(0,0,canvas.width,canvas.height)
        c?.drawImage(b.querySelector('canvas')!,0,0,canvas.width,canvas.height)
      }
    }
  }
  private fade(goal:number,now=false){
    this.goal=goal
    if(goal>0)this.last=goal
    this.from=this.alpha
    this.at=performance.now()
    if(now||this.reduced.matches)this.twin.opacity(this.alpha=goal)
    const {isolate,visibility,percent}=this.ui
    isolate.title=goal>0?t('Hide twin'):t('Show twin')
    isolate.setAttribute('aria-label',isolate.title)
    isolate.setAttribute('aria-pressed',String(goal>0))
    visibility.value=String(Math.round(goal*100))
    visibility.style.setProperty('--f',visibility.value+'%')
    setText(percent,visibility.value+'%')
  }
  tick(){
    const now=performance.now()
    const hold=this.hold
    if(hold&&!hold.peek&&now-hold.start>=300){
      hold.peek=true
      this.fade(hold.before?0:this.last)
    }
    if(this.alpha!==this.goal){
      this.alpha=this.reduced.matches?this.goal:opacityAt(this.from,this.goal,now-this.at)
      if(Math.abs(this.alpha-this.goal)<1e-6)this.alpha=this.goal
      this.twin.opacity(this.alpha)
    }
  }
  private point(e:PointerEvent){
    const r=this.root.getBoundingClientRect()
    return {x:e.clientX-r.left,y:e.clientY-r.top}
  }
  private ndc(p:XY){return {x:2*p.x/this.width-1,y:1-2*p.y/this.height}}
  private down=(e:PointerEvent)=>{
    if(this.grab||this.hold||!e.isPrimary||e.button!==0||!this.frame)return
    if(this.ui.isolate.contains(e.target as Node)){
      this.suppress=0
      this.ui.isolate.setPointerCapture(e.pointerId)
      this.hold={id:e.pointerId,before:this.goal,start:performance.now(),peek:false}
      return
    }
    if(!this.placing)return
    const tile=this.ui.tray.contains(e.target as Node)
    if(!tile&&e.target!==this.root)return
    const aim=this.intent.current()
    if(!aim)return
    const start=this.point(e)
    const frame=this.frame
    const mode=grabIntent(this.anchor,start,tile,()=>{
      if(this.alpha<=.001||!this.goal)return false
      const p=this.ndc(start)
      const projectionView=new Matrix4().multiplyMatrices(frame.projection,frame.world.clone().invert())
      return this.twin.hit(aimRay(frame,p),{projectionView,...p})
    })
    this.grab={...mode,tile,start,id:e.pointerId,moved:false,lifted:false}
    this.root.setPointerCapture(e.pointerId)
    this.root.dataset.grab=mode.direct?'direct':'offset'
    this.intent.begin()
  }
  private move=(e:PointerEvent)=>{
    const g=this.grab
    if(!g||e.pointerId!==g.id)return
    const p=this.point(e)
    if(!g.moved&&Math.hypot(p.x-g.start.x,p.y-g.start.y)<3)return
    g.moved=true
    g.lifted=g.tile&&p.y>g.start.y-80
    this.ui.lift.hidden=!g.lifted
    if(g.lifted){
      position(this.ui.lift,p.x,p.y-45)
      return
    }
    this.moveTo({x:p.x+g.offset.x,y:p.y+g.offset.y})
  }
  private moveTo(p:XY){
    const aim=this.intent.current()
    const hit=p.x>=0&&p.y>=0&&p.x<=this.width&&p.y<=this.height?this.intent.floor(this.ndc(p)):null
    if(!aim||!hit){this.invalid=true;this.intent.reject();return}
    this.invalid=false
    this.intent.place({center:{x:hit.x,y:aim.center.y,z:hit.z},yaw:aim.yaw})
  }
  private pop(id:number,cancel:boolean){
    if(this.hold?.id!==id)return false
    const h=this.hold
    this.hold=undefined
    if(h.peek)this.fade(h.before)
    if(h.peek||cancel)this.suppress=performance.now()+400
    return true
  }
  private end(){
    this.grab=undefined
    this.invalid=false
    delete this.root.dataset.grab
    this.ui.lift.hidden=this.ui.loupe.hidden=true
  }
  private up=(e:PointerEvent)=>{
    if(this.pop(e.pointerId,false))return
    const g=this.grab
    if(!g||g.id!==e.pointerId)return
    if(!g.moved&&(g.tile||g.relative)){
      this.end()
      // In the tray, a tap suggests a placement. Out of it, the tile shows the
      // model, and a tap offers another one. The placement stays as it was.
      if(g.tile&&this.root.dataset.tray==='false'){
        this.intent.cancel()
        this.ui.tray.dispatchEvent(new Event('rc-model'))
      }else this.intent.pick()
      return
    }
    if(!g.moved)this.moveTo(this.point(e))
    else this.move(e)
    if(this.invalid||g.lifted)this.intent.cancel()
    else this.intent.release()
    this.end()
  }
  private cancel=(e:PointerEvent)=>{
    if(this.pop(e.pointerId,true)||this.grab?.id!==e.pointerId)return
    this.intent.cancel()
    this.end()
  }
  private escape=()=>{
    if(this.hold)this.pop(this.hold.id,true)
    if(this.grab)this.intent.cancel()
    this.end()
  }
  private keys=(e:KeyboardEvent)=>{
    if(e.key==='Escape'&&this.grab){this.escape();e.preventDefault();return}
    if(!this.placing||e.target!==this.root||this.grab)return
    if(e.key==='Enter'||e.key===' '){e.preventDefault();this.intent.pick();return}
    const aim=this.intent.current()
    const axes:Record<string,number[]>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}
    const step=axes[e.key]
    if(!aim||!step)return
    e.preventDefault()
    this.intent.begin()
    this.intent.place({center:{x:aim.center.x+.25*step[0],y:aim.center.y,z:aim.center.z+.25*step[1]},yaw:aim.yaw})
    this.intent.release()
  }
  update(frame:ViewFrame|undefined,point:Point|undefined,status:string,blocked:boolean,tray:boolean){
    this.frame=frame
    this.anchor=frame&&point&&this.width?projectAnchor(frame,point,this.width,this.height):null
    const root=this.root,{ring,loupe,turn,appearance,status:label}=this.ui
    if(root.dataset.tray!==String(tray)){
      root.dataset.tray=String(tray)
      const label=tray?t('Drag onto the grid'):t('Change model')
      this.ui.tray.setAttribute('aria-label',label)
      this.ui.tray.title=label
    }
    if(root.dataset.blocked!==String(blocked))root.dataset.blocked=String(blocked)
    setText(label,status)
    turn.disabled=this.dragging
    appearance.disabled=this.dragging
    this.ui.tray.disabled=!frame
    const a=this.anchor
    const inView=a&&a.x>=0&&a.y>=0&&a.x<=this.width&&a.y<=this.height
    ring.hidden=!inView||this.lifting
    loupe.hidden=!inView||!this.moving||!!this.grab?.direct||this.lifting||blocked
    if(!a||!inView)return
    position(ring,a.x,a.y)
    if(!loupe.hidden)position(loupe,Math.max(55,Math.min(this.width-55,a.x)),Math.max(60,a.y-112))
  }
  // Magnify the rendered guide only. Never copy raw camera frames to DOM.
  magnify(canvas:HTMLCanvasElement,ar:boolean,basis?:Pose,aim?:Aim){
    if(this.ui.loupe.hidden||!this.anchor)return
    const c=this.ui.magnifier.getContext('2d')
    if(!c)return
    const {x,y}=this.anchor
    c.clearRect(0,0,192,192)
    if(!ar){
      const sx=canvas.width/this.width,sy=canvas.height/this.height
      c.drawImage(canvas,(x-19)*sx,(y-19)*sy,38*sx,38*sy,0,0,192,192)
    }else if(basis&&aim&&this.frame){
      // The XR compositor owns the camera image. Draw the same anchored
      // lattice at 2.5× using this frame's real projection, without readback.
      const frame=this.frame
      const {center}=aim
      const co=Math.cos(basis.yaw),si=Math.sin(basis.yaw)
      const dx=center.x-basis.x,dz=center.z-basis.z
      const u=Math.round((dx*co-dz*si)*4),v=Math.round((dx*si+dz*co)*4)
      const map=(a:number,b:number)=>projectAnchor(frame,{
        x:basis.x+(co*a+si*b)/4,y:center.y,z:basis.z+(co*b-si*a)/4
      },this.width,this.height)
      const line=(a:XY|null,b:XY|null,major:boolean)=>{
        if(!a||!b)return
        c.beginPath()
        c.moveTo(96+(a.x-x)*5,96+(a.y-y)*5)
        c.lineTo(96+(b.x-x)*5,96+(b.y-y)*5)
        c.lineWidth=major?3:1.5
        c.strokeStyle=major?'#6db6ff':'#cddeed'
        c.stroke()
      }
      c.fillStyle='#213c55'
      c.fillRect(0,0,192,192)
      for(let i=-6;i<=6;i++){
        line(map(u+i,v-6),map(u+i,v+6),(u+i)%4===0)
        line(map(u-6,v+i),map(u+6,v+i),(v+i)%4===0)
      }
    }
  }
  pulse(){
    if(this.reduced.matches)return
    // Pulse the contact ink only. Do not interpolate the measured pose or
    // animate tape through a wall between adjacent valid grid nodes.
    this.ui.ring.animate?.([{opacity:.52},{opacity:1}],{duration:120,easing:'ease-out'})
  }
  interrupt(){if(this.grab||this.hold)this.escape()}
  lock(){
    this.escape()
    this.placing=false
    this.ui.ring.hidden=true
    // Pose and appearance are independent. Keep the selected opacity,
    // layer and comparison gesture available while walking or taping.
  }
  edit(){
    this.escape()
    this.placing=true
  }
  reset(){
    this.escape()
    this.placing=true
    this.frame=undefined
    this.anchor=null
    this.ui.ring.hidden=true
    this.suppress=0
    this.fade(1,true)
  }
  dispose(){
    this.events.abort()
    this.size.disconnect()
    this.escape()
  }
}
