import type { useToolPages } from './useToolPages'
import { SettingsPage } from './SettingsPage'
import { PageTurn } from './PageTurn'
import { t, formatNumber, displayMeasure } from '../i18n'
import { useMemo, useState, lazy, Suspense } from 'react'
import { checkResult } from '../lib/checks'
import { footprintBounds } from '../lib/drawing'
import { lineLength, pointAlong } from '../lib/layout'
import { stockById } from '../lib/tape'
import { LaneSidePicker, rollColor } from './TapeStock'
import { v3 } from '../lib/linalg'
import { Drawing } from './Drawing'
import { ArrowRight } from 'lucide-react'
import { paperContact } from './Mitre'
import { useSelectionStrip } from './selectionStrip'
import { ChevronLeft, ChevronRight, Close, Printer } from './icons'
import { formatTape, totalLength } from '../lib/units'
import { fmtLen } from './ui'
import type { AppCtx } from './ctx'
import type { StepId } from './StepPage'
import '../styles/desk.css'
import '../styles/spatial.css'
import { EdgeTools } from './EdgeTools'
import { TransferActions } from './PhoneTransfer'
import { replaceLayoutStock } from '../lib/session'
import { SourceRecord } from './SourceCheck'
import { sourceNotice } from './sourceNotice'
import { rememberRoll } from '../lib/label'
import type { LaneSide,TapeStock } from '../lib/tape'
import { recordRoom, type RoomOutline } from '../lib/roomDrawing'
import { useFloorPlanTools } from '../lib/proFeatures'
import { wantsCamera, wantsTape } from './tapeIntent'

const SpatialTwin=lazy(()=>import('./SpatialTwin'))
const DirectCamera=lazy(()=>import('./RoomGuide').then(m=>({default:m.DirectCamera})))
const RoomGuide = lazy(() => import('./RoomGuide').then(m=>({default:m.RoomGuide})))
const RoomPlacement = lazy(() => import('./RoomPlacement').then(m=>({default:m.RoomPlacement})))
const FieldSheet = lazy(() => import('./FieldSheet').then(m => ({ default: m.FieldSheet })))

type Action = { text: string; place?:boolean; send?:boolean; label?: string; step?: StepId; run?: () => void }

export function PlanDesk({ ctx, unsaved, next, step, start, spatial, pages, onAccount }: {
  onAccount?:()=>void
  pages: ReturnType<typeof useToolPages>
  spatial:boolean
  ctx: AppCtx; unsaved: boolean; next: Action | null; step: (id: StepId) => void; start: () => void
}) {
  const { session, scans, units, patch } = ctx
  const unitStrip = useSelectionStrip(units)
  const f = session.features
  const lines = f.layout.properties.lines
  const site = f.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const [focus, setFocus] = useState(-1)
  const [station, setStation] = useState(0)
  const [drawing,show]=useState(false)
  // The printed field sheet is a floor plan. It is a Pro tool.
  const tools=useFloorPlanTools()
  const [orbit, setOrbit]=useState(false)
  // Replacing a roll retires checks made against the old tape. Keep an
  // already open camera mounted until its picker is actually closed.
  const [cameraOpen, setCameraOpen]=useState(()=>wantsTape(session.thingId)||wantsCamera(session.thingId))
  function saveRoom(room:RoomOutline) {return ctx.commit(d=>recordRoom(d,room))}
  function setTape(st:TapeStock) {patch(d=>replaceLayoutStock(d,st));rememberRoll(st)}
  function edge(side:LaneSide){
    patch(s=>{
      const active=s.features.layout.properties.lines[focus]
      if(active && active.id===line?.id)active.lane={...active.lane,side}
    })
  }
  const [sheet, print] = useState(false)
  const checks = useMemo(() => checkResult(session), [session])
  const select = (i: number, fraction = 0) => { setFocus(i); setStation(fraction) }
  const line = lines[focus]
  const scan = scans.find(s => s.meta.id === line?.scanId) ?? scans.find(s =>
    f.twin.properties.scans.some(m => s.meta.id === m.id && m.toKey && m.visible))
  const len = (m: number) => fmtLen(m, units) + ' ' + units
  const total = lines.reduce((sum, l) => sum + lineLength(l.pts), 0)
  const bounds = footprintBounds(lines)
  const primaryPlacement = next?.place
  const canPlace = lines.some(l=>l.plane==='floor' && l.pts.length>1)
  const pos = line && pointAlong(line.pts, station)
  const shape = f.key.properties.scene.shapes.find(s => s.key)
  const calibration = f.twin.properties.scans.length === 1 ? f.twin.properties.scans[0].keyFit?.calibration : undefined
  const blocked = unsaved || checks.fail || !!checks.issue
  const danger = blocked
  const checkLabel = checks.fail ? t('Checks failed') : danger ? t('Review setup') : checks.pass ? t('Sampled points passed') :
    checks.points < 5 ? t('Field checks') : checks.floor ? t('Check a green floor point') : t('Check a green point')
  const floor = line?.plane === 'floor'
  const closed = line && line.pts.length > 3 && v3.norm(v3.sub(line.pts[0], line.pts[line.pts.length - 1])) < .001
  const note=sourceNotice(session)
  const { current, navigate, back, done } = pages
  if (current === 'settings') return <SettingsPage ctx={ctx} canPlace={canPlace} blocked={blocked}
    onClose={back} onAccount={onAccount} onOpen={navigate}>
    <Suspense fallback={<div className="sp-fallback">{t('Opening your layout…')}</div>}>
      <SpatialTwin session={session} scan={scan} replay={false} focus={focus} onFocus={select}
        onFallback={()=>{ if(tools) navigate('floor'); else {show(true); back()} }}/>
    </Suspense>
  </SettingsPage>
  if (current === 'placement' || current === 'tags') return <Suspense fallback={<p role="status">{t('Opening placement…')}</p>}>
    {current === 'placement'
      ? <RoomGuide ctx={ctx} focus={focus} close={back} tags={()=>navigate('tags')} wall={start}/>
      : <RoomPlacement ctx={ctx} close={back} done={done} print={ctx.openTagSheet}/>}
  </Suspense>
  if(spatial && !drawing && current !== 'floor')return <PageTurn scope="desk" scene="twin"><div className="sp-work">
    <div className="sp-view">
      <Suspense fallback={<div className="sp-fallback">{t('Opening your layout…')}</div>}>
        <SpatialTwin session={session} scan={scan} replay={false} focus={focus} onFocus={i=>select(i)}
          onEdge={floor&&!blocked?edge:undefined} onFallback={()=>show(true)}/>
      </Suspense>
    </div>
    <aside className="sp-panel">
      {blocked||checks.count?<div role="status" className="sp-notice">{next?.text}
          {next?.label&&<button onClick={()=>next.step&&step(next.step)}>{next.label}</button>}</div>:
        <><h2>{primaryPlacement?t('Your twin'):t('Take it to the room')}</h2>
          <p>{next?.text}</p></>}
      {note&&<p className="sp-notice">{note}</p>}
      {f.twin.properties.scans.map(scan => <SourceRecord key={scan.id} scan={scan} units={units} lines={lines} />)}
      {!blocked&&<div className="sp-action">
        {(primaryPlacement||checks.count>0||cameraOpen)&&<Suspense fallback={<span>{t('Preparing camera…')}</span>}>
          <DirectCamera session={session} scan={scan} onRoom={saveRoom} onStock={setTape} onPicker={setCameraOpen}/>
        </Suspense>}
        {!primaryPlacement&&!checks.count&&!cameraOpen&&<TransferActions session={session} report={false} onStock={setTape}/>}
      </div>}
      {floor&&!blocked&&<EdgeTools side={line?.lane?.side} onClose={()=>select(-1)} onEdge={edge}/>}
    </aside>
  </div></PageTurn>
  return <PageTurn scope="desk" scene="drawing"><div className="desk">
    {current === 'floor' ? <button className="sp-return" onClick={back}><ChevronLeft/> {t('Back')}</button> :
      spatial&&<button className="sp-return" onClick={()=>{setOrbit(false);show(false)}}>{t('Back to twin')}</button>}
    <Drawing orbit={orbit} setOrbit={setOrbit} session={session} scan={scan} focus={focus} station={station} onFocus={select} />
    <aside className="desk-panel" aria-label={t('Layout details')}>
      {note && <p className="sp-notice">{note}</p>}
      <div className="desk-summary">
        <div className="desk-mobile">
          <span>{line ? t('Line {number}', { number: String(focus + 1).padStart(2, '0') }) : t(lines.length === 1 ? '{count} tape line' : '{count} tape lines', { count: lines.length })}</span>
          <span className="num">{line ? len(lineLength(line.pts)) : displayMeasure(totalLength(total, units))}</span>
          {line ? <button onClick={() => select(-1)}>{t('Show all')}</button> :
            <button onClick={() => patch(s => { s.attributes.units = units === 'in' ? 'mm' : 'in' })}>
              {units === 'in' ? t('Use mm') : t('Use inches')}
            </button>}
        </div>
        <div className="desk-heading">
          <h2>{line ? t('Line {number}', { number: String(focus + 1).padStart(2, '0') }) : t('Layout')}</h2>
          {line ? <button className="desk-close" onClick={() => select(-1)} aria-label={t('Show all lines')}><Close size={19} /></button> :
            <div className="desk-unit" role="group" aria-label={t('Drawing units')}>
              {(['in','mm'] as const).map(u => <button aria-pressed={units === u} key={u} onClick={() => patch(s => { s.attributes.units = u })}>{u}{units === u && unitStrip}</button>)}
            </div>}
        </div>
        <div className="desk-stats">
          <div><small>{line ? t('Guide length') : t('Total length')}</small>
            <strong className="num">{line ? len(lineLength(line.pts)) : displayMeasure(totalLength(total, units))}</strong></div>
          <div><small>{line ? t('Surface') : t('Tape lines')}</small>
            <strong className="num">{line ? (floor ? t('Floor') : t('Wall')) : lines.length}</strong></div>
        </div>
        {!!lines.length && <div className="desk-picker">
          <select aria-label={t('Locate a line')} value={focus} onChange={e => select(+e.target.value)}>
            <option value="-1">{t('Inspect a tape line')}</option>
            {lines.map((l, i) => <option key={l.id} value={i}>{String(i + 1).padStart(2, '0')} · {len(lineLength(l.pts))} · {l.source === 'twin-section' ? t('Scan') : l.label}</option>)}
          </select>
          <button aria-label={t('Previous line')} disabled={focus <= 0} onClick={() => select(focus - 1)}><ChevronLeft /></button>
          <button aria-label={t('Next line')} disabled={focus >= lines.length - 1} onClick={() => select(focus + 1)}><ChevronRight /></button>
        </div>}
        {line && <section className="desk-trace">
          <label>{t('From start')} <span className="num">{len(lineLength(line.pts) * station)}</span>
            <input type="range" aria-label={t('Position along line')} min={0} max={1000} value={Math.round(1000 * station)}
              aria-valuetext={len(lineLength(line.pts)*station)} onChange={e => setStation(+e.target.value / 1000)} />
          </label>
          <dl>
            <dt>{pos[0] < 0 ? t('Left of center') : t('Right of center')}</dt><dd>{len(Math.abs(pos[0]))}</dd>
            <dt>{floor ? pos[2] < 0 ? t('Behind wall') : t('Out from wall') : t('Above floor')}</dt><dd>{len(floor ? Math.abs(pos[2]) : site.floorToCenter + pos[1])}</dd>
          </dl>
          <p>{site.floorMap ? t('Offsets use the plan origin and direction shown above.') : floor ? t('Measure from the floor below the wall center.') : t('Measure from the wall center and the floor.')}</p>
          <div className="desk-side">
            <h3>{t('Tape position')}</h3>
            <LaneSidePicker closed={closed} hasTowards={!!line.lane?.towards} value={line.lane?.side ?? 'center'} onChange={side => patch(s => {
              const l = s.features.layout.properties.lines[focus]
              if (l?.id === line.id) l.lane = { ...l.lane, side }
            })}/>
            <p>{!line.lane || line.lane.side === 'center' ? t('The tape straddles the line. Pick a side to follow one edge.') :
              t('Place the tape edge on the solid line. The other edge is dashed.')}</p>
          </div>
        </section>}
        {!line && <div className="desk-info">
          <dl>
            {bounds && <><dt>{t('Width')}</dt><dd>{len(bounds.width)}</dd><dt>{t('Depth incl. wall')}</dt><dd>{len(bounds.depth)}</dd></>}
            {shape && !site.floorMap && <><dt>{shape.kind === 'circle' ? t('Rim diameter') : t('Wall square')}</dt><dd>{len(shape.size)}</dd></>}
            {calibration && <><dt>{t('File Ø')} {len(calibration.rawDiameter)}</dt><dd>×{formatNumber(calibration.scale, 5)}</dd></>}
             {site.floorMap ? <><dt>{t('Floor tags')}</dt><dd>{site.floorMap.marks.length}</dd></> : <><dt>{t('Floor to center')}</dt><dd>{len(site.floorToCenter)}</dd></>}
            <dt>{t('Green target')}</dt><dd>±{fmtLen(f.key.properties.tolerance.green, units, units === 'in' ? 3 : 2)} {units}</dd>
          </dl>
          <button className="desk-stock" onClick={() => step('key')}>
            <i style={{ backgroundColor: 'rgb(' + stock.color.join(',') + ')' }} />
            <span>{rollColor(stock)} · {t(stock.family)}</span>
            <span className="num">{displayMeasure(formatTape(site.measuredTapeWidth ?? site.tapeWidth, units))}</span><ChevronRight/>
          </button>
          <button className="desk-verify" onClick={() => step('check')} data-state={danger ? 'bad' : checks.pass && !note ? 'ok' : ''}>
            <span>{checkLabel}</span>
            <span className="num">{checks.points} / 5</span><ChevronRight/>
          </button>
        </div>}
      </div>
      <div className="desk-actions">
        {next && <p data-danger={danger || undefined}>{next.text}</p>}
        <div>
          {tools && <button className="desk-paper crepe" {...paperContact} disabled={unsaved} data-preload="sheet" onClick={() => print(true)}><Printer size={17}/> {t('Field sheet')}</button>}
          {primaryPlacement||cameraOpen ? <Suspense fallback={<span>{t('Preparing camera…')}</span>}>
            <DirectCamera session={session} scan={scan} onRoom={saveRoom} onStock={setTape} onPicker={primaryPlacement?undefined:setCameraOpen} disabled={blocked}/>
          </Suspense> : next?.send ? <TransferActions drawing session={session} onStock={setTape} report={false} disabled={unsaved}/> :
            next?.label && <button className="desk-go crepe crepe-primary" {...paperContact} onClick={next.run ?? (() => next.step && step(next.step))}>{next.label}<ArrowRight aria-hidden /></button>}
        </div>
        <div className="desk-room">
          {canPlace && !unsaved && !checks.fail && site.floorMap && <button className="desk-camera" data-preload="placement" onClick={()=>navigate('tags')}>{t('Edit placement')} <ChevronRight /></button>}
          {!blocked && !next?.run && (!canPlace || site.floorMap) && <button className="desk-camera" onClick={start}>{t('Open field view')} <ChevronRight /></button>}
        </div>
      </div>
    </aside>
    {sheet && !unsaved && <Suspense fallback={<div role="status" className="absolute inset-0 p-6">{t('Preparing field sheet…')}</div>}>
      <FieldSheet session={session} onClose={() => print(false)} />
    </Suspense>}
  </div></PageTurn>
}
