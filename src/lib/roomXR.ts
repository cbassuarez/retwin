/// <reference types="webxr" />
import { t as msg, displayMeasure } from '../i18n'
import { HemisphereLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { XRRoom } from './xrRoom'
import { projectRoom } from './roomDrawing'
import { Walk, type SpatialOverlay } from './xrPlacement'
import { FloorAim, direction, planeFloor, type DetectedPlane, type Hit } from './floorAim'
import { anchorShift, controlIssue, controlLimit, fitControl, witnessIndices } from './roomControl'
import { disposeRoom, roomMesh } from './roomMesh'
import { DepthOcclusion, depthRequest, hideDepthFromThree } from './xrDepth'
import type { RoomGuide } from './roomGuide'

const frameLimit = 350

function tracked(p: XRPose | null | undefined): p is XRPose {
  if (!p || p.emulatedPosition) return false
  const { position, matrix } = p.transform
  return matrix.length === 16 && matrix.every(Number.isFinite) &&
    [position.x, position.y, position.z].every(Number.isFinite)
}

function detectedPlanes(frame: XRFrame, space: XRReferenceSpace) {
  const found: DetectedPlane[] = []
  for (const plane of frame.detectedPlanes ?? []) {
    const pose = frame.getPose(plane.planeSpace, space)
    if (tracked(pose)) found.push({ matrix: pose.transform.matrix, polygon: plane.polygon, label: plane.semanticLabel })
  }
  return found
}

export type XRControls = { root: HTMLElement; accept: HTMLButtonElement; reset: HTMLButtonElement; exit: HTMLButtonElement; hint: HTMLElement; spatial?:SpatialOverlay }

// Call directly from a tap. DOM overlay keeps the explicit accept button out
// of the sight line and prevents a pinch or an accidental screen tap placing it.
export async function placeXR(plan: RoomGuide, controls: XRControls, signal: AbortSignal, measured = false) {
  const {root, accept, reset, exit, hint} = controls
  const overlay=!measured ? controls.spatial : undefined
  const session = await navigator.xr!.requestSession('immersive-ar', {
    requiredFeatures:['hit-test','dom-overlay'], optionalFeatures:overlay?['anchors','camera-access','plane-detection','depth-sensing']:['anchors','plane-detection'], domOverlay:{root},
    ...(overlay ? { depthSensing: depthRequest } : {}),
  } as XRSessionInit)
  if (signal.aborted) { await session.end(); return }
  // Real objects in front of the grid and tape hide them.
  const occlusion = hideDepthFromThree(session) && session.depthUsage === 'cpu-optimized' && session.depthDataFormat
    ? new DepthOcclusion(session.depthDataFormat) : undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let stopping = false
  let renderer: WebGLRenderer | undefined
  let source: XRHitTestSource | undefined, space: XRReferenceSpace | null = null
  let anchor: XRAnchor | undefined
  let origin: Hit | null = null, pending = false, ended = false
  let fixed: {center:Hit; yaw:number; base:Hit; baseYaw:number} | null = null
  const hits: Hit[] = []
  const spots = witnessIndices(plan)
  const maxShift = measured ? controlLimit(plan.span) : .025
  let warning = ''
  const first = measured ? msg("Set A") : msg("Set center")
  let capturedAt = -Infinity, generation = 0, lastFrame = -Infinity
  const mesh = roomMesh(plan,!overlay)
  let walk:Walk|undefined
  let measuredRoom = measured ? new XRRoom() : undefined
  let drawing:ReturnType<Walk['drawing']>
  const aim = new FloorAim()
  function clear() { resetPlacement(false) }
  function resetPlacement(keepRoom:boolean) {
    if (measuredRoom) measuredRoom = new XRRoom()
    walk?.reset(keepRoom)
    releaseLock()
  }
  function releaseLock() {
    generation++
    try { anchor?.delete() } catch { /* The XR session may have already released it. */ }
    anchor = undefined
    origin = fixed = null
    hits.length = 0
    warning = ''
    pending = mesh.visible = false
    capturedAt = -Infinity
    aim.reset()
    accept.disabled = true
    accept.hidden = false
    root.dataset.fixed = 'false'
    delete root.dataset.anchor
    if(walk)return
    accept.textContent = first
    hint.textContent = measured ? msg("Aim at A on the floor. Hold still.") : msg("Aim at the center of the layout on a level floor. Hold still.")
  }
  function reject(reason:string,keepRoom=false) {
    resetPlacement(keepRoom)
    const repeat = /^The two sightings of ([AB]) differ by ([\d.]+ mm)\.$/.exec(reason)
    const span = /^A–B reads ([\d.]+ mm) (long|short)\. Check the spacing with a tape\.$/.exec(reason)
    const detail = repeat
      ? msg('The two sightings of {target} differ by {gap}.', {target:repeat[1], gap:displayMeasure(repeat[2])})
      : span ? msg(span[2]==='long' ? 'A–B reads {gap} long. Check the spacing with a tape.' : 'A–B reads {gap} short. Check the spacing with a tape.', {gap:displayMeasure(span[1])})
      : msg(reason)
    warning = detail+' '+msg('Start again.')
    hint.textContent = warning
  }
  const stop = () => {
    if (ended || stopping) return
    stopping = true
    clear()
    hint.textContent = msg("Preview stopped. Check the floor again before marking.")
    void session.end().catch(cleanup)
  }
  let finish: () => void
  const done = new Promise<void>(resolve => { finish = resolve })
  function cleanup() {
    if (ended) return
    ended = true
    clearTimeout(watchdog)
    clear()
    source?.cancel()
    space?.removeEventListener('reset',clear)
    session.removeEventListener('visibilitychange',clear)
    signal.removeEventListener('abort',stop)
    renderer?.setAnimationLoop(null)
    walk?.dispose()
    renderer?.dispose()
    occlusion?.dispose()
    disposeRoom(mesh)
    root.classList.remove('running')
    accept.onclick = reset.onclick = exit.onclick = null
    finish()
  }
  session.addEventListener('end',cleanup,{once:true})
  signal.addEventListener('abort',stop,{once:true})
  try {
    if (!session.domOverlayState || !session.requestHitTestSource) throw Error('Overlay missing')
    renderer = new WebGLRenderer({alpha:true,antialias:true})
    renderer.xr.enabled = true
    renderer.xr.setReferenceSpaceType('local')
    await renderer.xr.setSession(session)
    if (ended) return
    space = renderer.xr.getReferenceSpace()
    const viewer = await session.requestReferenceSpace('viewer')
    if (ended) return
    source = await session.requestHitTestSource({space:viewer})
    if (ended) { source?.cancel(); return }
    if (!source || !space) throw Error('No floor tracking')
    const scene = new Scene(), camera = new PerspectiveCamera()
    scene.add(mesh,new HemisphereLight(0xffffff,0xffffff,2.8))
    if(occlusion)scene.add(occlusion.mesh)
    if(overlay)walk=new Walk(plan,root,overlay,mesh,hint,accept,session,renderer,scene)
    if(walk&&occlusion)walk.occluded=true
    space.addEventListener('reset',clear)
    session.addEventListener('visibilitychange',clear)
    accept.onclick = () => {
      if(accept.disabled)return
      if(walk?.tray){walk.pick();return}
      if(fixed&&walk)walk.advance()
      else capturedAt = performance.now()
    }
    if(overlay?.tools)overlay.tools.edit.onclick=()=>{
      if(!walk||!fixed||ended||stopping)return
      // Retire any outstanding anchor creation before accepting another
      // placement. Keep the room map, grid, appearance and checked pose.
      releaseLock()
      walk.edit()
    }
    reset.onclick = clear
    exit.onclick = () => {
      // Capture before stop() releases the room and anchor. An abort,
      // watchdog expiry or lost reference space must never produce a map.
      if(fixed && mesh.visible && !signal.aborted && !stopping && !ended && session.visibilityState==='visible') {
        drawing = walk?.drawing()
        if (measuredRoom) {
          // Exiting a new placement without coverage must retire the old map.
          drawing = measuredRoom.valid ? projectRoom(measuredRoom.floors, measuredRoom.observedWalls,
            plan.center, mesh.position, mesh.rotation.y) : {floors:[],walls:[]}
        }
      }
      stop()
    }
    root.classList.add('running')
    clear()
    // Tracking has started, and has since been lost.
    let seen = false, lost = false
    function update(time: number, frame: XRFrame) {
      const pose = frame.getViewerPose(space!)
      const validTime = Number.isFinite(time) && time >= 0 && time > lastFrame
      if (!validTime || (seen && time - lastFrame > frameLimit) || !tracked(pose) || session.visibilityState !== 'visible') {
        if (validTime) lastFrame = time
        // A camera that is still starting keeps its first instruction.
        if (!seen) return
        clear()
        lost = true
        hint.textContent = msg("Find the floor again. Move slowly in good light.")
        return
      }
      lastFrame = time
      seen = true
      // Back to the first instruction, which asks to hold still over the floor.
      if (lost) { lost = false; clear() }
      let baseYaw = 0, position: Hit | null = origin
      if (anchor) {
        const base = frame.getPose(anchor.anchorSpace,space!)
        if (!tracked(base) || base.transform.matrix[5] < .995) {
          reject('Lost floor tracking.')
          return
        }
        position = base.transform.position
        baseYaw = -Math.atan2(base.transform.matrix[2],base.transform.matrix[0])
      }
      if (origin && position) {
        // Freeze both the frame and the accepted observations. Re-reading
        // a moving anchor as the first sight would erase evidence of drift.
        const offset = fixed ? { x:fixed.center.x-fixed.base.x, y:0, z:fixed.center.z-fixed.base.z } : null
        const shift = fixed && offset ?
          anchorShift(plan,offset,fixed.base,position,baseYaw-fixed.baseYaw,fixed.yaw) :
          Math.hypot(position.x-origin.x,position.y-origin.y,position.z-origin.z) +
            2*Math.abs(Math.sin(baseYaw/2))*Math.hypot(plan.width,plan.depth,plan.clearance)
        if (!Number.isFinite(shift) || shift > maxShift) {
          reject('The anchor shifted.')
          return
        }
        if (fixed && offset) {
          const turn = baseYaw-fixed.baseYaw, c = Math.cos(turn), s = Math.sin(turn)
          mesh.position.set(position.x+c*offset.x+s*offset.z,
            position.y+fixed.center.y-fixed.base.y, position.z-s*offset.x+c*offset.z)
          mesh.rotation.y = fixed.yaw+turn
          mesh.visible = true
          if (measuredRoom) {
            const hit=frame.getHitTestResults(source!)[0]?.getPose(space!)
            measuredRoom.observe(frame,space!,pose.transform.position,tracked(hit)?hit:null,time,mesh.position.y)
          }
          if(walk){
            const hit=frame.getHitTestResults(source!)[0]?.getPose(space!)
            if(!walk.supported(frame,space!,pose,tracked(hit)?hit:null,time)){
              // Keep the obstructing evidence while the reference space is valid.
              reject('The floor or wall changed. Scan again.',true)
              return
            }
            walk.check(frame,pose)
          }
          return
        }
      }
      if (pending) return
      const floor = frame.getHitTestResults(source!)[0]?.getPose(space!)
      const at = tracked(floor) ? floor.transform.position : null, up = floor?.transform.matrix[5] ?? 0
      // Marks need a steady aim. Placement can also start from a detected floor plane.
      const stable = aim.observe(time, at, up, pose.transform.position) ??
        (walk && at ? planeFloor(at, up, pose.transform.position, detectedPlanes(frame, space!)) : null)
      const heading = position && stable ? direction(position,stable) : null
      const pressed = performance.now() - capturedAt < 180
      capturedAt = -Infinity
      if(walk){
        walk.preview(pose,tracked(floor)?floor:null,stable,time,frame,space!)
        if(!walk.proposal||!pressed||accept.disabled)return
        const {center,yaw}=walk.proposal
        origin={...center}
        fixed={center:{...center}, yaw, base:origin,baseYaw:0}
        root.dataset.fixed='true'
        walk.locked()
        root.dataset.anchor='local'
        if(frame.createAnchor&&typeof XRRigidTransform!=='undefined'){
          const token=generation
          try {
            void frame.createAnchor(new XRRigidTransform(origin),space!).then(a=>{
              if(token!==generation){a.delete();return}
              anchor=a
              root.dataset.anchor='tracked'
            }).catch(()=>{ /* The local preview stays explicitly labeled. */ })
          } catch { /* Some devices expose anchors but cannot create one here. */ }
        }
        return
      }
      accept.disabled = !stable || (!measured && !!position && !heading)
      const target = hits.length % 2 ? 'B' : 'A'
      const message = measured ?
        msg(hits.length<2?'{step} of 4 · Aim at {target}. Hold still over the physical mark.':'{step} of 4 · Return to {target}. Hold still over the physical mark.',{step:hits.length+1,target}) :
        !position ? msg("Aim at the layout center on the floor. Hold still.") :
        heading ? msg('Plan right · {distance} m from center. Aim for 2 m or more.',{distance:displayMeasure(heading.span.toFixed(2))}) :
        msg("Aim along the plan’s right axis on the same floor. Move at least 0.5 m from center.")
      const instruction = warning ? warning+' '+message : message
      if (hint.textContent !== instruction) hint.textContent = instruction
      if (!pressed || !stable || accept.disabled) return
      aim.reset()
      warning = ''
      accept.disabled = true
      if (measured) {
        hits.push(stable)
        const issue = controlIssue(plan,hits)
        if (issue) { reject(issue); return }
        accept.textContent = [msg("Set A"),msg("Set B"),msg("Recheck A"),msg("Recheck B")][hits.length] ?? msg("Done")
      }
      if (!origin) {
        origin = stable
        if (!measured) accept.textContent = msg("Set direction")
        if (frame.createAnchor) {
          const token = generation
          pending = true
          void frame.createAnchor(new XRRigidTransform(stable),space!).then(a => {
            if (token === generation) anchor = a
            else a.delete()
          }).catch(()=>{ /* The local reference space still supports a preview. */ })
            .finally(()=>{ if (token === generation) pending = false })
        }
        return
      }
      if (!position) return
      let note = ''
      if (measured) {
        if (hits.length < 4) return
        const fit = fitControl(plan,hits[0],hits[1],hits[2],hits[3])
        if (!fit.ok) { reject(fit.reason); return }
        fixed = {center:fit.center, yaw:fit.yaw, base:position, baseYaw}
        note = msg('Repeat gap {gap} mm.',{gap:displayMeasure((fit.closure*1000).toFixed(1))})+' '
      } else if (heading) {
        fixed = {center:position, yaw:heading.yaw, base:position, baseYaw}
      } else return
      root.dataset.fixed = 'true'
      accept.hidden = true
      hint.textContent = msg(anchor ? 'Anchored preview.' : 'Unanchored preview.') + ' ' + note +
        (spots.length ? msg("Mark the diamond centers. Exit AR to check them with a tape measure.") : msg("Check the far edge with a tape measure before marking."))
    }
    const display = renderer
    display.setAnimationLoop((time,frame) => {
      if (ended || stopping) return
      // three.js also runs this loop on the page's own animation frames, which
      // carry no XR frame. Chrome pauses those in an immersive session, and the
      // iPhone app's web view does not. Only a frame without a session ends it.
      if (!frame) { if (!display.xr.isPresenting) stop(); return }
      // No callback means the compositor might keep displaying the last
      // placement. Request session exit even if no new frame ever arrives.
      clearTimeout(watchdog)
      watchdog = setTimeout(stop, frameLimit)
      try {
        update(time,frame)
        walk?.tick()
        if (occlusion) {
          const view = frame.getViewerPose(space!)?.views[0]
          let depth: XRCPUDepthInformation | null | undefined
          try { depth = view && frame.getDepthInformation(view) } catch { depth = undefined }
          occlusion.update(depth, view, view && session.renderState.baseLayer?.getViewport(view) || undefined)
        }
        display.render(scene,camera)
        walk?.magnify(display.domElement)
      } catch { stop() }
    })
    await done
    return signal.aborted ? undefined : drawing
  } catch (error) {
    if (!ended) await session.end().catch(cleanup)
    throw error
  } finally { cleanup() }
}
