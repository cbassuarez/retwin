import { t as msg, locale, displayMeasure, formatNumber } from '../i18n'
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { footprintBounds } from '../lib/drawing'
import { checkResult } from '../lib/checks'
import { printedRoom } from '../lib/roomDrawing'
import { drawingBounds, leaders, runSchedule, type Run } from '../lib/fieldSheet'
import { planId, planRevision, fieldId } from '../lib/lineage'
import { lineLength, physicalLimit } from '../lib/layout'
import type { Vec3 } from '../lib/linalg'
import { INCH } from '../lib/profiles'
import { centerlinePolyline, circleCenterlineRadius, nominalPolygon, shapeTester, type KeyScene } from '../lib/scene'
import { CHECK_SPACING, type SessionThing } from '../lib/session'
import { sourcePriority } from '../lib/sourcePriority'
import { scaleDisagreement } from '../lib/sourceScale'
import { stockById, tapeColorName } from '../lib/tape'
import { formatTape, measure as dim, unitValue, type Units } from '../lib/units'
import { Close, Printer } from './icons'
import { Button, fmtLen } from './ui'
import '../styles/field-sheet.css'
import '../styles/sheetMotion.css'
import { PaperSize } from './LanguageMenu'
import { printedSpan, SourceSpanCaption } from './SourceSpanCaption'

const pairSeparator = () => displayMeasure('1.5') === '1,5' ? '; ' : ', '
const perSheet = 24
const total = (m: number, u: Units) => u === 'in' ? (m / (12 * INCH)).toFixed(2) + ' ft' : m.toFixed(2) + ' m'

function TitleBlock({ session, title, page, count, children }: {
  session: SessionThing; title: string; page: number; count: number; children: ReactNode
}) {
  const { name, handoff } = session.attributes
  const result = checkResult(session)
  const stop = result.fail || !!result.issue
  const review = sourcePriority(session.features.twin.properties.scans)
  const revision = planRevision(session)
  return <article className="fs-page">
    <header>
      <img src="./icon.svg" alt="retwin" width="22" height="22" />
      <span>{stop ? <strong>{msg("STOP · Review required")} · </strong> :
        review && <strong>{review.note === scaleDisagreement ? msg(scaleDisagreement) : msg("Preview only")} · </strong>}{title}</span>
      <span className="num">{String(page).padStart(2,'0')} / {String(count).padStart(2,'0')}</span>
    </header>
    <h2>{name || msg("Untitled layout")}</h2>
    {children}
    <footer><span className="num">{msg("Plan")} {planId(session).slice(-8)} · {msg("Rev")} {revision.slice(0,8)}{handoff && <> · {msg("Job")} {fieldId(session).slice(-8)}</>}</span>
      <span>{stop ? msg("Stop. Resolve the discrepancy before use.") : handoff?.kind === 'report' ? msg("Field record only. Compare revisions.") : msg("Verify on site before cutting or fixing.")} {msg("Do not scale.")}</span>
    </footer>
  </article>
}

function planOrigin({features}: SessionThing) {
  const site = features.site.properties
  return !!(site.floorMap || site.nativePlacement || site.roomDrawing || features.key.properties.scene.floorOnly)
}

function FloorDrawing({ all, rows, session }: { all: Run[]; rows: Run[]; session: SessionThing }) {
  const { units } = session.attributes
  const scene = session.features.key.properties.scene
  const sh = scene.shapes.find(s => s.key) ?? scene.shapes[0]
  const floor = all.filter(r => r.line.plane === 'floor')
  if (!floor.length) return <p className="fs-empty">{msg("No floor guides in this layout.")}</p>
  const guides = footprintBounds(floor.map(r => r.line))!
  const room = printedRoom(session)
  const { left, right, near: back, far: front } = drawingBounds(guides, room)
  const points = (path: number[][]) => path.map(([u,v]) => x(u)+','+z(v)).join(' ')
  const w = 680, h = 364
  const independent = planOrigin(session)
  const low = independent?left:Math.min(left, sh.center[0] - sh.size/2)
  const high = independent?right:Math.max(right, sh.center[0] + sh.size/2)
  const scale = Math.min((w - 136) / Math.max(.1,high-low), (h - 84) / Math.max(.1,front-back))
  const x = (m: number) => w/2 + (m - (low+high)/2)*scale
  const z = (m: number) => h/2 + (m - (back+front)/2)*scale
  const span = printedSpan(session)
  const marks = rows.filter(r => r.line.plane === 'floor').map(r =>
    ({ number: r.number, x: x(r.mid[0]), y: z(r.mid[2]) }))
  span?.points.forEach(([u,v],i) => marks.push({ number: i ? span.end : 'D', x:x(u), y:z(v) }))
  const labels = leaders(marks, w, h)
  const step = units === 'in' ? 12*INCH : .5
  // Omit the grid for very large plans, where it would be unreadable.
  const grid = step*scale >= 12
  const ticks = (origin: number, extent: number) => grid ? Array.from(
    {length: Math.ceil(extent / (step*scale)) + 1}, (_, i) => origin % (step*scale) + i*step*scale
  ) : []
  return <figure>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={msg("Top view of the floor with line numbers at half length")}>
      {room?.floors.map((path,i) => <polygon key={'floor'+i} className="fs-floor" points={points(path)} fill="#e2e7eb" />)}
      <g stroke="#d9e1e7" strokeWidth=".7">
        {ticks(x(0),w).map(a => <path key={'x'+a} d={`M${a} 0v${h}`}/>)}
        {ticks(z(0),h).map(a => <path key={'z'+a} d={`M0 ${a}h${w}`}/>)}
      </g>
      <path d={`M${x(0)} 0v${h}`} stroke="#728091" strokeDasharray="6 4"/>
      {independent ? <path d={`M36 ${z(0)}H644`} stroke="#728091" strokeDasharray="6 4"/> : <>
      <path d={Array.from({length:76},(_,i) => `M${36+8*i} ${z(0)}l8 -8`).join('')} stroke="#808c98" strokeWidth=".8"/>
      <path d={`M36 ${z(0)}H644`} stroke="#303b48" strokeWidth="2"/>
      <path d={`M${x(sh.center[0]-sh.size/2)} ${z(0)-4}h${sh.size*scale}`} stroke="#1555ad" strokeWidth="6"/>
      </>}
      {room?.walls.map((path,i) => <polyline key={'wall'+i} className="fs-observed-wall"
        points={points(path)} fill="none" stroke="#303b48" strokeWidth="5"/>)}
      <g className="num" fontSize="12" textAnchor="middle" fill="#303b48">
        <text x={x(0)} y={z(0)-17} stroke="white" strokeWidth="5" paintOrder="stroke">{independent ? msg("Plan origin") : msg("Wall")} · 0,0</text>
        <circle cx={x(0)} cy={z(0)} r={4} fill="white" stroke="#303b48" strokeWidth="2"/>
      </g>
      {room && floor.map(r => <polyline key={'halo'+r.number} fill="none" stroke="white" strokeWidth="4"
        points={r.line.pts.map(p => x(p[0])+','+z(p[2])).join(' ')} />)}
      {floor.map(r => <polyline key={r.number} pathLength="1" fill="none" stroke={rows.includes(r) ? '#1555ad' : '#aeb7c1'}
        points={r.line.pts.map(p => x(p[0]).toFixed(2)+','+z(p[2]).toFixed(2)).join(' ')}
        strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>)}
      {labels.map(p => <g key={p.number} stroke={p.number.length === 1 ? '#a23b00' : '#3c5063'}>
        <line x1={p.x} y1={p.y} x2={p.tx} y2={p.ty} strokeWidth=".8"/>
        <circle cx={p.x} cy={p.y} r="2.6" fill="white"/>
      </g>)}
      {labels.map(p => <g key={p.number}>
        <circle cx={p.tx} cy={p.ty} r="10" fill="white" stroke={p.number.length === 1 ? '#a23b00' : '#3c5063'}/>
        <text className="num" x={p.tx} y={p.ty+4} fontSize="11" textAnchor="middle" fill={p.number.length === 1 ? '#a23b00' : '#163a60'}>{p.number}</text>
      </g>)}
    </svg>
    {room && <p className="fs-room-key">
      <strong>{msg('Approximate coverage')}</strong>
      {!!room.floors.length && <span className="fs-floor-key">{msg('Observed floor')}</span>}
      {!!room.walls.length && <span className="fs-wall-key">{msg('Observed walls')}</span>}
    </p>}
    {span && <SourceSpanCaption span={span} units={units} />}
    <figcaption><span>{msg(room ? "Guides · {width} across × {depth} deep including origin" : "Floor · {width} across × {depth} deep including origin", {width: displayMeasure(dim(guides.width,units)), depth: displayMeasure(dim(guides.depth,units))})}</span>
      <span>{grid && <>{msg(units === 'in' ? '1 ft grid' : '500 mm grid')} · </>}{msg('Numbers mark halfway')}</span>
    </figcaption>
  </figure>
}

function WallSetup({ session }: { session: SessionThing }) {
  const { units } = session.attributes
  const scene = session.features.key.properties.scene
  const sh = scene.shapes.find(s => s.key) ?? scene.shapes[0]
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const width = site.measuredTapeWidth ?? site.tapeWidth
  const tags = scene.tags.filter(t => t.plane === 'wall')
  // Avoid attributing the measurements of one scan to an unrelated layout.
  const ids = new Set(session.features.layout.properties.lines.map(l => l.scanId).filter(Boolean))
  const scan = ids.size === 1 ? session.features.twin.properties.scans.find(m => ids.has(m.id)) : undefined
  const source = scan?.section?.sourceHeight ?? (scan?.keyFit?.floorY != null ? -scan.keyFit.floorY : null)
  if(site.nativePlacement) {
    const ar=site.nativePlacement
    return <section className="fs-wall"><div>
      <h3>{ar.platform==='ios'?'iOS':'Android'} · {msg('AR placement')}</h3><p>{ar.method==='match'?msg('{count} shared corners',{count:ar.count}):msg("Operator placement")}. {msg("World coordinates apply only to this capture.")}</p>
      <p>{printedRoom(session) ? msg("Gaps are unknown. Floor edges do not indicate walls.") : msg("No current room observations.")}</p>
    </div><div><h3>{msg("Local origin")} · {units}</h3><p>X {formatNumber(unitValue(ar.x,units))} · Y {formatNumber(unitValue(ar.floorY,units))} · Z {formatNumber(unitValue(ar.z,units))}</p>
      <p>{msg("Angle")} {formatNumber(+(ar.angle*180/Math.PI).toFixed(2))}° · {msg("Ungraded")}</p></div></section>
  }
  if(site.floorMap){
    const {marks,placement,size,baseline}=site.floorMap
    return <section className="fs-wall"><div>
      <h3>{msg('Floor setup · {size} tags',{size:displayMeasure(dim(size,units))})}</h3>
      <p>{msg('Use tag {id} as zero. Depth runs opposite its arrow. Offsets use {unit}. Angles run clockwise.',{id:marks[0].id,unit:msg(units==='in'?'inches':'millimeters')})}</p>
      <p>{msg('Longest measured span {length}.',{length:displayMeasure(dim(baseline,units))})}</p>
    </div><div><h3>{msg("Right, depth and angle")}</h3><dl>
      {[{id:'Origin',...placement},...marks].map(m=><div key={m.id} style={{display:'contents'}}>
        <dt>{typeof m.id==='number'?msg('Tag')+' '+m.id:msg(m.id)}</dt>
        <dd>{formatNumber(unitValue(m.x,units))}{pairSeparator()}{formatNumber(unitValue(m.z,units))} · {formatNumber(+(m.angle*180/Math.PI).toFixed(2))}°</dd>
      </div>)}
    </dl></div></section>
  }
  if (planOrigin(session)) return <section className="fs-wall">
    <div><h3>{msg("Plan origin")}</h3>
      <p>{msg("Measure from the plan origin in the direction shown on the drawing. X is right and Z is down the page.")}</p>
    </div>
    <div><h3>{msg("AR placement")} · {msg("Ungraded")}</h3>
      <p>{printedRoom(session) ? msg("Gaps are unknown. Floor edges do not indicate walls.") : msg("No current room observations.")}</p>
      <p>{msg("AR observations are ungraded. Confirm the placement with independent physical marks.")}</p>
    </div>
  </section>
  const refLength = sh.style === 'exact' ? 0 : sh.kind === 'circle' ? 2*Math.PI*circleCenterlineRadius(sh) : lineLength(centerlinePolyline(sh))
  return <section className="fs-wall">
    <Elevation scene={scene}/>
    <div>
      <h3>{sh.key ? msg("Wall setup") : msg("Wall setup · Alignment disabled")}</h3>
      <dl>
        <dt>{msg("Shop floor to center")}</dt><dd>{displayMeasure(dim(site.floorToCenter, units))}</dd>
        <dt>{sh.kind === 'circle' ? msg("Diameter") : msg("Side")} · {sh.style === 'exact' ? msg("existing edge") : sh.edge === 'center' ? msg("tape center") : msg(sh.edge+' edge')}</dt>
        <dd>{displayMeasure(dim(sh.size, units))}</dd>
        <dt>{stock.family === 'Measured' ? msg('Measured tape') : msg('{color} {family} tape',{ color:msg(tapeColorName(stock)),family:locale().startsWith('en') ? stock.family.toLowerCase() : msg(stock.family) })}</dt><dd>{displayMeasure(formatTape(width,units))}</dd>
        {refLength > 0 && <><dt>{msg("Wall reference tape")}</dt><dd>≈ {displayMeasure(total(refLength,units))}</dd></>}
        {source != null && <><dt>{msg("Source floor to center")} · {scan?.section?.sourceHeight ? msg("entered") : msg("estimate")}</dt><dd>{displayMeasure(dim(source,units))}</dd></>}
        {scan?.keyFit?.calibration && <><dt>{msg("File face Ø")} {displayMeasure(dim(scan.keyFit.calibration.rawDiameter,units))}</dt><dd>×{displayMeasure(scan.keyFit.calibration.scale.toFixed(5))}</dd></>}
        {scan?.section && <><dt>{msg("Cut above source floor")}</dt><dd>{displayMeasure(dim(scan.section.cut, units))}</dd></>}
      </dl>
      {tags.length > 0 && <p>{msg('Print tags separately. Check the {size} black square.',{size:displayMeasure(dim(tags[0].size,units))})} {msg(tags.some(t=>t.id===1)?'Place tag 0 above and tag 1 on the right.':'Place tag 0 above.')} {msg('Leave {gap} clear.',{gap:displayMeasure(dim(.05,units))})}</p>}
    </div>
  </section>
}

function Elevation({ scene }: { scene: KeyScene }) {
  const sh = scene.shapes.find(s => s.key) ?? scene.shapes[0]
  const tags = scene.tags.filter(t => t.plane === 'wall')
  const [left,,right,top] = shapeTester(sh).bounds
  const extent = Math.max(-left, right, ...tags.map(t=> Math.abs(t.center[0])+t.size/2))
  const height = Math.max(top,...tags.map(t=> t.center[1]+t.size/2))
  const scale = Math.min(92 / extent, 144/(height+scene.floorToCenter))
  const x = (m: number) => 119 + m*scale
  const y = (m: number) => 168 - (m+scene.floorToCenter)*scale
  return <svg viewBox="0 0 238 190" role="img" aria-label={msg("Front elevation, wall reference and start tags")}>
    <path d={`M10 168H228 M119 10V168 M15 ${y(0)}H223`} stroke="#8693a0" strokeDasharray="5 3"/>
    <path d="M10 168H228" stroke="#303b48" strokeWidth="2"/>
    <g fill="none" stroke="#1555ad" strokeWidth="2.6">
      {sh.kind === 'circle'
        ? <circle cx={x(sh.center[0])} cy={y(sh.center[1])} r={sh.size/2*scale}/>
        : <polygon points={nominalPolygon(sh).map(p => x(p[0])+','+y(p[1])).join(' ')}/>}
    </g>
    <path d={`M113 ${y(0)}h12m-6 -6v12 M15 ${y(0)}V168m-4 0h8M11 ${y(0)}h8`} stroke="#303b48"/>
    {tags.map(tag => {
      const size = Math.max(13,tag.size*scale)
      return <g key={tag.id} transform={`translate(${x(tag.center[0])} ${y(tag.center[1])})`}>
        <rect x={-size/2} y={-size/2} width={size} height={size} fill="white" stroke="#303b48" strokeWidth="2"/>
        <text textAnchor="middle" y={3.5} fontSize="10" fontWeight="600">{tag.id}</text>
      </g>
    })}
    <text x="119" y="185" textAnchor="middle" fontSize="12" fill="#45515d">{msg("Shop floor")}</text>
  </svg>
}

function Summary({ all, session }: { all: Run[]; session: SessionThing }) {
  const f = session.features
  const u = session.attributes.units
  const result = checkResult(session)
  const points = f.site.properties.nativePlacement?.marks.length ?? result.points
  const length = all.reduce((sum,r) => sum + r.length, 0)
  const state = f.site.properties.nativePlacement ? msg("Ungraded") : result.fail || result.issue ? msg("Stop · Review") : result.pass ? msg("Samples passed") : result.count ? msg("In progress") : msg("Unchecked")
  return <div className="fs-stats">
    <div>{msg("Layout guides")}<strong className="num">{all.length}</strong></div>
    <div>{msg("Guide length")}<strong className="num">{displayMeasure(total(length,u))}</strong></div>
    <div>{msg("Green target")}<strong className="num">± {displayMeasure(fmtLen(physicalLimit(f.key.properties.tolerance.green),u,3))} {u}</strong></div>
    <div>{msg('Checks')} · {points} {points === 1 ? msg("point") : msg("points")}<strong data-stop={result.fail || undefined}>{state}</strong></div>
  </div>
}

function Schedule({ rows, session }: { rows: Run[]; session: SessionThing }) {
  const { units } = session.attributes
  const height = session.features.site.properties.floorToCenter
  function pair(p: Vec3, wall: boolean) {
    const value = (n: number) => displayMeasure(fmtLen(n,units)).replace(/^-0[.,]0+$/, m => m.slice(1))
    return value(p[0])+pairSeparator()+value(wall ? p[1]+height : p[2])
  }
  return <>
    <p className="fs-info">{planOrigin(session) ? msg("Measure from the plan origin in the direction shown on the drawing. X is right and Z is down the page.") : msg("Face the wall. From the floor below the center, measure right (+) or left (−), then out for floor lines or up for wall lines.")} {msg("Offsets and lengths use")} <b>{units === 'in' ? msg("inches") : msg("millimeters")}</b>. {msg('Tape side follows the path from start to end.')}</p>
    <div className="fs-overflow" tabIndex={0} role="region" aria-label={msg("Layout guide schedule")}>
      <table>
        <thead><tr><th>{msg("No.")}</th><th>{msg("Plane")}</th><th>{msg("Start")}</th><th>{msg("Halfway")}</th><th>{msg("End")}</th><th>{msg("Length")}</th><th>{msg("Side")}</th><th>{msg('Width')} · {units}</th></tr></thead>
        <tbody>
          {rows.map(r => {
            const wall = r.line.plane === 'wall'
            return <tr key={r.number}>
              <td>{r.number}</td><td>{wall ? msg("Wall") : msg("Floor")}</td>
              <td>{pair(r.start,wall)}</td>
              <td>{pair(r.mid,wall)}</td>
              <td>{r.closed ? msg("Loop") : pair(r.end,wall)}</td>
              <td>{displayMeasure(fmtLen(r.length, units))}</td>
              <td>{msg(r.line.lane?.side ?? 'center')}</td>
              <td>{formatNumber(unitValue(r.width,units))}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
    <p className="fs-note">{msg("Halfway follows the path. Use the phone for curves and turns. The last column gives tape width. Guide lengths exclude the wall reference, overlap and waste.")}</p>
  </>
}

function FieldLog({ session }: { session: SessionThing }) {
  const units = session.attributes.units
  return <section className="fs-log">
    <h3>{msg("Independent checks")} <span>{msg("Operator")} ____________________ &nbsp; {msg("Date")} ____________</span></h3>
    <p>{msg('Cover every guide and both ends. Use five independent marks at least {distance} apart.',{distance:displayMeasure(fmtLen(CHECK_SPACING,units,units==='mm'?0:2))+' '+units})} {msg(session.features.layout.properties.lines.some(l=>l.plane==='floor')?'Include a green floor mark.':'Include a green mark.')} {msg('Freeze bounds first. At least 90% of locations must fit. Every miss must meet the original and current limits and {limit}.',{limit:displayMeasure(dim(INCH/4,units))})}</p>
    <div className="fs-overflow">
      <table>
        <thead><tr><th>{msg("Guide / location")}</th><th>{msg("Grade")}</th><th>{msg('Predicted')} ± {units}</th><th>{msg('Miss')} · {units}</th><th>{msg("Inside?")}</th></tr></thead>
        <tbody>
          {Array.from({length: 5}, (_,i) => <tr key={i}><td/><td/><td/><td/><td/></tr>)}
        </tbody>
      </table>
    </div>
  </section>
}

function RecordedChecks({ session, start }: { session: SessionThing; start: number }) {
  const {units} = session.attributes
  const {entries} = session.features.checks.properties
  const {lines} = session.features.layout.properties
  const result = checkResult(session)
  return <>
    <p className="fs-info">{msg('At {inside} of {points} locations, all readings were within their original bounds. {ok} of {green} green readings met the limit. Rows marked * are historical or incomplete and do not count toward this result.',{inside:result.inside,points:result.points,ok:result.greenOk,green:result.green})}</p>
    <div className="fs-overflow">
      <table className="fs-recorded">
        <thead><tr><th>{msg("No.")}</th><th>{msg("Guide line")}</th><th>{msg('Position')} · X, Y, Z ({units})</th><th>{msg('Predicted')} ± {units}</th><th>{msg('Miss')} · {units}</th><th>{msg("Inside?")}</th></tr></thead>
        <tbody>
          {entries.slice(start,start+perSheet).map((e,i) => {
            const current = result.current.includes(e)
            const idx = lines.findIndex(l=>l.id === e.lineId)
            return <tr key={start+i}>
              <td>{start+i+1}{!current && '*'}</td>
              <td>{idx < 0 ? '—' : String(idx+1).padStart(2,'0')}</td>
              <td>{e.X.map(x=>displayMeasure(fmtLen(x,units))).join(pairSeparator())}</td>
              <td>{e.displayed != null ? displayMeasure(fmtLen(e.displayed,units,3)) : '—'}</td>
              <td>{displayMeasure(fmtLen(e.measured,units,3))}</td>
              <td>{result.overLimit.includes(e) ? msg("STOP") : !current || e.displayed == null ? '—' : e.measured <= e.displayed ? msg("Yes") : msg("No")}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
    <p className="fs-note">{planOrigin(session) ? msg("Check coordinates use the source frame. X is right, Z is down the drawing and floor Y is constant.") : msg("The origin is the center on the wall. X is right, Y is up and Z is out into the room.")} {msg('Inside compares the miss to the displayed prediction before rounding. STOP means the measured miss exceeded a physical limit.')}</p>
  </>
}

export function FieldSheet({ session, onClose }: { session: SessionThing; onClose: () => void }) {
  const { units } = session.attributes
  const title = useRef<HTMLHeadingElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const opener = document.activeElement
    const root = document.getElementById('root')
    if (root) root.inert = true
    title.current?.focus()
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
      }
    }
    document.addEventListener('keydown',esc)
    return () => {
      document.removeEventListener('keydown',esc)
      if (root) root.inert = false
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])
  const all = runSchedule(session)
  const groups = Array.from({ length: Math.max(1,Math.ceil(all.length/perSheet)) }, (_,i) => all.slice(i*perSheet,(i+1)*perSheet))
  const records = Math.ceil(session.features.checks.properties.entries.length/perSheet)
  const ar=session.features.site.properties.nativePlacement
  const nativeStops=checkResult(session).nativeOverLimit
  const nativePages=Math.ceil((ar?.marks.length??0)/perSheet)
  const count = 2*groups.length + records + nativePages
  const notes = typeof session.attributes.notes === 'string' && session.attributes.notes.trim()
  return createPortal(
    <div className="field-sheet" role="dialog" aria-modal="true" aria-labelledby="field-sheet-title">
      <div className="fs-actions no-print">
        <PaperSize />
        <h2 ref={title} tabIndex={-1} id="field-sheet-title">{msg("Field sheet")}</h2>
        <Button variant="primary" onClick={() => window.print()}><Printer/> {msg("Print or save PDF")}</Button>
        <Button variant="ghost" onClick={onClose} ariaLabel={msg("Close")}><Close/></Button>
      </div>
      {groups.map((rows,i) => <TitleBlock key={'plan'+i} session={session} title={msg("Floor plan")} page={i+1} count={count}>
        <Summary session={session} all={all}/>
        <FloorDrawing all={all} rows={rows} session={session}/>
        <WallSetup session={session}/>
        <p className="fs-notes">{notes ? <><b>{msg('Notes')} &nbsp; </b>{notes}</> : msg("Confirm the reference size, floor height, room side and guide selection before taping. Check the scan for gaps and duplicate outlines.")}</p>
      </TitleBlock>)}
      {groups.map((rows,i) => <TitleBlock key={'runs'+i} session={session} title={msg("Guide schedule")} page={groups.length+i+1} count={count}>
        {rows.length ? <Schedule session={session} rows={rows}/> : <p className="fs-info">{msg("No layout lines yet. Add guides before making any checks.")}</p>}
        {ar?<p className="fs-note">{msg("AR observations are ungraded. Confirm the placement with independent physical marks.")}</p>:<FieldLog session={session}/>}
      </TitleBlock>)}
      {ar && Array.from({length:nativePages},(_,i)=><TitleBlock key={'ar'+i} session={session} title={msg("AR observations")} page={2*groups.length+records+i+1} count={count}>
        <p className="fs-info">{msg("Measurements were entered by hand at the numbered guide vertices. These readings have no frozen error bounds and cannot establish a pass.")}</p>
        <table className="fs-native"><thead><tr><th>{msg("Guide line")}</th><th>{msg("Vertex")}</th><th>X · {units}</th><th>Z · {units}</th><th>{msg('Tape')}</th><th>{msg('Miss')} · {units}</th></tr></thead>
          <tbody>{ar.marks.slice(i*perSheet,(i+1)*perSheet).map((mark,k)=>{
            const run=all.find(r=>r.line.id===mark.lineId)!
            const point=run.line.pts[mark.index]
            return <tr key={k}><td>{run.number}</td><td>{mark.index+1}</td><td>{formatNumber(unitValue(point[0],units))}</td><td>{formatNumber(unitValue(point[2],units))}</td><td>{mark.tapeWidth === undefined ? '—' : <>{mark.tapeStockId === 'measured' ? msg("Measured tape") : stockById(mark.tapeStockId).name} · {displayMeasure(dim(mark.tapeWidth, units))}</>}</td><td>{nativeStops.includes(mark) && msg("STOP")+' · '}{formatNumber(unitValue(mark.missMm / 1000,units))}</td></tr>
          })}</tbody></table></TitleBlock>)}
      {Array.from({length:records},(_,i)=><TitleBlock key={'log'+i} session={session} title={msg("Recorded checks")} page={groups.length*2+i+1} count={count}>
        <RecordedChecks session={session} start={i*perSheet}/>
      </TitleBlock>)}
    </div>, document.body
  )
}
