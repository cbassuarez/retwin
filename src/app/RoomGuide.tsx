import { recordRoom, type RoomOutline } from '../lib/roomDrawing'
import { CameraControls, cameraNodes } from './CameraControls'
import { createPortal } from 'react-dom'
import { t as msg, displayMeasure } from '../i18n'
import { measure } from '../lib/units'
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { roomGuide, reach, checkSpan, distance, nearestCorner, type FloorPoint, type RoomGuide as Plan } from '../lib/roomGuide'
import { witnessIndices } from '../lib/roomControl'
import { RoomChecks } from './RoomChecks'
import { roomUSDZ } from '../lib/roomMesh'
import type { SpatialOverlay } from '../lib/xrPlacement'
import { placeXR } from '../lib/roomXR'
import { laneSideWords } from '../lib/tape'
import type { LiveScan } from './ctx'
import { replaceLayoutStock, storageErrorMessage, type SessionThing } from '../lib/session'
import { TapeGate, type CameraTape } from './TapeGate'
import { Mitre, paperContact } from './Mitre'
import type { AppCtx } from './ctx'
import { usePageEscape } from './useToolPages'
import { ChevronLeft, ChevronRight, Download } from './icons'
import { Smartphone } from 'lucide-react'
import { fmtLen } from './ui'
import { clipLink, offerClip } from '../lib/appClip'
import { TransferActions } from './PhoneTransfer'
import { PhoneCode } from './PhoneCode'
import { clearTape, wantsCamera, wantsTape } from './tapeIntent'
import { sourceNotice } from './sourceNotice'
import '../styles/roomGuide.css'

const StudioPreview=lazy(()=>import('./CameraPreview').then(m=>({default:m.StudioPreview})))

export function Diagram({ plan, index, select, spots }: { plan: Plan; spots?:number[]; index: number; select:(i:number)=>void }) {
  const { a, b, tall, corners, center } = plan
  const p = corners[index]
  const r = reach(plan,p)
  const extra = plan.compact ? 0 : plan.clearance
  const padX = tall ? extra : 0, padZ = tall ? 0 : extra
  const scale = Math.min(272 / (plan.width+padX), 134 / (plan.depth+padZ))
  const midX = center.x + padX/2, midZ = center.z + padZ/2
  const x = (n: number) => 168 + scale * (n - midX)
  const z = (n: number) => 92 + scale * (n - midZ)
  const xy = (v: FloorPoint) => x(v.x) + ',' + z(v.z)
  const foot = tall ? {x:a.x,z:p.z} : {x:p.x,z:a.z}
  const lines = useMemo(() => plan.runs.map(({line}) =>
    <polyline key={line.id} points={line.pts.map(([u,,v])=>x(u)+','+z(v)).join(' ')} />), [plan])
  return <svg className="rg-plan" viewBox="0 0 336 184" onClick={e=>{
    const transform = e.currentTarget.getScreenCTM()
    if (!transform) return
    const at = new DOMPoint(e.clientX,e.clientY).matrixTransform(transform.inverse())
    const cursor = {x:midX + (at.x-168)/scale, z:midZ + (at.y-92)/scale}
    if (spots) select(spots.length>1 && distance(corners[spots[1]],cursor)<distance(corners[spots[0]],cursor) ? 1 : 0)
    else select(nearestCorner(plan,cursor))
  }} role="img" aria-label={msg('Top view. Point {number} {side} the line from A to B.',{number:index+1,side:msg(r.onLine?'on':r.side)})}>
    <g fill="none" stroke="#0059bd" strokeWidth="2.5" strokeLinejoin="round">{lines}</g>
    <line x1={x(a.x)} y1={z(a.z)} x2={x(b.x)} y2={z(b.z)} stroke="#243743" strokeWidth="1.3"/>
    <polyline points={r.square ? [a,foot,p].map(xy).join(' ') : [a,p,b].map(xy).join(' ')} fill="none" stroke="#9f4610" strokeWidth="1.5" strokeDasharray="4 3"/>
    {[a,b].map((q,i) => {
      const out = i ? 16 : -16
      return <g key={i} transform={'translate('+xy(q)+')'}>
        <circle r="4.6" fill="white" stroke="#bd4b08" strokeWidth="1.7"/>
        {i===1 && <circle r="2.1" fill="none" stroke="#bd4b08" strokeWidth="1"/>}
        <text x={tall ? 0 : out} y={tall ? out+4 : 4} fontWeight="600" fontSize="13" textAnchor="middle" fill="#243743">{i?'B':'A'}</text>
      </g>
    })}
    {spots ? spots.map((v,i)=><g key={v} transform={'translate('+xy(corners[v])+')'} strokeWidth="1.8" stroke="#a84207" fill={v===index?'#ffddbc':'white'}>
      <path d="M0 -10 L10 0 0 10 -10 0 Z"/>
      {!!i && <path d="M0 -5 L5 0 0 5 -5 0 Z"/>}
      {v===index && <circle r="14" strokeWidth="1" strokeDasharray="2 2" fill="none"/>}
    </g>) : <>
    <circle cx={x(p.x)} cy={z(p.z)} r="6.4" fill="#dc5611" stroke="white" strokeWidth="2" />
    <circle cx={x(p.x)} cy={z(p.z)} r="1.6" fill="white" />
    </>}
  </svg>
}

function Measures({ plan, initial, unit, setUnit, limit, toggle }: { setUnit:(u:AppCtx['units'])=>void; plan: Plan; initial: number; toggle:()=>void; unit:AppCtx['units']; limit: number }) {
  const check = useMemo(()=>checkSpan(plan),[plan])
  const [reading,setReading] = useState('')
  const [index, select] = useState(initial)
  const { corners, tall } = plan
  const p = corners[index], r = reach(plan,p)
  const side = p.line.lane?.side ?? 'center'
  const len = (m:number) => displayMeasure(measure(m,unit,unit === 'mm' ? 1 : 2))
  const measured = Number(reading) * (unit==='in' ? .0254 : .001)
  const error = measured - check.length
  const last = index === corners.length-1
  const previous = index > 0 ? corners[index-1] : undefined
  const target = r.onLine ? msg("On the baseline") : r.square ? msg("Square to the baseline") : msg("Where the two arcs meet")
  return <div className="rg-tape">
    <div className="rg-row">
      <h3>{msg("Mark the floor")}</h3>
      <button className="rg-unit num" onClick={()=>{setReading('');setUnit(unit==='in'?'mm':'in')}} aria-label={msg(unit==='in'?'Switch to millimeters':'Switch to inches')}>{unit==='in'?msg("Use mm"):msg("Use inches")}</button>
    </div>
    <p>{msg("Set A (one ring) and B (two rings)")} <strong className="num">{len(plan.span)}</strong> {msg('apart, {order} as shown. Keep them fixed for every point.',{order:msg(tall?'top to bottom':'left to right')})}</p>
    {plan.clearance > 0 && <div className="rg-clearance">
      <p>{plan.compact ? msg("Use a square where the arcs meet at a shallow angle.") :
        msg(tall?'Leave {distance} to the right of the outline for a clearer intersection.':'Leave {distance} below the outline for a clearer intersection.',{distance:len(plan.clearance)})}</p>
      <button onClick={()=>{select(0);setReading('');toggle()}}>{plan.compact ? msg("Move A–B outside") : msg("Keep A–B inside")}</button>
    </div>}
    <Diagram plan={plan} index={index} select={select}/>
    {corners.length>20 && <div className="rg-jump">
      <label>{msg("Tap the drawing or go to point")}
        <input key={index} type="number" inputMode="numeric" min={1} max={corners.length} defaultValue={index+1}
          onFocus={e=>e.currentTarget.select()} onKeyDown={e=>{if (e.key==='Enter') e.currentTarget.blur()}}
          onBlur={e=>{
            const n = e.currentTarget.valueAsNumber
            if (Number.isInteger(n) && n>=1 && n<=corners.length) select(n-1)
            else e.currentTarget.value = String(index+1)
          }}/>
      </label>
    </div>}
    <div className="rg-row rg-nav">
      <button disabled={!index} onClick={()=>select(index-1)} aria-label={msg("Previous point")}><ChevronLeft /></button>
      <div aria-live="polite">
        <strong>{msg('Point {index} of {count}',{index:index+1,count:corners.length})}</strong>
        <span title={p.line.label}>{p.line.label} · {p.vertex+1}</span>
      </div>
      <button disabled={last} onClick={()=>select(index+1)} aria-label={msg("Next point")}><ChevronRight /></button>
    </div>
    <dl className="rg-reach">
      <div><dt>{r.square?msg("Along A → B"):msg("From A")}</dt><dd className="num">{len(r.square?r.along:r.fromA)}</dd></div>
      <div><dt>{r.square?msg("Perpendicular"):msg("From B")}</dt><dd className="num">{len(r.square?r.offset:r.fromB)}</dd></div>
    </dl>
    <p><strong>{target}{!r.onLine && ', '+msg(r.side)+' A–B'}.</strong> {r.square && !r.onLine ? msg('Use a square for this shallow angle.')+' ' : ''}
      {side==='center' ? msg("Center the tape on the mark.") : msg('Put the tape edge on the mark, with the tape {side}.',{side:msg(laneSideWords(side))})}</p>
    {previous && <p>{msg('Check the straight distance from point {index}',{index})} <b className="num">{len(distance(p,previous))}</b>.</p>}
    {last && <div className="rg-check">
      <h3>{msg("Check the span")}</h3>
      <label>{msg('Measure between points {a} and {b}. Expect',{a:check.first+1,b:check.second+1})} <b className="num">{len(check.length)}</b>.
        <input className="field-input num" type="number" min="0" step="any" inputMode="decimal"
          placeholder={msg('Measured length in {unit}',{unit})} value={reading} onChange={e=>setReading(e.target.value)} />
      </label>
      <p role="status">{!reading ? msg("This checks one distance. It cannot detect a shifted layout.") :
        !(measured>0) ? msg("Enter a positive length.") :
        Math.abs(error) > limit ? msg('Off by {distance}. Recheck A–B and both points before taping.',{distance:len(Math.abs(error))}) :
        msg('Within {limit} on this span only. Check other marks independently.',{limit:displayMeasure(fmtLen(limit,unit,unit==='mm'?2:3))+' '+unit})}</p>
      <button className="rg-again" onClick={()=>select(0)}>{msg("Review from point 1")}</button>
    </div>}
  </div>
}

// AR Quick Look expects an image as the sole child of a rel=ar link.
const thumbnail = () => 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 44"><text x="128" y="28" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="500" font-size="16" fill="white">'+msg('Quick Look preview')+'</text></svg>')

type PickerState = {onPicker?:(open:boolean)=>void}
type Capture = {onRoom?:(room:RoomOutline)=>void|Promise<void>;beforeModels?:()=>void|Promise<void>}
export function DirectCamera({session,scan,onLaunch,disabled,tapeReady,onStock,onPicker,onRoom,beforeModels}:CameraTape & PickerState & Capture & {session:SessionThing;scan?:LiveScan;onLaunch?:()=>void;disabled?:boolean}){
  const plan=useMemo(()=>roomGuide(session),[session])
  const meta=session.features.twin.properties.scans.find(m=>m.id===scan?.meta.id&&m.visible&&m.toKey)
  return plan?<div className="sp-direct">
    <CameraEntry session={session} onRoom={onRoom} beforeModels={beforeModels} tapeReady={tapeReady} onStock={onStock} onPicker={onPicker} direct plan={plan} measured={false} unit={session.attributes.units??'mm'} floorY={-session.features.site.properties.floorToCenter}
      scan={meta&&scan?{object:scan.object,meta}:undefined} onLaunch={onLaunch} disabled={disabled} />
  </div>:null
}

type EntryProps = CameraTape & Capture & {
  session:SessionThing; direct?:boolean; onLaunch?:()=>void; disabled?:boolean
  plan:Plan; unit:AppCtx['units']; scan:SpatialOverlay['scan']; floorY:number; measured:boolean
}

function CameraEntry(props:EntryProps & PickerState) {
  // A layout chosen in the model step opens here at its tape picker.
  const [picking, setPicking] = useState(()=>!!props.direct && !props.tapeReady && wantsTape(props.session.thingId))
  // In the iPhone app and App Clip, a plan from Safari opens straight into the camera. Its tape is already chosen.
  const [camera] = useState(()=>!!props.direct && wantsCamera(props.session.thingId))
  useEffect(()=>{if(camera)clearTape();else if(picking){clearTape();props.onPicker?.(true)}},[])// eslint-disable-line react-hooks/exhaustive-deps
  function pick(open:boolean) {setPicking(open);props.onPicker?.(open)}
  if (props.tapeReady || camera) return <Preview {...props} tapeReady autoStart={camera}/>
  return <>
    <Mitre disabled={props.disabled} onClick={()=>pick(true)}>{msg('Choose tape')}</Mitre>
    {picking && <TapeGate session={props.session} onClose={()=>pick(false)}>
      {(session,stock,select)=>{
        const plan = stock ? roomGuide(session,props.plan.compact) : props.plan
        return plan && <div className="sp-direct"><Preview {...props} session={session} plan={plan}
          onStock={roll=>{select(roll);props.onStock?.(roll)}}
          onLaunch={()=>{if(stock) props.onStock?.(stock);props.onLaunch?.()}}/></div>
      }}
    </TapeGate>}
  </>
}

function Preview({session,plan,unit,scan,floorY,measured,direct=false,onLaunch,disabled,onStock,tapeReady,onRoom,beforeModels,autoStart=false}:EntryProps & {autoStart?:boolean}) {
  // Tape can change while the original async XR session stays open.
  const capture = useRef(onRoom)
  capture.current = onRoom
  const prepareModels = useRef(beforeModels)
  prepareModels.current = beforeModels
  const running = useRef<Promise<boolean>>()
  const unsavedRoom = useRef<RoomOutline>()
  const leaving = useRef(false)
  const [apple] = useState(()=>document.createElement('a').relList.supports?.('ar') ?? false)
  const [xr, setXR] = useState<boolean>()
  const [unlocked,unlock]=useState<Plan>()
  const preview=unlocked===plan
  const [sending,send]=useState(false)
  // Safari has no WebXR. On iPhone the camera opens in the App Clip, once it exists.
  // Inside the App Clip the camera opens in place.
  const [clip]=useState(offerClip)
  // A phone has one way in, Preview placement: the same camera, with room tracking where the
  // phone has it (WebXR, or ARKit in the iPhone app and App Clip) and simulated otherwise.
  const [phone]=useState(()=>direct&&matchMedia('(pointer: coarse), (max-width: 760px)').matches)
  const [blocked,markBlocked]=useState<Plan>()
  const tracked=!!xr&&blocked!==plan
  const single=phone&&(tracked||clip||!!scan)
  const caution=sourceNotice(session)
  const [tapeOnly,showTapeOnly]=useState(false)
  const [studio,showStudio]=useState(false)
  // Invalidate synchronously. On a switch to tape only, do not offer
  // the old private scene for the frame before effect cleanup.
  const assetKey=useMemo(()=>({}),[plan,apple,xr,measured,preview,tapeOnly,scan?.object,scan?.meta,floorY])
  const [asset, setAsset] = useState<{key:object;href:string}>()
  const url = asset?.key===assetKey ? asset.href : ''
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController>()
  const overlay = useRef<HTMLDivElement>(null)
  const hint = useRef<HTMLParagraphElement>(null)
  const accept = useRef<HTMLButtonElement>(null)
  const reset = useRef<HTMLButtonElement>(null)
  const exit = useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    let cancelled = false, href = ''
    if (xr===undefined) {
      if (!navigator.xr) setXR(false)
      else void navigator.xr.isSessionSupported('immersive-ar').then(value=>{
        if (!cancelled) setXR(value)
      }).catch(()=>{if (!cancelled) setXR(false)})
    }
    setAsset(undefined)
    setError('')
    if (preview && plan.corners.length <= 10000) {
      // Only local Quick Look gets the scene. Downloads and phone plans
      // must not contain the private source mesh.
      const scene=apple && !measured && !tapeOnly ? {scan,floorY} : undefined
      void roomUSDZ(plan,measured,scene).then(blob=>{
        if (cancelled) return
        href = URL.createObjectURL(blob)
        setAsset({key:assetKey,href})
      }).catch(()=>{ if (!cancelled) setError('Could not make the AR file. Use the floor measurements below.') })
    }
    return ()=>{ cancelled = true; if (href) URL.revokeObjectURL(href) }
  },[assetKey])
  useEffect(()=>()=>controller.current?.abort(),[])
  // A camera handoff opens the camera once, when the camera is known to work.
  // Start after mount: a development remount clears the timer, not the camera.
  const auto = useRef(autoStart)
  useEffect(()=>{
    if (!auto.current || !xr || disabled) return
    const timer = setTimeout(()=>{auto.current = false;void start()})
    return ()=>clearTimeout(timer)
  },[xr,disabled])// eslint-disable-line react-hooks/exhaustive-deps
  async function openClip(){
    if(disabled||busy)return
    setBusy(true)
    setError('')
    try{
      const url=await clipLink(session)
      if(!url){setError('This plan is too large for the App Clip.');return}
      onLaunch?.()
      location.assign(url)
    }catch{setError('Retwin cannot create this file. Check the lines and measurements.')}
    finally{setBusy(false)}
  }
  function start() {
    if (running.current) return running.current
    const task = run()
    running.current = task
    void task.then(()=>{if(running.current===task)running.current=undefined})
    return task
  }
  async function run() {
    markBlocked(undefined)
    controller.current = new AbortController()
    setBusy(true)
    setError('')
    let savingRoom=false
    try {
      onLaunch?.()
      const root=overlay.current!
      const nodes = measured ? undefined : cameraNodes(root)
      const controls = nodes ? {...nodes,spatial:{scan,floorY,...nodes.spatial,tools:nodes.spatial}}
        : {root,accept:accept.current!,hint:hint.current!,reset:reset.current!,exit:exit.current!}
      const room = await placeXR(plan,controls,controller.current.signal,measured)
      if (room) {
        savingRoom=true
        unsavedRoom.current=room
        await capture.current?.(room)
        unsavedRoom.current=undefined
      }
      return !controller.current.signal.aborted
    } catch (e) {
      console.warn('AR could not start', e)
      markBlocked(plan)
      setError(savingRoom ? storageErrorMessage(e) : 'AR could not start. Check camera permission or use Advanced.')
      return false
    } finally { setBusy(false) }
  }
  async function openModels() {
    if (leaving.current) return
    leaving.current = true
    try {
      const active = running.current
      if (active) {
        // An explicit exit freezes room observations. Wait until XR has ended
        // and the caller has persisted them before unmounting its controller.
        overlay.current?.querySelector<HTMLButtonElement>('.rc-exit')?.click()
        if (!await active) return
      }
      if (unsavedRoom.current) {
        await capture.current?.(unsavedRoom.current)
        unsavedRoom.current=undefined
      }
      await prepareModels.current?.()
      location.hash = 'models'
    } catch (e) {
      setError(storageErrorMessage(e))
    } finally { leaving.current = false }
  }
  return <div className="rg-preview">
    {xr===undefined?<p role="status">{msg("Preparing camera…")}</p>:
     single?<button className="rg-launch crepe crepe-primary" {...paperContact} disabled={busy||disabled}
       onClick={()=>tracked?void start():clip?void openClip():showStudio(true)}>{busy?msg("Opening camera…"):msg("Preview placement")}</button>:
     xr?<button className="rg-launch crepe crepe-primary" {...paperContact} disabled={busy||disabled} onClick={start}>{busy?msg("Opening camera…"):msg("Open camera")}</button>:null}
    {error && <p role="alert">{msg(error)}</p>}
    {!single && direct && scan && (xr===false||blocked===plan) && <Mitre secondary={!!xr} disabled={disabled||busy}
      onClick={()=>showStudio(true)}>{msg('Preview placement')}</Mitre>}
    {!single&&direct&&(xr===false||blocked===plan)&&(clip
      ? <button className="rg-launch crepe crepe-primary" {...paperContact} disabled={busy||disabled} onClick={openClip}>{busy?msg("Opening camera…"):msg("Open camera")}</button>
      : <button className={scan || xr ? "rg-launch rg-field" : "rg-launch crepe crepe-primary"} {...paperContact} disabled={busy||disabled}
          onClick={()=>{onLaunch?.();send(true)}}><Smartphone aria-hidden/>{msg("Send to phone")}</button>)}
    {sending&&<PhoneCode session={session} onClose={()=>send(false)}/>}
    {!phone&&!xr&&xr!==undefined&&<details className="rg-unlocked" open={preview}
      onToggle={e=>{unlock(e.currentTarget.open?plan:undefined);showTapeOnly(false)}}>
      <summary>{msg("Advanced · Unlocked preview")}</summary>
      {preview&&<>
        <p>{msg("Preview only. No snapping or wall checks.")}</p>
        {apple && url && !disabled ? <a className="rg-launch" onClick={onLaunch} rel="ar" href={url+'#allowsContentScaling=0'}><img src={thumbnail()} alt={msg("Quick Look preview")}/></a> :
        !apple && url ? <a className="rg-export" href={url} download="retwin-floor.usdz"><Download size={18}/>{msg("Save for iPhone · USDZ")}</a> :
        !error && <p>{plan.corners.length > 10000 ? msg("For a large plan, use the measurements below.") : msg("Preparing the floor preview…")}</p>}
        {apple && !measured && url && <button className="sp-isolate" aria-pressed={tapeOnly} onClick={()=>showTapeOnly(!tapeOnly)}>{tapeOnly?msg('Include grid'):msg('Tape only')}</button>}
      </>}
    </details>}
    {!direct&&measured&&<p>{msg('Set A and B {span} apart.',{span:displayMeasure(fmtLen(plan.span,unit))+' '+unit})+' '+(xr?msg("Sight A, B, then both again."):msg("Align the rings with your marks."))}</p>}
    {!direct&&<p>{xr?msg("Camera checks are local estimates."):msg("Send the plan to a phone for guided tape checks.")} {msg("Verify critical marks independently.")}</p>}
    {!direct&&!measured&&scan&&<button className="rg-export" type="button" disabled={disabled||busy} onClick={()=>showStudio(true)}>{msg('Preview placement')}</button>}
    {studio&&scan&&<Suspense fallback={<p role="status">{msg('Preparing camera…')}</p>}><StudioPreview onLaunch={onLaunch} onRoom={onRoom} beforeModels={beforeModels} session={session} scan={scan} onStock={onStock} tapeReady onClose={()=>showStudio(false)}/></Suspense>}
    {!measured ? direct && tapeReady ? createPortal(<CameraControls ref={overlay} onModels={openModels} caution={caution} tapeSession={session} onStock={onStock}/>,document.body)
      : <CameraControls ref={overlay} onModels={openModels} caution={caution} tapeSession={session} onStock={onStock}/> : <div ref={overlay} className="rg-xr">
      <div className="rg-toolbar">
        <button ref={exit}>{msg("Exit AR")}</button>
      </div>
      <div>
        {caution&&<p className="sp-notice">{caution}</p>}
        <p ref={hint} role="status" />
        <button ref={reset}>{msg("Reset")}</button>
        <button ref={accept} className="rg-launch crepe crepe-primary">{msg("Place here")}</button>
      </div>
    </div>}
  </div>
}

export function RoomGuide({ctx, focus, close, tags, wall}:{
  ctx: AppCtx; focus: number; close: ()=>void; tags: ()=>void; wall: ()=>void
}) {
  const {session,units} = ctx
  const setTape:NonNullable<CameraTape["onStock"]> = stock=>ctx.patch(d=>replaceLayoutStock(d,stock))
  const [measured,setMeasured]=useState(false)
  const meta=session.features.twin.properties.scans.find(m=>m.toKey&&m.visible&&ctx.scans.some(s=>s.meta.id===m.id))
  const scan=meta&&ctx.scans.find(s=>s.meta.id===meta.id)
  const note=sourceNotice(session)
  const [compact,setCompact] = useState(false)
  const [unit,setUnit] = useState(units)
  const [checking,setChecking] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  function showChecks(v:boolean) { setChecking(v); if (scroll.current) scroll.current.scrollTop = 0 }
  const plan = useMemo(()=>roomGuide(session,compact),[session,compact])
  const lines = session.features.layout.properties.lines
  const spots = useMemo(()=>plan ? witnessIndices(plan) : [],[plan])
  const limit = Math.min(.00635,session.features.key.properties.tolerance.green)
  const placed = !!session.features.site.properties.floorMap
  const mixed = lines.some(l=>l.plane!=='floor')
  const start = plan?.corners.findIndex(p=>p.line===lines[focus]) ?? -1
  usePageEscape(checking ? () => showChecks(false) : close)
  return <main aria-labelledby="rg-title" className={checking?"rg":"rg rg-start"}>
    <header className="rg-row">
      <h2 id="rg-title" tabIndex={-1} autoFocus>{msg("Placement tools")}</h2>
      <button onClick={checking ? () => showChecks(false) : close}><ChevronLeft/> {msg("Back")}</button>
    </header>
    <div className="rg-scroll" ref={scroll}>
      {checking && plan && spots.length>0 && <RoomChecks plan={plan} spots={spots} unit={unit} limit={limit} back={()=>showChecks(false)}
        diagram={(i,select)=><Diagram plan={plan} index={spots[i]} spots={spots} select={select}/>}/>}
      <div hidden={checking}>
      {plan ? <>
        {mixed && <p>{msg("Showing floor lines only. Use Advanced for walls.")}</p>}
        {note&&<p className="sp-notice">{note}</p>}
        <CameraEntry session={session} plan={plan} onRoom={room=>ctx.commit(d=>recordRoom(d,room))} onStock={setTape} measured={measured} unit={unit} floorY={-session.features.site.properties.floorToCenter}
          scan={scan&&meta?{object:scan.object,meta}:undefined}/>
        <details>
          <summary>{msg("Continue on a phone")}</summary>
          <p>{msg("Open this layout on your phone to place, tape and check the work. The scan stays on this device.")}</p>
          {plan.compact&&<p>{msg("The app uses outside marks. Switch back before transferring.")}</p>}
          <TransferActions session={session} report={false} onStock={setTape}/>
        </details>
        <details className="rg-manual" onToggle={e=>{if(!e.currentTarget.open){setMeasured(false);setCompact(false)}}}>
        <summary>{msg("Advanced · Measure by hand")}</summary>
        {plan.span>=.5 && <label className="rg-mode">
          <input type="checkbox" checked={measured} onChange={e=>setMeasured(e.target.checked)}/>
          {msg("Use two marks in AR")}
        </label>}
        {spots.length>0&&<button className="rg-verify-open crepe crepe-primary" onClick={()=>showChecks(true)}>{msg("Check placement")} <ChevronRight/></button>}
        <Measures plan={plan} toggle={()=>setCompact(!compact)} initial={Math.max(start,0)} unit={unit} setUnit={setUnit} limit={limit}/>
        </details>
      </> : <p>{msg("Add a floor line with two distinct points in Lines to place this plan.")}</p>}
      <details>
        <summary>{msg("Advanced · Printed tags")}</summary>
        <p>{msg("Use measured references to return to the same position and check camera alignment.")}</p>
        {!mixed && plan && <button data-preload="placement" onClick={tags}>{placed?msg("Edit placement"):msg("Survey with floor tags")} <ChevronRight/></button>}
        {!placed && <button onClick={wall}>{msg("Wall camera")} <ChevronRight/></button>}
        <button onClick={ctx.openTagSheet}>{msg("Print tags")} <ChevronRight/></button>
      </details>
      </div>
    </div>
  </main>
}
