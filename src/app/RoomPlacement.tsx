import { t as msg, displayMeasure } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { checkNextView, combineViews, defaultPlacement, farCheck, floorView, longest, mapIssue, surveyModel, type FloorMap, type FloorMark, type FloorView } from '../lib/floorMap'
import { MAX_FRAME_AGE_MS } from '../lib/fieldFrames'
import { intrinsicsFromHfov } from '../lib/camera'
import { footprintBounds } from '../lib/drawing'
import { move, type Transform } from '../lib/registration'
import { detectTags } from '../lib/vision'
import { floorPrintIds } from '../lib/tags'
import { measure, metres, unitValue, type Units } from '../lib/units'
import type { LayoutLine } from '../lib/session'
import { ChevronLeft, Printer } from './icons'
import type { AppCtx } from './ctx'
import '../styles/placement.css'

function placementError(error:string) {
  const gap = /^The gap between tags (\d+) and (\d+) changed\. Check both prints\. Start over if either moved\.$/.exec(error)
  return gap ? msg('The gap between tags {a} and {b} changed. Check both prints. Start over if either moved.', { a: gap[1], b: gap[2] }) : msg(error)
}

const deg=180/Math.PI
const offset=(m:number,units:Units,positive:string,negative:string)=>displayMeasure(measure(Math.abs(m),units))+
  (unitValue(m,units)===0 ? '' : ' '+msg(m>0?positive:negative))

// Keep the original survey in metres and radians. Only a user edit converts a
// displayed number back, and a partially typed decimal is never rounded away.
function PlacementInput({ value, unit, onChange, ...props }: {
  value: number; unit: Units | '°'; onChange: (value:number)=>void
  disabled?: boolean; className?: string; inputMode?: 'decimal'; placeholder?: string
}) {
  const [draft, setDraft] = useState<{ text: string; unit: Units | '°'; value: number }>()
  const text = draft && draft.unit === unit && Object.is(draft.value,value)
    ? draft.text
    : !Number.isFinite(value) ? '' : unit === '°' ? +(value*deg).toFixed(2) : unitValue(value,unit)
  return <input {...props} type="number" step="any" value={text} onChange={e=>{
    const n = e.currentTarget.valueAsNumber
    const next = unit === '°' ? n/deg : metres(n,unit)
    setDraft({ text:e.currentTarget.value, unit, value:next })
    onChange(next)
  }} />
}

function Preview({lines,marks,placement,check}:{lines:LayoutLine[];marks:FloorMark[];placement:Transform;check?:ReturnType<typeof farCheck>}) {
  const t=[placement.x,placement.z,placement.angle].every(Number.isFinite)?placement:{x:0,z:0,angle:0}
  const b=footprintBounds(lines)!
  const pts=[...marks,...[b.left,b.right].flatMap(x=>[b.near,b.far].map(z=>move({x,z},t)))]
    .filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.z))
  const x0=Math.min(...pts.map(p=>p.x)), x1=Math.max(...pts.map(p=>p.x))
  const z0=Math.min(...pts.map(p=>p.z)), z1=Math.max(...pts.map(p=>p.z))
  const k=Math.min(420/Math.max(.1,x1-x0),216/Math.max(.1,z1-z0))
  const X=(x:number)=>240+k*(x-(x0+x1)/2), Z=(z:number)=>134+k*(z-(z0+z1)/2)
  return <svg className="room-plot" viewBox="0 0 480 268" role="img" aria-label={msg("Full-scale plan in blue, numbered floor tags in black")}>
    <defs><pattern id="room-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#d7e0e8" /></pattern></defs>
    <path fill="url(#room-grid)" d="M0 0H480V268H0Z" />
    <g fill="none" stroke="#1555ad" strokeWidth="3" strokeLinejoin="round" transform={`translate(${X(t.x)} ${Z(t.z)}) rotate(${t.angle*deg})`}>
      {lines.map(l=><polyline key={l.id} points={l.pts.map(([x,,z])=>(k*x).toFixed(2)+','+(k*z).toFixed(2)).join(' ')} />)}
      <path d="M-8 0H8M0 -9V9" stroke="#c53609"/><circle r="4" fill="#fff" stroke="#c53609" strokeWidth={2}/>
    </g>
      {marks.map((m,i)=>Number.isFinite(m.x+m.z+m.angle)&&<g key={i} transform={`translate(${X(m.x)} ${Z(m.z)})`}>
      <rect x="-13" y="-13" width="26" height="26" fill="#142433"/>
      <path transform={'rotate('+m.angle*deg+')'} fill="#142433" d="M-5 -15H5L0 -21Z"/>
        <text textAnchor="middle" y="5" fontSize="13" fill="#fff">{Number.isInteger(m.id)?m.id:'?'}</text>
    </g>)}
      {check && <path transform={`translate(${X(check.x)} ${Z(check.z)})`} d="M0 -8L8 0 0 8 -8 0Z" fill="#fff" stroke="#c53609" strokeWidth="3">
        <title>{msg('Independent check')} · {check.label}, {msg('point')} {check.index+1}</title>
      </path>}
  </svg>
}

export function RoomPlacement({ctx,close,done,print}:{ctx:AppCtx;close:()=>void;done:()=>void;print:()=>void}) {
  const { units }=ctx
  const f=ctx.session.features
  const old=f.site.properties.floorMap
  const lines=f.layout.properties.lines
  const bounds=footprintBounds(lines)!
  const centre={x:(bounds.left+bounds.right)/2,z:(bounds.near+bounds.far)/2}
  const [rows,setRows]=useState<FloorMark[]>(old?.marks ?? [])
  const [size,resize]=useState(old?.size ?? f.key.properties.scene.tags[0]?.size ?? .15)
  const [mode,setMode]=useState<FloorMap['method']>(old?.method ?? 'camera')
  const [angle,turn]=useState(old?.placement.angle??0)
  const [x,right]=useState(old?.placement.x??0)
  const [z,out]=useState(old?.placement.z??0)
  const [span,setSpan]=useState(NaN)
  const [error,warn]=useState('')
  const [saving,setSaving]=useState(false)
  const [live,camera]=useState(false)
  const [views,record]=useState<FloorView[]>([])
  const [checked,confirm]=useState(false)
  const video=useRef<HTMLVideoElement>(null)
  const image=useRef({time:-Infinity,expires:0})
  const validSize=size>=.05&&size<=.3
  const pair=rows.length?longest(rows):null
  const map:FloorMap={version:1,method:mode,placement:{x,z,angle},baseline:span,size,marks:rows}
  const issue=mapIssue(map,f.key.properties.tolerance.green) ??
    (mode==='camera' && views.length<3 && !old?.survey ? 'Start over and take three fresh views.' : undefined)
  const check=issue ? undefined : farCheck(lines,map)
  useEffect(()=>{
    if(!live) return
    let stopped=false
    let stream:MediaStream|undefined
    const display = video.current
    let frameId = 0, animationId = 0
    image.current = {time:-Infinity,expires:0}
    function seen(time:number,at:number) {
      if (Number.isFinite(time) && time > image.current.time && Number.isFinite(at))
        image.current = {time,expires:at + MAX_FRAME_AGE_MS}
    }
    function presented(at:number, frame:VideoFrameCallbackMetadata) {
      if (stopped || !display) return
      seen(frame.mediaTime, Math.min(at,frame.presentationTime))
      frameId=display.requestVideoFrameCallback(presented)
    }
    function poll(at:number) {
      if (stopped || !display) return
      seen(display.currentTime,at)
      animationId=requestAnimationFrame(poll)
    }
    async function start() {
      try{
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920}},audio:false})
        if(stopped||!video.current) {stream.getTracks().forEach(t=>t.stop());return}
        video.current.srcObject=stream
        await video.current.play()
        if (stopped || !display) return
        if ('requestVideoFrameCallback' in display) frameId=display.requestVideoFrameCallback(presented)
        else animationId=requestAnimationFrame(poll)
      }catch{if(!stopped){camera(false);warn('Camera unavailable. Check permissions or enter measured coordinates.')}}
    }
    void start()
    const hide=()=>{if(document.hidden)camera(false)}
    document.addEventListener('visibilitychange',hide)
    return ()=>{stopped=true
      if(frameId) display?.cancelVideoFrameCallback(frameId)
      cancelAnimationFrame(animationId)
      stream?.getTracks().forEach(t=>t.stop());document.removeEventListener('visibilitychange',hide)}
  },[live])

  function accept(marks:FloorMark[],method:FloorMap['method']) {
    const t=defaultPlacement(marks,centre)
    setRows(marks); right(t.x);out(t.z);turn(0);setSpan(NaN)
    setMode(method);camera(false);warn('');confirm(false)
  }
  function snap(){
    const v=video.current
    const track=(v?.srcObject as MediaStream|null)?.getVideoTracks()[0]
    if(!v?.videoWidth || v.readyState<2 || v.paused || v.ended || document.hidden ||
       !track?.enabled || track.muted || track.readyState!=='live' || performance.now()>=image.current.expires) {
      warn('Wait for a fresh camera image.');return
    }
    image.current.expires=0
    try{
      const c=document.createElement('canvas'),s=Math.min(1,1600/Math.max(v.videoWidth,v.videoHeight))
      const w=c.width=Math.round(v.videoWidth*s),h=c.height=Math.round(v.videoHeight*s)
      const g=c.getContext('2d')!
      g.drawImage(v,0,0,w,h)
      const detections=detectTags(g.getImageData(0,0,w,h).data,w,h)
      const K=intrinsicsFromHfov(w,h,f.camera.properties.hfovDeg)
      const view=floorView(detections,size,K.fx,K)
      const next=[...views,view]
      if(next.length>=3) {
        accept(combineViews(next),'camera')
        record(next)
      }
      else {checkNextView(views,view);record(next);warn('')}
    }catch(e){warn(e instanceof Error?e.message:'Try another view.')}
  }
  function measured(){
    const raw=floorPrintIds(4).map(id=>({id,x:0,z:0,angle:0,sigma:.002}))
    accept(raw,'measured')
    right(0);out(0)
    setRows(raw.map((r,i)=>i?{...r,x:NaN,z:NaN}:r))
  }
  function startOver() {camera(false);warn('');setRows([]);record([]);setSpan(NaN);confirm(false)}
  async function apply(value?:FloorMap){
    const survey=mode!=='camera' ? undefined : views.length>=3 ? {views:views.length, model:surveyModel} : old?.survey
    const confirmedAt=new Date().toISOString()
    setSaving(true)
    try {
      await ctx.commit(d=>{
        delete d.features.site.properties.roomDrawing
        if(value) d.features.site.properties.floorMap={...value,survey,confirmedAt}
        else delete d.features.site.properties.floorMap
      })
      done()
    } catch(e) {
      warn(e instanceof Error?e.message:'Could not save placement. Try again.')
      setSaving(false)
    }
  }
  return <main aria-labelledby="place-title" className="room-page">
    <header><h2 id="place-title" tabIndex={-1} autoFocus>{msg("Printed floor tags")}</h2><button onClick={close}><ChevronLeft/> {msg("Back")}</button></header>
    <div className="room-scroll">
      {!rows.length ? <>
        {live ? <>
          <video ref={video} muted playsInline autoPlay aria-label={msg("Floor camera")}/>
          <p role="status">{views.length
            ? <>{msg('Tags {tags} · Step about {distance} sideways and hold still. Keep all of them in view.',{tags:views[0].marks.map(m=>m.id).join(', '),distance:displayMeasure(measure(.3,units,0))})}</>
            : <>{msg("Start on one side. Fit all the tags in the frame and hold still. Only measurements are kept.")}</>}</p>
          <div className="room-buttons">
            <button className="crepe" onClick={startOver}>{msg("Start over")}</button>
            <button className="room-primary crepe crepe-primary" onClick={snap}>{msg('Take view {index} of 3',{index:views.length+1})}</button>
          </div>
          {views.length>0&&<button className="room-alt" onClick={()=>{record(views.slice(0,-1));warn('')}}>{msg('Retake view {index}',{index:views.length})}</button>}
        </> : <>
          <p>{msg("Lay four to eight different tags flat on a level floor around the work area. Print them at the same size. The lowest number sets the origin and its arrow points up on the plan.")}</p>
          <label>{msg('Measured black square')} · {units}
            <PlacementInput className="field-input num" inputMode="decimal" unit={units} value={size} onChange={resize} />
          </label>
          {!validSize&&<p role="alert">{msg('Measure a print between {min} and {max}.',{min:displayMeasure(measure(.05,units)),max:displayMeasure(measure(.3,units))})}</p>}
          <p>{msg("Measure the black edge, excluding the white border. You’ll need a tape measure to check one span after three views.")}</p>
          <div className="room-buttons"><button className="crepe" onClick={print}><Printer size={16}/> {msg("Print tags")}</button>
            <button className="room-primary crepe crepe-primary" disabled={!validSize} onClick={()=>{record([]);warn('');camera(true)}}>{msg("Scan floor")}</button>
          </div>
          <button className="room-alt" disabled={!validSize} onClick={measured}>{msg("Enter measured positions")}</button>
        </>}
        {error&&<p role="alert">{placementError(error)}</p>}
      </> : <>
        <Preview lines={lines} marks={rows} placement={map.placement} check={check}/>
        <p>{msg('Blue lines show the plan at file scale. Move its red origin from {tag}. Positive depth runs down the drawing, opposite the printed arrow.',{tag:Number.isInteger(rows[0].id)?msg('tag {id}',{id:rows[0].id}):msg('the first tag')})}</p>
        <div className="room-row">
          <label>{msg('Right')} · {units}<PlacementInput unit={units} value={x} onChange={v=>{right(v);confirm(false)}}/></label>
          <label>{msg('Depth')} · {units}<PlacementInput unit={units} value={z} onChange={v=>{out(v);confirm(false)}}/></label>
          <label>{msg('Clockwise')} · °<PlacementInput unit="°" value={angle} onChange={v=>{turn(v);confirm(false)}}/></label>
        </div>
        <button className="room-alt" disabled={rows.some(p=>!Number.isFinite(p.x+p.z))} onClick={()=>{
          const t=defaultPlacement(rows,move(centre,{x:0,z:0,angle:map.placement.angle}))
          right(t.x);out(t.z);confirm(false)
        }}>{msg("Center on tags")}</button>
        <details open={mode==='measured'||undefined}>
          <summary>{msg('{count} floor tags',{count:rows.length})} · {displayMeasure(measure(size,units))}</summary>
          <p>{msg("Match the numbers on your prints. Measure to each center from the first tag. Set the angle clockwise from its arrow.")}</p>
          {rows.map((r,i)=><div key={i} className="room-row">
            <label className="room-id">{msg("Tag")}<input type="number" min="0" max="249" inputMode="numeric"
              aria-label={msg('Tag number {index}',{index:i+1})} value={Number.isFinite(r.id)?r.id:''} onChange={e=>{
                const id=e.target.valueAsNumber
                setRows(rows.map((p,idx)=>idx===i?{...p,id}:p))
                setMode('measured');setSpan(NaN);confirm(false)
              }}/></label>
            {(['x','z','angle'] as const).map((k,j)=><label key={k}>{[msg("Right"),msg("Depth"),msg("Angle")][j]} · {k==='angle'?'°':units}
              <PlacementInput unit={k==='angle'?'°':units} value={r[k]} disabled={!i} onChange={val=>{
                setRows(rows.map((p,idx)=>idx===i?{...r,[k]:val}:p))
                setMode('measured');setSpan(NaN);confirm(false)
              }}/></label>)}
          </div>)}
        </details>
        {pair && <label>{msg("Measured center span")}{Number.isInteger(pair.a.id)&&Number.isInteger(pair.b.id)?', '+msg('tags {first} to {second}',{first:pair.a.id,second:pair.b.id}):''} · {units}
          <PlacementInput unit={units} inputMode="decimal" value={span} placeholder={msg("Measure independently")} onChange={v=>{setSpan(v);confirm(false)}}/></label>}
        {issue && (Number.isFinite(span)||!issue.includes('longest')) && <p role="alert">{msg(issue)}</p>}
        {check && <p><strong>{msg("Check the diamond")}</strong> · {msg('{label}, point {index}. From tag {tag}, the plan calls for {x} and {z} on the drawing. Compare with an independent mark.',{label:check.label,index:check.index+1,tag:rows[0].id,x:offset(check.x,units,'right','left'),z:offset(check.z,units,'down','up')})}</p>}
        {!issue && <label className="room-accept"><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/> {msg("I checked the origin, direction and a separate mark at the far end.")}</label>}
        {f.checks.properties.entries.length>0&&<p>{msg("Confirming starts a new check record. Earlier measurements stay in history.")}</p>}
        {error&&<p role="alert">{placementError(error)}</p>}
        <div className="room-buttons"><button className="crepe" onClick={startOver}>{msg("Start over")}</button>
          <button className="room-primary crepe crepe-primary" disabled={saving||!!issue||!checked} onClick={()=>apply(map)}>{saving?msg("Saving…"):msg("Confirm placement")}</button>
        </div>
      </>}
      {old&&<button className="room-alt" disabled={saving} onClick={()=>apply()}>{msg("Use wall reference instead")}</button>}
    </div>
  </main>
}
