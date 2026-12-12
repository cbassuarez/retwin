import { useEffect, useMemo, useState } from 'react'
import { decimalInput, displayMeasure, locale, t } from '../i18n'
import { useSelectionStrip } from './selectionStrip'
import { floorProbe } from '../lib/cutSensitivity'
import { floorDifference, outlineOffsets, type FloorHeights, type FloorRequest, type FloorSquare } from '../lib/floorHeights'
import type { Vec3 } from '../lib/linalg'
import type { Placement } from '../lib/preparation'
import { limit } from '../lib/sourceReview'
import { measure, metres, unitValue, type Units } from '../lib/units'
import '../styles/floorCheck.css'

type Props = {
  choice: Placement
  triangles: (frame: number[]) => Float32Array
  section: { cut: number; sourceHeight?: number }
  units: Units
}

export function FloorCheck({ choice, triangles, section, units }: Props) {
  const [opened, open] = useState(false)
  const job = useMemo(() => ({ choice, triangles, floor: floorProbe(choice, section).floor }),
    [choice, triangles, section.cut, section.sourceHeight])
  const [result, setResult] = useState<{ job: typeof job; value: FloorHeights | null }>()
  const current = result?.job === job ? result.value : undefined
  useEffect(() => {
    if (!opened || current !== undefined || job.floor == null) return
    let active = true
    let worker: Worker | undefined
    const finish = (value: FloorHeights | null) => { if (active) setResult({ job, value }) }
    try {
      worker = new Worker(new URL('../worker/floorHeights.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => finish(event.data)
      worker.onerror = () => finish(null)
      const pos = job.triangles(job.choice.toKey)
      worker.postMessage({ pos, floor: job.floor, contours: job.choice.contours } satisfies FloorRequest, [pos.buffer])
    } catch { finish(null) }
    return () => { active = false; worker?.terminate() }
  }, [job, opened, current])

  if (job.floor == null) return null
  return <details className="floor-check" onToggle={e => open(e.currentTarget.open)}>
    <summary>{t('Inspect floor heights')}</summary>
    {current ? <HeightPair key={locale()} map={current} lines={choice.contours} units={units} /> :
      opened && <p role="status">{current === null
        ? t('There is too little clear floor here. Rescan the base of the walls from another direction.')
        : t('Finding the floor and checking the walls…')}</p>}
  </details>
}

const names = ['A','B']
const moves: Record<string, [number,number]> = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }

function HeightPair({ map, lines, units }: { map: FloorHeights; lines: Vec3[][]; units: Units }) {
  const { columns, rows, squares, x, z, size } = map
  const [pair, select] = useState(map.pair)
  const [active, mark] = useState(0)
  const strip = useSelectionStrip(active)
  const [raw, change] = useState(['',''])
  const [hint, setHint] = useState('')
  const points = pair.map(index => squares[index])
  const dim = (m: number) => displayMeasure(measure(m, units))
  const offset = (m: number) => displayMeasure(measure(Math.abs(m), units, units === 'in' ? 1 : 0))
  const drop = raw.map(input => {
    const text = decimalInput(input)
    const value = metres(Number(text), units)
    return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && value > 0 && value < 1000 ? value : NaN
  })
  const invalid = raw.map((value, i) => !!value.trim() && !Number.isFinite(drop[i]))
  const difference = floorDifference(points[0].height, points[1].height, drop[0], drop[1])
  const rise = points[1].height - points[0].height
  const step = Math.min(300 / columns, 254 / rows)
  const left = (340 - step*columns) / 2, top = 18
  const center = (s: FloorSquare) => [left + (s.col+.5)*step, top + (s.row+.5)*step]
  const focus = points[active]
  const { across, along } = useMemo(() => outlineOffsets(lines,
    x + (focus.col+.5)*size, z + (focus.row+.5)*size), [lines, x, z, focus, size])
  const [cx,cy] = center(focus)
  const path = useMemo(() => lines.map(line => 'M'+line.map(([u,,v]) =>
    [(left + (u-x)*step/size).toFixed(2), (top + (v-z)*step/size).toFixed(2)].join(',')).join('L')).join(''),
    [lines, left, step, x, z, size])

  function replace(i: number, index: number) {
    if (index < 0) return setHint('The selected square has too few floor samples.')
    if (index === pair[1-i]) return setHint('Keep the two points in different squares.')
    setHint('')
    if (index === pair[i]) return
    select(i === 0 ? [index, pair[1]] : [pair[0], index])
    change(raw.map((value, j) => i === j ? '' : value))
  }

  return <div className="floor-inspector">
    <p className="floor-caption">{t('Height above or below the estimated floor')}</p>
    <svg viewBox={'0 0 340 '+(rows*step + 2*top)} aria-hidden="true" onClick={event => {
      const m = event.currentTarget.getScreenCTM()
      if (!m) return
      const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(m.inverse())
      const col = Math.floor((p.x - left)/step), row = Math.floor((p.y - top)/step)
      const index = squares.findIndex(s => s.col === col && s.row === row)
      if (pair.includes(index)) { mark(pair.indexOf(index)); setHint('') }
      else replace(active, index)
    }}>
      {squares.map(s => <rect key={s.col+','+s.row} x={left+s.col*step+.5} y={top+s.row*step+.5}
        width={step-1} height={step-1} fill={s.height < 0 ? '#0069bd' : '#da6913'}
        fillOpacity={Math.min(.92,.09 + Math.abs(s.height)/.038)} />)}
      <path d={path} stroke="#1d3746" strokeWidth="1.45" fill="none" />
      <path d={'M'+center(points[0])+'L'+center(points[1])} stroke="#152f49" strokeWidth="1.4" strokeDasharray="4 3" />
      <g stroke="#0059bd" strokeWidth="1.8" fill="none">
        {across != null && <path d={`M${cx},${cy}h${across*step/size}m0,-4v8`} />}
        {along != null && <path d={`M${cx},${cy}v${along*step/size}m-4,0h8`} />}
      </g>
      {points.map((s,i) => <g key={i} transform={'translate('+center(s)+')'}>
        <circle r={Math.min(12,step*.46)} fill={active === i ? '#0059bd' : '#162d44'} stroke="white" strokeWidth="2" />
        <text fill="white" textAnchor="middle" y="4" fontWeight="600" fontSize="12">{names[i]}</text>
      </g>)}
    </svg>
    <div className="floor-levels">
      {points.map((s,i) => <button type="button" key={i} aria-pressed={active === i}
        aria-label={t('Floor point {point}',{point:names[i]})+' '+dim(s.height)}
        onClick={() => { mark(i); setHint('') }} onKeyDown={e => {
          if (!Object.hasOwn(moves,e.key)) return
          e.preventDefault()
          const [dc,dr] = moves[e.key]
          mark(i)
          for (let n=1; n < Math.max(columns,rows); n++) {
            const index = squares.findIndex(q => q.col === s.col+n*dc && q.row === s.row+n*dr)
            if (index >= 0 && index !== pair[1-i]) return replace(i, index)
          }
        }}>
        <strong>{names[i]}</strong>
        <span className="num" data-high={s.height>0}>{s.height>0?'+':''}{dim(s.height)}</span>
        {i === active && strip}
      </button>)}
    </div>
    {(across != null || along != null) && <p className="floor-offsets">
      {t('From {point} to the outline', {point:names[active]})}
      {across != null && <span className="num">{across < 0 ? '←' : '→'} {offset(across)}</span>}
      {along != null && <span className="num">{along < 0 ? '↑' : '↓'} {offset(along)}</span>}
    </p>}
    <p className="floor-caption">{t('Each square covers {size} per side. Blank areas lack reliable samples.',{size:dim(size)})}
      {' '}{t('Tap a square or use the arrow keys to move the selected point.')}</p>
    <p role="status"><strong>{hint ? t(hint) : unitValue(Math.abs(rise),units) === 0
      ? t('The scan puts both points at the same height.') : rise > 0
      ? t('The scan puts B {distance} higher than A.',{distance:dim(rise)})
      : t('The scan puts B {distance} lower than A.',{distance:dim(-rise)})}</strong></p>
    <p>{t('Measure down from one level line to the floor at A and B. Check for a step or an object first.')}</p>
    <div className="floor-drops">
      {names.map((point,i) => <label key={point}>{t('Drop to {point}',{point})} ({units})
        <input className="field-input" inputMode="decimal" value={raw[i]} aria-invalid={invalid[i]}
          onChange={e => { change(raw.map((v,j) => i===j ? e.target.value : v)); setHint('') }} />
      </label>)}
    </div>
    {invalid.some(Boolean) ? <p role="alert">{t('Enter a positive length in {units}.',{units})}</p> :
      difference != null && <p role="status" className={difference > limit ? 'sp-notice' : ''}>
        {difference > limit
          ? t('The scan and your readings differ by {distance}. Rescan both areas and the wall base from another direction.', {distance:dim(difference)})
          : t('These two areas agree within {limit}. The rest of the floor still needs a check.',{limit:dim(limit)})}
      </p>}
    {raw.some(Boolean) && <button className="sp-link" type="button" onClick={() => change(['',''])}>{t('Clear floor readings')}</button>}
    <p className="floor-caption">{t('The readings stay here. They do not change the plan or verify placement.')}</p>
  </div>
}
