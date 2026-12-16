import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Box3, HemisphereLight, Matrix4, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three'
import { t } from '../i18n'
import { deriveBaseline, roomGuide, type RoomGuide } from '../lib/roomGuide'
import { disposeRoom, roomMesh } from '../lib/roomMesh'
import { placeXR } from '../lib/roomXR'
import { Walk, type SpatialOverlay } from '../lib/xrPlacement'
import type { RoomOutline } from '../lib/roomDrawing'
import { storageErrorMessage, type SessionThing } from '../lib/session'
import type { LiveScan } from './ctx'
import type { CameraTape } from './TapeGate'
import { changeCameraTape } from '../lib/cameraStock'
import { CameraControls, cameraNodes } from './CameraControls'
import { sourceNotice } from './sourceNotice'
import { contrastScore, sampleLimit } from '../lib/splatContrast'
import studioImage from '../styles/camera-studio.jpg'
import '../styles/cameraPreview.css'
import { clipLink, offerClip } from '../lib/appClip'

type Subject={plan:RoomGuide;scan:NonNullable<SpatialOverlay['scan']>;floorY:number;visualBounds?:SpatialOverlay['visualBounds']}
export function visualCloud(scan:LiveScan):Subject|null{
  // A display origin only. No section, contour, measurement or scan metadata
  // is saved. The native positions stay immutable, including their units.
  const b=new Box3().setFromObject(scan.object)
  const d=b.getSize(new Vector3()),c=b.getCenter(new Vector3())
  if(b.isEmpty()||!Number.isFinite(d.length()+c.length())||!d.length())return null
  const w=Math.max(.001,d.x*.5),h=Math.max(.001,d.z*.5)
  const visualBounds=[{x:-w,z:-h},{x:w,z:-h},{x:w,z:h},{x:-w,z:h}]
  const frame=deriveBaseline(visualBounds)
  if(!frame)return null
  const meta={...scan.meta,toKey:new Matrix4().makeTranslation(-c.x,-b.min.y,-c.z).transpose().toArray()}
  return {scan:{object:scan.object,meta},floorY:0,plan:{...frame,corners:[],runs:[]},visualBounds}
}

function studio(root:HTMLDivElement,subject:Subject,onClose:()=>void){
  const {plan}=subject
  const nodes=cameraNodes(root)
  const renderer=new WebGLRenderer({canvas:root.querySelector<HTMLCanvasElement>('.rc-scene')!,alpha:true,antialias:true,preserveDrawingBuffer:true})
  const scene=new Scene()
  const camera=new PerspectiveCamera()
  const mesh=roomMesh(plan,false)
  scene.add(mesh,new HemisphereLight(0xffffff,0xffffff,2.8))
  let walk:Walk
  try{
    walk=new Walk(plan,root,{...nodes.spatial,...subject,tools:nodes.spatial},mesh,nodes.hint,nodes.accept,undefined,renderer,scene)
  }catch(error){disposeRoom(mesh);renderer.dispose();throw error}
  const size=new Box3().setFromObject(mesh).getSize(new Vector3())
  // Change only the virtual room and viewing distance to frame larger scans.
  // The plan, tape, and source vertices never undergo a fit-to-screen scaling.
  const scale=Math.max(.02,plan.width/2.5,plan.depth/1.9,size.y/2.55)
  const view={projection:camera.projectionMatrix,world:camera.matrixWorld}
  // Match the CSS photo crop without ever reading the overlay canvas.
  const photo=new Image()
  const backdrop=document.createElement('canvas')
  const resolution=96
  backdrop.width=backdrop.height=resolution
  const pixels=new Uint8Array(sampleLimit*4)
  let room:ImageData|undefined
  function score(uv:number[]){
    if(!room)return
    for(let i=0;i<uv.length;i+=2){
      const x=Math.min(resolution-1,Math.floor(uv[i]*resolution))
      const y=Math.min(resolution-1,Math.floor((1-uv[i+1])*resolution))
      const j=4*(y*resolution+x)
      pixels.set(room.data.subarray(j,j+4),i*2)
    }
    return contrastScore(pixels,uv.length/2)
  }
  const resize=()=>{
    const w=root.clientWidth,h=root.clientHeight
    if(!w||!h)return
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,2))
    renderer.setSize(w,h,false)
    // In a short landscape preview the controls occupy the right pane.
    // Reframe this simulated camera only. Never modify XR view matrices.
    const split=w>=600&&h<480
    if(photo.naturalWidth){
      const ctx=backdrop.getContext('2d')
      if(ctx){
        const fit=split?w*.5/photo.naturalWidth:Math.max(w/photo.naturalWidth,h/photo.naturalHeight)
        const dx=resolution*photo.naturalWidth*fit/w,dy=resolution*photo.naturalHeight*fit/h
        ctx.clearRect(0,0,resolution,resolution)
        ctx.drawImage(photo,split?0:(resolution-dx)/2,(resolution-dy)/2,dx,dy)
        try { room=ctx.getImageData(0,0,resolution,resolution) }
        catch { room=undefined } // Canvas readback may be disabled.
      }
    }
    const factor=split?Math.min(w*.50/390,h/520):Math.max(w/390,h/845)
    camera.fov=78
    camera.near=Math.min(.02,.03*scale)
    camera.far=Math.max(30,40*scale)
    camera.setViewOffset(390*factor,845*factor,195*factor-(split?w*.25:w*.5),422.5*factor-h/2,w,h)
    camera.position.set(.85,1.62,4.55).multiplyScalar(scale)
    camera.lookAt(0,.91*scale,0)
    camera.updateMatrixWorld()
  }
  resize()

  const clear=()=>{walk.reset();root.dataset.fixed='false'}
  nodes.exit.onclick=onClose
  nodes.reset.onclick=clear
  nodes.spatial.edit.onclick=()=>walk.edit()
  nodes.accept.onclick=()=>{
    if(nodes.accept.disabled)return
    if(walk.tray)walk.pick()
    else if(root.dataset.fixed==='true')walk.advance()
    else if(walk.proposal){walk.locked();root.dataset.fixed='true'}
  }
  // A still preview gets one frame. Wake it for a gesture, a settling snap,
  // visibility motion or resizing. The immersive compositor runs independently.
  let id=0
  const events=new AbortController()
  const wake=()=>{if(!id)id=requestAnimationFrame(draw)}
  const draw=(time:number)=>{
    id=0
    if(!document.hidden&&root.getClientRects().length){
      walk.studio(view,time,2.82*scale,2.1*scale)
      walk.tick()
      walk.studioInk(view,score)
      renderer.render(scene,camera)
      walk.magnify(renderer.domElement)
      if(walk.needsFrame(time))wake()
    }
  }
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','click','input','keydown','retwin-tape']){
    root.addEventListener(type,wake,{capture:true,signal:events.signal})
  }
  document.addEventListener('visibilitychange',wake,{signal:events.signal})
  window.addEventListener('blur',wake,{signal:events.signal})
  photo.onload=()=>{resize();wake()}
  photo.src=studioImage
  const observer=new ResizeObserver(()=>{resize();wake()})
  observer.observe(root)
  wake()
  return ()=>{
    events.abort()
    cancelAnimationFrame(id)
    photo.onload=null
    observer.disconnect()
    nodes.exit.onclick=nodes.reset.onclick=nodes.accept.onclick=null
    walk.dispose()
    disposeRoom(mesh)
    renderer.dispose()
  }
}

type Capture = {onLaunch?:()=>void; onRoom?:(room:RoomOutline)=>void|Promise<void>; beforeModels?:()=>void|Promise<void>}
function CameraPreview({onLaunch,onRoom,beforeModels,subject,onClose,caution,tapeSession,onStock,tapeReady}:CameraTape & Capture & {subject:Subject|null;onClose:()=>void;caution?:string}){
  const capture=useRef(onRoom)
  capture.current=onRoom
  const prepareModels=useRef(beforeModels)
  prepareModels.current=beforeModels
  const running=useRef<Promise<boolean>>()
  const unsavedRoom=useRef<RoomOutline>()
  const leaving=useRef(false)
  const [modelError,setModelError]=useState<string>()
  const modal=useRef<HTMLDialogElement>(null)
  const sim=useRef<HTMLDivElement>(null)
  const xrRoot=useRef<HTMLDivElement>(null)
  const session=useRef<AbortController>()
  const [immersive,setImmersive]=useState(false)
  const [failed,setFailed]=useState(false)
  const [xrFailed,setXRFailed]=useState(false)
  // Safari has no WebXR. On iPhone the camera opens in the App Clip, once it exists.
  // Inside the App Clip the camera opens in place.
  const [clip]=useState(offerClip)
  const [tooLarge,setTooLarge]=useState(false)
  // A live stock replacement has already been validated in the current
  // walk. Recreate it only when the scan, reference frame or paths change.
  const geometry=useMemo(()=>subject&&JSON.stringify([subject.floorY,subject.scan.meta.toKey,
    subject.plan.runs.map(r=>[r.line.pts,r.side,r.line.lane?.towards])]),[subject])
  useEffect(()=>{
    const dialog=modal.current!
    const opener=document.activeElement
    let disposed=false
    dialog.showModal()
    let close:(()=>void)|undefined
    if(subject&&sim.current){
      try{
        close=studio(sim.current,subject,onClose)
        sim.current.focus({preventScroll:true})
      }catch{setFailed(true)}
      if(navigator.xr)void navigator.xr.isSessionSupported('immersive-ar').then(ok=>{
        if(!disposed)setImmersive(ok)
      }).catch(()=>{})
    }
    return ()=>{disposed=true;session.current?.abort();close?.();dialog.close();if(opener instanceof HTMLElement)opener.focus({preventScroll:true})}
  },[geometry,subject?.scan.object])
  async function openClip(){
    if(!tapeSession)return
    try{
      const url=await clipLink(tapeSession)
      if(!url){setTooLarge(true);return}
      onLaunch?.()
      location.assign(url)
    }catch{setXRFailed(true)}
  }
  function open(next?:SessionThing){
    if(running.current)return running.current
    const task=run(next)
    running.current=task
    void task.then(()=>{if(running.current===task)running.current=undefined})
    return task
  }
  async function run(next?:SessionThing){
    if(!subject||!xrRoot.current||session.current)return false
    const controller=session.current=new AbortController()
    const nodes=cameraNodes(xrRoot.current)
    modal.current?.close()
    let savingRoom=false
    try{
      onLaunch?.()
      const room=await placeXR((next && roomGuide(next)) || subject.plan,{...nodes,spatial:{...nodes.spatial,...subject,tools:nodes.spatial}},controller.signal)
      if(room&&!controller.signal.aborted){
        savingRoom=true
        unsavedRoom.current=room
        await capture.current?.(room)
        unsavedRoom.current=undefined
      }
      return !controller.signal.aborted
    }catch(e){
      if(!controller.signal.aborted){setXRFailed(true);if(savingRoom)setModelError(storageErrorMessage(e))}
      return false
    }
    finally{
      session.current=undefined
      if(!controller.signal.aborted&&!leaving.current&&modal.current?.isConnected){
        modal.current.showModal()
        sim.current?.focus({preventScroll:true})
      }
    }
  }
  async function openModels(){
    if(leaving.current)return
    leaving.current=true
    setModelError(undefined)
    let navigated=false
    try{
      const active=running.current
      if(active){
        xrRoot.current?.querySelector<HTMLButtonElement>('.rc-exit')?.click()
        if(!await active)return
      }
      if(unsavedRoom.current){
        await capture.current?.(unsavedRoom.current)
        unsavedRoom.current=undefined
      }
      await prepareModels.current?.()
      onClose()
      location.hash='models'
      navigated=true
    }catch(e){setModelError(storageErrorMessage(e))}
    finally{
      leaving.current=false
      if(!navigated&&modal.current?.isConnected&&!modal.current.open){
        modal.current.showModal()
        sim.current?.focus({preventScroll:true})
      }
    }
  }
  return createPortal(<>
    <dialog className="rc-preview" ref={modal} aria-label={t('Camera preview')}
      onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
      {!subject||failed?<div className="rc-failed"><p role="alert">{t('Preview unavailable on this device.')}</p>
        <button onClick={onClose}>{t('Close')}</button></div>:
        <CameraControls ref={sim} onModels={openModels} simulated tapeSession={tapeSession} onStock={onStock} tapeReady={tapeReady} caution={modelError??(tooLarge?t('This plan is too large for the App Clip.'):xrFailed?t('AR could not start. Check camera permission or use Advanced.'):caution)}
          onAR={immersive?open:clip&&tapeSession?openClip:undefined}><canvas className="rc-scene" aria-hidden="true"/></CameraControls>}
    </dialog>
    <CameraControls ref={xrRoot} onModels={openModels} caution={modelError??caution} tapeSession={tapeSession} onStock={onStock && (stock=>{
      if (sim.current) changeCameraTape(sim.current,stock)
      onStock(stock)
    })}/>
  </>,document.body)
}

export function CloudPreview({scan,onClose}:{scan:LiveScan;onClose:()=>void}){
  const subject=useMemo(()=>visualCloud(scan),[scan])
  return <CameraPreview subject={subject} onClose={onClose}
    caution={t('Point cloud preview. Scale and orientation are unverified. No tape plan.')}/>
}

export function StudioPreview({onLaunch,onRoom,beforeModels,session,scan,onClose,onStock,tapeReady}:CameraTape & Capture & {session:SessionThing;scan:LiveScan;onClose:()=>void}){
  const subject=useMemo(()=>{
    const plan=roomGuide(session)
    const meta=session.features.twin.properties.scans.find(m=>m.id===scan.meta.id&&m.visible&&m.toKey)
    return plan&&meta?{plan,scan:{object:scan.object,meta},floorY:-session.features.site.properties.floorToCenter}:null
  },[session,scan])
  return <CameraPreview subject={subject} onClose={onClose} onLaunch={onLaunch} onRoom={onRoom} beforeModels={beforeModels} tapeSession={session} onStock={onStock} tapeReady={tapeReady} caution={sourceNotice(session)??undefined}/>
}
