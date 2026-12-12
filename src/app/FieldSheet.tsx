import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { footprintBounds } from '../lib/drawing'
import { checkResult } from '../lib/checks'
import { leaders, runSchedule, type Run } from '../lib/fieldSheet'
import { planId, planRevision, fieldId } from '../lib/lineage'
import { lineLength, physicalLimit } from '../lib/layout'
import type { Vec3 } from '../lib/linalg'
import { INCH } from '../lib/profiles'
import { centerlinePolyline, circleCenterlineRadius, nominalPolygon, shapeTester, type KeyScene } from '../lib/scene'
import { CHECK_SPACING, type SessionThing } from '../lib/session'
import { stockById } from '../lib/tape'
import { formatTape, measure as dim, unitValue, type Units } from '../lib/units'
import { Close, Printer } from './icons'
import { Button, fmtLen } from './ui'
import '../styles/field-sheet.css'

const perSheet = 24
const total = (m: number, u: Units) => u === 'in' ? (m / (12 * INCH)).toFixed(2) + ' ft' : m.toFixed(2) + ' m'

function TitleBlock({ session, title, page, count, children }: {
  session: SessionThing; title: string; page: number; count: number; children: ReactNode
}) {
  const { name, handoff } = session.attributes
  const result = checkResult(session)
  const stop = result.fail || !!result.issue
  const revision = planRevision(session)
  return <article className="fs-page">
    <header>
      <img src="./icon.svg" alt="retwin" width="22" height="22" />
      <span>{stop && <strong>STOP · Review required · </strong>}{title}</span>
      <span className="num">{String(page).padStart(2,'0')} / {String(count).padStart(2,'0')}</span>
    </header>
    <h2>{name || 'Untitled layout'}</h2>
    {children}
    <footer><span className="num">Plan {planId(session).slice(-8)} · Rev {revision.slice(0,8)}{handoff && <> · Job {fieldId(session).slice(-8)}</>}</span>
      <span>{stop ? 'Stop. Resolve the discrepancy before use.' : handoff?.kind === 'report' ? 'Field record only. Compare revisions.' : 'Verify on site before cutting or fixing.'} Do not scale.</span>
    </footer>
  </article>
}

function FloorDrawing({ all, rows, session }: { all: Run[]; rows: Run[]; session: SessionThing }) {
  const { units } = session.attributes
  const scene = session.features.key.properties.scene
  const sh = scene.shapes.find(s => s.key) ?? scene.shapes[0]
  const floor = all.filter(r => r.line.plane === 'floor')
  if (!floor.length) return <p className="fs-empty">No floor guides in this layout.</p>
  const { left, right, near: back, far: front } = footprintBounds(floor.map(r => r.line))!
  const w = 680, h = 364
  const independent=!!(session.features.site.properties.floorMap || session.features.site.properties.nativePlacement)
  const low = independent?left:Math.min(left, sh.center[0] - sh.size/2)
  const high = independent?right:Math.max(right, sh.center[0] + sh.size/2)
  const scale = Math.min((w - 136) / Math.max(.1,high-low), (h - 84) / Math.max(.1,front-back))
  const x = (m: number) => w/2 + (m - (low+high)/2)*scale
  const z = (m: number) => h/2 + (m - (back+front)/2)*scale
  const labels = leaders(rows.filter(r => r.line.plane === 'floor').map(r =>
    ({ number: r.number, x: x(r.mid[0]), y: z(r.mid[2]) })), w, h)
  const step = units === 'in' ? 12*INCH : .5
  // Omit the grid for very large plans, where it would be unreadable.
  const grid = step*scale >= 12
  const ticks = (origin: number, extent: number) => grid ? Array.from(
    {length: Math.ceil(extent / (step*scale)) + 1}, (_, i) => origin % (step*scale) + i*step*scale
  ) : []
  return <figure>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Top view of the floor with line numbers at half length">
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
      <g className="num" fontSize="12" textAnchor="middle" fill="#303b48">
        <text x={x(0)} y={z(0)-17} stroke="white" strokeWidth="5" paintOrder="stroke">{(session.features.site.properties.floorMap || session.features.site.properties.nativePlacement) ? 'Plan origin' : 'Wall'} · 0,0</text>
        <circle cx={x(0)} cy={z(0)} r={4} fill="white" stroke="#303b48" strokeWidth="2"/>
      </g>
      {floor.map(r => <polyline key={r.number} fill="none" stroke={rows.includes(r) ? '#1555ad' : '#aeb7c1'}
        points={r.line.pts.map(p => x(p[0]).toFixed(2)+','+z(p[2]).toFixed(2)).join(' ')}
        strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>)}
      {labels.map(p => <g key={p.number} stroke="#3c5063">
        <line x1={p.x} y1={p.y} x2={p.tx} y2={p.ty} strokeWidth=".8"/>
        <circle cx={p.x} cy={p.y} r="2.6" fill="white"/>
      </g>)}
      {labels.map(p => <g key={p.number}>
        <circle cx={p.tx} cy={p.ty} r="10" fill="white" stroke="#3c5063"/>
        <text className="num" x={p.tx} y={p.ty+4} fontSize="11" textAnchor="middle" fill="#163a60">{p.number}</text>
      </g>)}
    </svg>
    <figcaption><span>Floor · {dim(right-left, units)} across × {dim(front-back, units)} deep including origin</span>
      <span>{grid && (units === 'in' ? '1 ft grid · ' : '500 mm grid · ')}Numbers mark halfway</span>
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
      <h3>{ar.platform==='ios'?'iOS':'Android'} · AR placement</h3><p>{ar.method==='match'?ar.count+' shared corners':'Operator placement'}. World coordinates apply only to this capture.</p>
    </div><div><h3>Local origin · {units}</h3><p>X {unitValue(ar.x,units)} · Y {unitValue(ar.floorY,units)} · Z {unitValue(ar.z,units)}</p>
      <p>Angle {+(ar.angle*180/Math.PI).toFixed(2)}° · Ungraded</p></div></section>
  }
  if(site.floorMap){
    const {marks,placement,size,baseline}=site.floorMap
    return <section className="fs-wall"><div>
      <h3>Floor setup · {dim(size,units)} tags</h3>
      <p>Use tag {marks[0].id} as zero. Depth runs opposite its arrow. Offsets use {units === 'in' ? 'inches' : 'millimetres'}. Angles run clockwise.</p>
      <p>Longest measured span {dim(baseline,units)}.</p>
    </div><div><h3>Right, depth and angle</h3><dl>
      {[{id:'Origin',...placement},...marks].map(m=><div key={m.id} style={{display:'contents'}}>
        <dt>{typeof m.id==='number'?'Tag '+m.id:m.id}</dt>
        <dd>{unitValue(m.x,units)}, {unitValue(m.z,units)} · {+(m.angle*180/Math.PI).toFixed(2)}°</dd>
      </div>)}
    </dl></div></section>
  }
  const refLength = sh.style === 'exact' ? 0 : sh.kind === 'circle' ? 2*Math.PI*circleCenterlineRadius(sh) : lineLength(centerlinePolyline(sh))
  return <section className="fs-wall">
    <Elevation scene={scene}/>
    <div>
      <h3>{sh.key ? 'Wall setup' : 'Wall setup · Alignment disabled'}</h3>
      <dl>
        <dt>Shop floor to centre</dt><dd>{dim(site.floorToCenter, units)}</dd>
        <dt>{sh.kind === 'circle' ? 'Diameter' : 'Side'} · {sh.style === 'exact' ? 'existing edge' : sh.edge === 'center' ? 'tape centre' : sh.edge+' edge'}</dt>
        <dd>{dim(sh.size, units)}</dd>
        <dt>{stock.family === 'Measured' ? 'Measured' : stock.colorName + ' ' + stock.family.toLowerCase()} tape</dt><dd>{formatTape(width,units)}</dd>
        {refLength > 0 && <><dt>Wall reference tape</dt><dd>≈ {total(refLength,units)}</dd></>}
        {source != null && <><dt>Source floor to centre · {scan?.section?.sourceHeight ? 'entered' : 'estimate'}</dt><dd>{dim(source,units)}</dd></>}
        {scan?.keyFit?.calibration && <><dt>File face Ø {dim(scan.keyFit.calibration.rawDiameter,units)}</dt><dd>×{scan.keyFit.calibration.scale.toFixed(5)}</dd></>}
        {scan?.section && <><dt>Cut above source floor</dt><dd>{dim(scan.section.cut, units)}</dd></>}
      </dl>
      {tags.length > 0 && <p>Print tags separately. Check the {dim(tags[0].size,units)} black square. Place tag 0 above{tags.some(t => t.id === 1) && ' and tag 1 on the right'}. Leave {dim(.05,units)} clear.</p>}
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
  return <svg viewBox="0 0 238 190" role="img" aria-label="Front elevation, wall reference and start tags">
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
    <text x="119" y="185" textAnchor="middle" fontSize="12" fill="#45515d">Shop floor</text>
  </svg>
}

function Summary({ all, session }: { all: Run[]; session: SessionThing }) {
  const f = session.features
  const u = session.attributes.units
  const result = checkResult(session)
  const points = f.site.properties.nativePlacement?.marks.length ?? result.points
  const length = all.reduce((sum,r) => sum + r.length, 0)
  const state = f.site.properties.nativePlacement ? 'Ungraded' : result.fail || result.issue ? 'Stop · Review' : result.pass ? 'Samples passed' : result.count ? 'In progress' : 'Unchecked'
  return <div className="fs-stats">
    <div>Layout guides<strong className="num">{all.length}</strong></div>
    <div>Guide length<strong className="num">{total(length,u)}</strong></div>
    <div>Green target<strong className="num">± {fmtLen(physicalLimit(f.key.properties.tolerance.green),u,3)} {u}</strong></div>
    <div>Checks · {points} {points === 1 ? 'point' : 'points'}<strong data-stop={result.fail || undefined}>{state}</strong></div>
  </div>
}

function Schedule({ rows, session }: { rows: Run[]; session: SessionThing }) {
  const { units } = session.attributes
  const height = session.features.site.properties.floorToCenter
  function pair(p: Vec3, wall: boolean) {
    const value = (n: number) => fmtLen(n,units).replace(/^-0\.0+$/, m => m.slice(1))
    return value(p[0])+', '+value(wall ? p[1]+height : p[2])
  }
  return <>
    <p className="fs-info">{(session.features.site.properties.floorMap || session.features.site.properties.nativePlacement) ? 'Measure from the plan origin in the direction shown on the drawing. X is right and Z is down the page.' : 'Face the wall. From the floor below the centre, measure right (+) or left (−), then out for floor lines or up for wall lines.'} Offsets and lengths use <b>{units === 'in' ? 'inches' : 'millimetres'}</b>. Tape side follows the path from start to end.</p>
    <div className="fs-overflow" tabIndex={0} role="region" aria-label="Layout guide schedule">
      <table>
        <thead><tr><th>No.</th><th>Plane</th><th>Start</th><th>Halfway</th><th>End</th><th>Length</th><th>Side</th><th>Width · {units}</th></tr></thead>
        <tbody>
          {rows.map(r => {
            const wall = r.line.plane === 'wall'
            return <tr key={r.number}>
              <td>{r.number}</td><td>{wall ? 'Wall' : 'Floor'}</td>
              <td>{pair(r.start,wall)}</td>
              <td>{pair(r.mid,wall)}</td>
              <td>{r.closed ? 'Loop' : pair(r.end,wall)}</td>
              <td>{fmtLen(r.length, units)}</td>
              <td>{r.line.lane?.side?.replace('center','centre') ?? 'centre'}</td>
              <td>{unitValue(r.width,units)}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
    <p className="fs-note">Halfway follows the path. Use the phone for curves and turns. The last column gives tape width. Guide lengths exclude the wall reference, overlap and waste.</p>
  </>
}

function FieldLog({ session }: { session: SessionThing }) {
  const units = session.attributes.units
  return <section className="fs-log">
    <h3>Independent checks <span>Operator ____________________ &nbsp; Date ____________</span></h3>
    <p>Cover every guide and both ends. Use five independent marks at least {fmtLen(CHECK_SPACING, units, units === 'mm' ? 0 : 2)} {units} apart. Include a green {session.features.layout.properties.lines.some(l => l.plane === 'floor') && 'floor '}mark. Freeze bounds first. At least 90% of locations must fit. Every miss must meet the original and current limits and {dim(INCH / 4, units)}.</p>
    <div className="fs-overflow">
      <table>
        <thead><tr><th>Guide / location</th><th>Grade</th><th>Predicted ± {units}</th><th>Miss · {units}</th><th>Inside?</th></tr></thead>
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
    <p className="fs-info">At {result.inside} of {result.points} locations, all readings were within their original bounds. {result.greenOk} of {result.green} green readings met the limit. Rows marked * are historical or incomplete and do not count toward this result.</p>
    <div className="fs-overflow">
      <table className="fs-recorded">
        <thead><tr><th>No.</th><th>Guide</th><th>Position · X, Y, Z ({units})</th><th>Predicted ± {units}</th><th>Miss · {units}</th><th>Inside?</th></tr></thead>
        <tbody>
          {entries.slice(start,start+perSheet).map((e,i) => {
            const current = result.current.includes(e)
            const idx = lines.findIndex(l=>l.id === e.lineId)
            return <tr key={start+i}>
              <td>{start+i+1}{!current && '*'}</td>
              <td>{idx < 0 ? '—' : String(idx+1).padStart(2,'0')}</td>
              <td>{e.X.map(x=>fmtLen(x,units)).join(', ')}</td>
              <td>{e.displayed != null ? fmtLen(e.displayed,units,3) : '—'}</td>
              <td>{fmtLen(e.measured,units,3)}</td>
              <td>{result.overLimit.includes(e) ? 'STOP' : !current || e.displayed == null ? '—' : e.measured <= e.displayed ? 'Yes' : 'No'}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
    <p className="fs-note">{session.features.site.properties.floorMap ? 'Check coordinates use the source frame. X is right, Z is down the drawing and floor Y is constant.' : 'The origin is the centre on the wall. X is right, Y is up and Z is out into the room.'} Inside compares the miss to the displayed prediction before rounding. STOP means the measured miss exceeded a physical limit.</p>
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
        <h2 ref={title} tabIndex={-1} id="field-sheet-title">Field sheet</h2>
        <Button variant="primary" onClick={() => window.print()}><Printer/> Print or save PDF</Button>
        <Button variant="ghost" onClick={onClose} ariaLabel="Close"><Close/></Button>
      </div>
      {groups.map((rows,i) => <TitleBlock key={'plan'+i} session={session} title="Floor plan" page={i+1} count={count}>
        <Summary session={session} all={all}/>
        <FloorDrawing all={all} rows={rows} session={session}/>
        <WallSetup session={session}/>
        <p className="fs-notes">{notes ? <><b>Notes &nbsp; </b>{notes}</> : 'Confirm the reference size, floor height, room side and guide selection before taping. Check the scan for gaps and duplicate outlines.'}</p>
      </TitleBlock>)}
      {groups.map((rows,i) => <TitleBlock key={'runs'+i} session={session} title="Guide schedule" page={groups.length+i+1} count={count}>
        {rows.length ? <Schedule session={session} rows={rows}/> : <p className="fs-info">No layout lines yet. Add guides before making any checks.</p>}
        {ar?<p className="fs-note">AR observations are ungraded. Confirm the placement with independent physical marks.</p>:<FieldLog session={session}/>}
      </TitleBlock>)}
      {ar && Array.from({length:nativePages},(_,i)=><TitleBlock key={'ar'+i} session={session} title="AR observations" page={2*groups.length+records+i+1} count={count}>
        <p className="fs-info">Measurements were entered by hand at the numbered guide vertices. These readings have no frozen error bounds and cannot establish a pass.</p>
        <table><thead><tr><th>Guide</th><th>Vertex</th><th>X · {units}</th><th>Z · {units}</th><th>Miss · {units}</th></tr></thead>
          <tbody>{ar.marks.slice(i*perSheet,(i+1)*perSheet).map((mark,k)=>{
            const run=all.find(r=>r.line.id===mark.lineId)!
            const point=run.line.pts[mark.index]
            return <tr key={k}><td>{run.number}</td><td>{mark.index+1}</td><td>{unitValue(point[0],units)}</td><td>{unitValue(point[2],units)}</td><td>{nativeStops.includes(mark) && 'STOP · '}{unitValue(mark.missMm / 1000,units)}</td></tr>
          })}</tbody></table></TitleBlock>)}
      {Array.from({length:records},(_,i)=><TitleBlock key={'log'+i} session={session} title="Recorded checks" page={groups.length*2+i+1} count={count}>
        <RecordedChecks session={session} start={i*perSheet}/>
      </TitleBlock>)}
    </div>, document.body
  )
}
