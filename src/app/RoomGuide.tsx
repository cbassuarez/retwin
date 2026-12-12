import { useEffect, useMemo, useRef, useState } from 'react'
import { roomGuide, reach, checkSpan, distance, nearestCorner, type FloorPoint, type RoomGuide as Plan } from '../lib/roomGuide'
import { witnessIndices } from '../lib/roomControl'
import { RoomChecks } from './RoomChecks'
import { roomUSDZ } from '../lib/roomMesh'
import { placeXR } from '../lib/roomXR'
import { laneSideWords } from '../lib/tape'
import type { AppCtx } from './ctx'
import { Close, ChevronLeft, ChevronRight, Download } from './icons'
import { Dialog, fmtLen } from './ui'
import { TransferActions } from './PhoneTransfer'
import '../styles/roomGuide.css'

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
  }} role="img" aria-label={'Top view. Point ' + (index+1) + (r.onLine ? ' on' : ' ' + r.side) + ' the line from A to B.'}>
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
  const len = (m:number) => +fmtLen(m,unit) + ' ' + unit
  const measured = Number(reading) * (unit==='in' ? .0254 : .001)
  const error = measured - check.length
  const last = index === corners.length-1
  const previous = index > 0 ? corners[index-1] : undefined
  const target = r.onLine ? 'On the baseline' : r.square ? 'Square to the baseline' : 'Where the two arcs meet'
  return <div className="rg-tape">
    <div className="rg-row">
      <h3>Mark the floor</h3>
      <button className="rg-unit num" onClick={()=>{setReading('');setUnit(unit==='in'?'mm':'in')}} aria-label={'Switch to ' + (unit==='in'?'millimetres':'inches')}>{unit==='in'?'Use mm':'Use inches'}</button>
    </div>
    <p>Set A (one ring) and B (two rings) <strong className="num">{len(plan.span)}</strong> apart, {tall?'top to bottom':'left to right'} as shown. Keep them fixed for every point.</p>
    {plan.clearance > 0 && <div className="rg-clearance">
      <p>{plan.compact ? 'Use a square where the arcs meet at a shallow angle.' :
        'Leave ' + len(plan.clearance) + (tall ? ' to the right of' : ' below') + ' the outline for a clearer intersection.'}</p>
      <button onClick={()=>{select(0);setReading('');toggle()}}>{plan.compact ? 'Move A–B outside' : 'Keep A–B inside'}</button>
    </div>}
    <Diagram plan={plan} index={index} select={select}/>
    {corners.length>20 && <div className="rg-jump">
      <label>Tap the drawing or go to point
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
      <button disabled={!index} onClick={()=>select(index-1)} aria-label="Previous point"><ChevronLeft /></button>
      <div aria-live="polite">
        <strong>Point {index+1} of {corners.length}</strong>
        <span title={p.line.label}>{p.line.label} · {p.vertex+1}</span>
      </div>
      <button disabled={last} onClick={()=>select(index+1)} aria-label="Next point"><ChevronRight /></button>
    </div>
    <dl className="rg-reach">
      <div><dt>{r.square?'Along A → B':'From A'}</dt><dd className="num">{len(r.square?r.along:r.fromA)}</dd></div>
      <div><dt>{r.square?'Perpendicular':'From B'}</dt><dd className="num">{len(r.square?r.offset:r.fromB)}</dd></div>
    </dl>
    <p><strong>{target}{!r.onLine && ', '+r.side+' A–B'}.</strong> {r.square && !r.onLine ? 'Use a square for this shallow angle. ' : ''}
      {side==='center' ? 'Centre the tape on the mark.' : 'Put the tape edge on the mark, with the tape '+laneSideWords(side)+'.'}</p>
    {previous && <p>Check the straight distance from point {index} <b className="num">{len(distance(p,previous))}</b>.</p>}
    {last && <div className="rg-check">
      <h3>Check the span</h3>
      <label>Measure between points {check.first+1} and {check.second+1}. Expect <b className="num">{len(check.length)}</b>.
        <input className="field-input num" type="number" min="0" step="any" inputMode="decimal"
          placeholder={'Measured length in ' + unit} value={reading} onChange={e=>setReading(e.target.value)} />
      </label>
      <p role="status">{!reading ? 'This checks one distance. It cannot detect a shifted layout.' :
        !(measured>0) ? 'Enter a positive length.' :
        Math.abs(error) > limit ? 'Off by ' + len(Math.abs(error)) + '. Recheck A–B and both points before taping.' :
        'Within ' + fmtLen(limit,unit,unit==='mm'?2:3) + ' ' + unit + ' on this span only. Check other marks independently.'}</p>
      <button className="rg-again" onClick={()=>select(0)}>Review from point 1</button>
    </div>}
  </div>
}

// AR Quick Look expects an image as the sole child of a rel=ar link.
const thumbnail = 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 44"><text x="128" y="28" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="500" font-size="16" fill="white">View on your floor</text></svg>')

function Preview({ plan, verify, unit }: { plan: Plan; verify?:()=>void; unit:AppCtx['units'] }) {
  const [apple] = useState(()=>document.createElement('a').relList.supports?.('ar') ?? false)
  const [xr, setXR] = useState(false)
  const [measured, setMeasured] = useState(false)
  const [asset, setAsset] = useState<{plan: Plan; href: string}>()
  const url = asset?.plan === plan ? asset.href : ''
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
    if (!apple) navigator.xr?.isSessionSupported('immersive-ar').then(supported=>{
      if (!cancelled) setXR(supported)
    }).catch(()=>{})
    setAsset(undefined)
    if (!xr && plan.corners.length <= 10000) {
      void roomUSDZ(plan).then(blob=>{
        if (cancelled) return
        href = URL.createObjectURL(blob)
        setAsset({plan,href})
      }).catch(()=>{ if (!cancelled) setError('Could not make the AR file. Use the floor measurements below.') })
    }
    return ()=>{ cancelled = true; if (href) URL.revokeObjectURL(href) }
  },[plan,apple,xr])
  useEffect(()=>()=>controller.current?.abort(),[])
  async function start() {
    controller.current = new AbortController()
    setBusy(true)
    setError('')
    try {
      await placeXR(plan,{root:overlay.current!,accept:accept.current!,hint:hint.current!,reset:reset.current!,exit:exit.current!},controller.current.signal,measured)
    } catch {
      setError('AR could not start. Check camera permission or use the measurements below.')
    } finally { setBusy(false) }
  }
  return <div className="rg-preview">
    {xr && plan.span>=.5 && <label className="rg-mode">
      <input type="checkbox" disabled={busy} checked={measured} onChange={e=>setMeasured(e.target.checked)}/>
      Use two marks
    </label>}
    {xr ? <button className="rg-launch" disabled={busy} onClick={start}>{busy?'Opening camera…':'View on your floor'}</button> :
      apple && url ? <a className="rg-launch" rel="ar" href={url+'#allowsContentScaling=0'}><img src={thumbnail} alt="View on your floor"/></a> :
      url ? <a className="rg-export" href={url} download="retwin-floor.usdz"><Download size={18}/>Save 1:1 model for iPhone · USDZ</a> :
      !error && <p>{plan.corners.length > 10000 ? 'For a large plan, use the field app or the measurements below.' : 'Preparing the floor preview…'}</p>}
    {error && <p role="alert">{error}</p>}
    <p>{xr ? measured ? 'Mark A and B '+fmtLen(plan.span,unit)+' '+unit+' apart. Sight A, B, then both again from a different angle.' :
      'Set the centre, then aim 2 m toward the plan’s right.' : apple ? 'Move slowly over a clear, level floor.' : 'Open in Quick Look on iPhone at 100%.'}
      {verify ? ' Set A and B with a tape before checking the diamonds.' : ' Verify with a tape measure.'}</p>
    {verify && <button className="rg-verify-open" onClick={verify} disabled={busy}>Check placement <ChevronRight/></button>}
    <div ref={overlay} className="rg-xr">
      <button ref={exit}>Exit AR</button>
      <div>
        <p ref={hint} role="status" />
        <button ref={reset}>Reset</button>
        <button ref={accept} className="rg-launch">Set centre</button>
      </div>
    </div>
  </div>
}

export function RoomGuide({ctx, focus, close, tags, wall}:{
  ctx: AppCtx; focus: number; close: ()=>void; tags: ()=>void; wall: ()=>void
}) {
  const {session,units} = ctx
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
  return <Dialog labelledBy="rg-title" className="rg" onClose={checking?()=>showChecks(false):close}>
    <header className="rg-row">
      <h2 id="rg-title" tabIndex={-1} data-autofocus>Place in room</h2>
      <button onClick={close} aria-label="Close"><Close/></button>
    </header>
    <div className="rg-scroll" ref={scroll}>
      {checking && plan && spots.length>0 && <RoomChecks plan={plan} spots={spots} unit={unit} limit={limit} back={()=>showChecks(false)}
        diagram={(i,select)=><Diagram plan={plan} index={spots[i]} spots={spots} select={select}/>}/>}
      <div hidden={checking}>
      {plan ? <>
        {mixed && <p>Showing floor lines only. Use Advanced for walls.</p>}
        <Preview plan={plan} unit={unit} verify={spots.length?()=>showChecks(true):undefined}/>
        <Measures plan={plan} toggle={()=>setCompact(!compact)} initial={Math.max(start,0)} unit={unit} setUnit={setUnit} limit={limit}/>
        <details>
          <summary>Use Retwin Field on a phone</summary>
          <p>Already have the preview app? Open this plan there. Set the centre and direction or choose Use two marks for repeat sightings. {plan.compact && 'The native app uses the outside A–B marks. Switch back before transferring.'}</p>
          <TransferActions session={session} report={false}/>
        </details>
      </> : <p>Add a floor line with two distinct points in Lines to place this plan.</p>}
      <details>
        <summary>Advanced · Printed tags</summary>
        <p>Use measured references to return to the same position and check camera alignment.</p>
        {!mixed && plan && <button data-preload="placement" onClick={tags}>{placed?'Edit placement':'Survey with floor tags'} <ChevronRight/></button>}
        {!placed && <button onClick={wall}>Wall camera <ChevronRight/></button>}
        <button onClick={()=>{close();ctx.openTagSheet()}}>Print tags <ChevronRight/></button>
      </details>
      </div>
    </div>
  </Dialog>
}
