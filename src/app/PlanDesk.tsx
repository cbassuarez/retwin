import { useMemo, useState, lazy, Suspense } from 'react'
import { checkResult } from '../lib/checks'
import { footprintBounds } from '../lib/drawing'
import { lineLength, pointAlong } from '../lib/layout'
import { stockById } from '../lib/tape'
import { LaneSidePicker } from './TapeStock'
import { v3 } from '../lib/linalg'
import { Drawing } from './Drawing'
import { ChevronLeft, ChevronRight, Close, Printer } from './icons'
import { formatTape, totalLength } from '../lib/units'
import { fmtLen } from './ui'
import type { AppCtx } from './ctx'
import type { StepId } from './StepDialog'
import '../styles/desk.css'

const RoomGuide = lazy(() => import('./RoomGuide').then(m=>({default:m.RoomGuide})))
const RoomPlacement = lazy(() => import('./RoomPlacement').then(m=>({default:m.RoomPlacement})))
const FieldSheet = lazy(() => import('./FieldSheet').then(m => ({ default: m.FieldSheet })))

type Action = { text: string; place?:boolean; label?: string; step?: StepId; run?: () => void }

export function PlanDesk({ ctx, unsaved, next, step, start }: {
  ctx: AppCtx; unsaved: boolean; next: Action | null; step: (id: StepId) => void; start: () => void
}) {
  const { session, scans, units, patch } = ctx
  const f = session.features
  const lines = f.layout.properties.lines
  const site = f.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const [focus, setFocus] = useState(-1)
  const [station, setStation] = useState(0)
  const [room, place] = useState<'guide'|'tags'|null>(null)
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
  const checkLabel = checks.fail ? 'Checks failed' : danger ? 'Review setup' : checks.pass ? 'Sampled points passed' :
    checks.points < 5 ? 'Field checks' : checks.floor ? 'Check a green floor point' : 'Check a green point'
  const floor = line?.plane === 'floor'
  const closed = line && line.pts.length > 3 && v3.norm(v3.sub(line.pts[0], line.pts[line.pts.length - 1])) < .001
  return <div className="desk">
    <Drawing session={session} scan={scan} focus={focus} station={station} onFocus={select} />
    <aside className="desk-panel" aria-label="Layout details">
      <div className="desk-summary">
        <div className="desk-mobile">
          <span>{line ? 'Line ' + String(focus + 1).padStart(2, '0') : lines.length + (lines.length === 1 ? ' tape line' : ' tape lines')}</span>
          <span className="num">{line ? len(lineLength(line.pts)) : totalLength(total, units)}</span>
          {line ? <button onClick={() => select(-1)}>Show all</button> :
            <button onClick={() => patch(s => { s.attributes.units = units === 'in' ? 'mm' : 'in' })}>
              {units === 'in' ? 'Use mm' : 'Use inches'}
            </button>}
        </div>
        <div className="desk-heading">
          <h2>{line ? 'Line ' + String(focus + 1).padStart(2, '0') : 'Layout'}</h2>
          {line ? <button className="desk-close" onClick={() => select(-1)} aria-label="Show all lines"><Close size={19} /></button> :
            <div className="desk-unit" role="group" aria-label="Drawing units">
              {(['in','mm'] as const).map(u => <button aria-pressed={units === u} key={u} onClick={() => patch(s => { s.attributes.units = u })}>{u}</button>)}
            </div>}
        </div>
        <div className="desk-stats">
          <div><small>{line ? 'Guide length' : 'Total length'}</small>
            <strong className="num">{line ? len(lineLength(line.pts)) : totalLength(total, units)}</strong></div>
          <div><small>{line ? 'Surface' : 'Tape lines'}</small>
            <strong className="num">{line ? (floor ? 'Floor' : 'Wall') : lines.length}</strong></div>
        </div>
        {!!lines.length && <div className="desk-picker">
          <select aria-label="Locate a line" value={focus} onChange={e => select(+e.target.value)}>
            <option value="-1">Inspect a tape line</option>
            {lines.map((l, i) => <option key={l.id} value={i}>{String(i + 1).padStart(2, '0')} · {len(lineLength(l.pts))} · {l.source === 'twin-section' ? 'Scan' : l.label}</option>)}
          </select>
          <button aria-label="Previous line" disabled={focus <= 0} onClick={() => select(focus - 1)}><ChevronLeft /></button>
          <button aria-label="Next line" disabled={focus >= lines.length - 1} onClick={() => select(focus + 1)}><ChevronRight /></button>
        </div>}
        {line && <section className="desk-trace">
          <label>From start <span className="num">{len(lineLength(line.pts) * station)}</span>
            <input type="range" aria-label="Position along line" min={0} max={1000} value={Math.round(1000 * station)}
              aria-valuetext={len(lineLength(line.pts)*station)} onChange={e => setStation(+e.target.value / 1000)} />
          </label>
          <dl>
            <dt>{pos[0] < 0 ? 'Left of centre' : 'Right of centre'}</dt><dd>{len(Math.abs(pos[0]))}</dd>
            <dt>{floor ? pos[2] < 0 ? 'Behind wall' : 'Out from wall' : 'Above floor'}</dt><dd>{len(floor ? Math.abs(pos[2]) : site.floorToCenter + pos[1])}</dd>
          </dl>
          <p>{site.floorMap ? 'Offsets use the plan origin and direction shown above.' : floor ? 'Measure from the floor below the wall centre.' : 'Measure from the wall centre and the floor.'}</p>
          <div className="desk-side">
            <h3>Tape position</h3>
            <LaneSidePicker closed={closed} hasTowards={!!line.lane?.towards} value={line.lane?.side ?? 'center'} onChange={side => patch(s => {
              const l = s.features.layout.properties.lines[focus]
              if (l?.id === line.id) l.lane = { ...l.lane, side }
            })}/>
            <p>{!line.lane || line.lane.side === 'center' ? 'The tape straddles the line. Pick a side to follow one edge.' :
              'Place the tape edge on the solid line. The other edge is dashed.'}</p>
          </div>
        </section>}
        {!line && <div className="desk-info">
          <dl>
            {bounds && <><dt>Width</dt><dd>{len(bounds.width)}</dd><dt>Depth incl. wall</dt><dd>{len(bounds.depth)}</dd></>}
            {shape && !site.floorMap && <><dt>{shape.kind === 'circle' ? 'Rim diameter' : 'Wall square'}</dt><dd>{len(shape.size)}</dd></>}
            {calibration && <><dt>File Ø {len(calibration.rawDiameter)}</dt><dd>×{calibration.scale.toFixed(5)}</dd></>}
             {site.floorMap ? <><dt>Floor tags</dt><dd>{site.floorMap.marks.length}</dd></> : <><dt>Floor to centre</dt><dd>{len(site.floorToCenter)}</dd></>}
            <dt>Green target</dt><dd>±{fmtLen(f.key.properties.tolerance.green, units, units === 'in' ? 3 : 2)} {units}</dd>
          </dl>
          <button className="desk-stock" onClick={() => step('key')}>
            <i style={{ backgroundColor: 'rgb(' + stock.color.join(',') + ')' }} />
            <span>{stock.colorName} · {stock.family}</span>
            <span className="num">{formatTape(site.measuredTapeWidth ?? site.tapeWidth, units)}</span><ChevronRight/>
          </button>
          <button className="desk-verify" onClick={() => step('check')} data-state={danger ? 'bad' : checks.pass ? 'ok' : ''}>
            <span>{checkLabel}</span>
            <span className="num">{checks.points} / 5</span><ChevronRight/>
          </button>
        </div>}
      </div>
      <div className="desk-actions">
        {next && <p data-danger={danger || undefined}>{next.text}</p>}
        <div>
          <button className="desk-paper" disabled={unsaved} data-preload="sheet" onClick={() => print(true)}><Printer size={17}/> Field sheet</button>
          {next?.label && <button className="desk-go" data-preload={primaryPlacement && scan ? 'room' : undefined} onClick={primaryPlacement ? ()=>place('guide') : next.run ?? (() => next.step && step(next.step))}>{next.label}<ChevronRight /></button>}
        </div>
        <div className="desk-room">
          {!blocked && canPlace && !primaryPlacement && <button className="desk-camera" data-preload={scan ? 'room' : undefined} onClick={()=>place('guide')}>Place in room <ChevronRight /></button>}
          {canPlace && !unsaved && !checks.fail && site.floorMap && <button className="desk-camera" data-preload="placement" onClick={()=>place('tags')}>Edit placement <ChevronRight /></button>}
          {!blocked && !next?.run && (!canPlace || site.floorMap) && <button className="desk-camera" onClick={start}>Open field view <ChevronRight /></button>}
        </div>
      </div>
    </aside>
    {room && (!blocked || room === 'tags') && <Suspense fallback={<p role="status">Opening placement…</p>}>
      {room === 'guide' ?
        <RoomGuide ctx={ctx} focus={focus} close={()=>place(null)} tags={()=>place('tags')} wall={()=>{place(null);start()}} /> :
        <RoomPlacement ctx={ctx} close={()=>place(null)} print={()=>{place(null);ctx.openTagSheet()}} />}
    </Suspense>}
    {sheet && !unsaved && <Suspense fallback={<div role="status" className="absolute inset-0 p-6">Preparing field sheet…</div>}>
      <FieldSheet session={session} onClose={() => print(false)} />
    </Suspense>}
  </div>
}
