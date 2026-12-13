import { useMemo, useState } from 'react'
import { decimalInput, displayMeasure, locale, t } from '../i18n'
import { endName, extraSpans, spanVisible } from '../lib/extraSpan'
import type { Vec3 } from '../lib/linalg'
import { limit } from '../lib/sourceReview'
import { maxReadings, spanResult, type ExtraSpan, type SourceScale } from '../lib/sourceScale'
import { measure, metres, type Units } from '../lib/units'
import { drawing } from './sourceSectionPath'

type Pair = ExtraSpan['points']
type Context = { units: Units; scale: SourceScale; lines: Vec3[][] }
type Input = Context & { before: Vec3[][]; omit: number[]; onCompare: (span: ExtraSpan) => void }

const dim = (value: number, units: Units) => displayMeasure(measure(value, units))

function SpanMap({ lines, points, end }: { lines: Vec3[][]; points: Pair; end: string }) {
  const { path, xy } = useMemo(() => drawing(lines), [lines])
  const markers = points.map(xy)
  return <div className="source-map">
    <svg viewBox="0 0 340 212" fill="none" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="2.5" />
      <path d={'M'+markers.join('L')} stroke="var(--retwin-blueprint)" strokeWidth="4" />
      {markers.map(([x,z],i) => <g key={i} transform={'translate('+x+','+z+')'}>
        <circle r="13" fill="var(--retwin-blueprint)" stroke="white" strokeWidth="2" />
        <text y="5" textAnchor="middle" fontWeight="600" fill="white">{i ? end : 'D'}</text>
      </g>)}
    </svg>
  </div>
}

export function ExtraRecord({ units, scale, extra, lines }: Context & { extra: ExtraSpan }) {
  const { adjusted, difference, disagrees } = spanResult(extra)
  const end = endName(scale, extra.points)
  return <div className="extra-record">
    <strong>{t('Source check')} · D–{end}</strong>
    {spanVisible(extra.points, lines)
      ? <SpanMap lines={lines} points={extra.points} end={end} />
      : <p>{t('These points are outside the current outline. The reading refers to the original adjusted section.')}</p>}
    <dl className="source-gaps">
      <div><dt>{t('Adjusted')}</dt><dd>{dim(adjusted, units)}</dd></div>
      <div><dt>{t('Measured')}</dt><dd>{dim(extra.measured, units)}</dd></div>
      <div><dt>{t('Difference')}</dt><dd>{dim(difference, units)}</dd></div>
    </dl>
    <p role="status" className={disagrees ? 'sp-notice' : ''}>{disagrees
      ? t('The adjusted distance differs by {distance}. Check the corners and units. If they match, rescan this area.',
        { distance: dim(Math.abs(difference), units) })
      : t('This distance agrees within {limit}. The rest of the model and its placement still need a check.',
        { limit: dim(limit, units) })}</p>
    <p className="source-help">{t('This reading is saved with the plan. It never changes the scale.')}</p>
  </div>
}

export function PreviousReadings({scale,units,lines}: Context) {
  const [expanded,setExpanded] = useState(false)
  if (!scale.previous?.length) return null
  return <details className="source-check" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{t('Previous readings')} · {scale.previous.length}</summary>
    {expanded && scale.previous.map((extra,i) =>
      <ExtraRecord key={i} units={units} scale={scale} extra={extra} lines={lines} />)}
  </details>
}

function Reading({ before, lines, omit, scale, units, onCompare, repeat }: Input & { repeat?:boolean }) {
  const choices = useMemo(() => repeat && scale.extra ? [scale.extra.points] :
    extraSpans(before, lines, omit, scale).filter(pair =>
      !scale.extra || JSON.stringify(pair) !== JSON.stringify(scale.extra.points)),
    [before, lines, omit, scale, repeat])
  const [index, choose] = useState(0)
  const [raw, setRaw] = useState('')
  const points = choices[index]
  const shown = useMemo(() => lines.filter((_, i) => !omit.includes(i)), [lines, omit])
  if (!points) return <p>{t('No other distinct corners are available here. Check another distance in the room before taping.')}</p>
  const end = endName(scale, points)
  const text = decimalInput(raw)
  const measured = metres(Number(text), units)
  const valid = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && measured > 0 && measured < 1000
  return <form className="extra-reading" onSubmit={event => {
    event.preventDefault()
    if (valid) onCompare({ points, measured })
  }}>
    <p>{t('Measure straight from {start} to {end} in the original room, {height} above the floor. Choose a clear path and enter your reading before you compare.',
      { start:'D', end, height: dim(scale.cut,units) })}</p>
    {end !== 'E' && <p>{t('Point {point} is also on the original triangle.', { point:end })}</p>}
    <SpanMap lines={shown} points={points} end={end} />
    {choices.length > 1 && <button type="button" className="sp-link" onClick={() => {
      choose((index+1) % choices.length)
      setRaw('')
    }}>{t('Try another pair')}</button>}
    <label>D–{end} · {t('Measured')} ({units})
      <input className="field-input" inputMode="decimal" autoComplete="off" value={raw}
        aria-invalid={!!raw.trim() && !valid} onChange={e => setRaw(e.currentTarget.value)} />
    </label>
    {!!raw.trim() && !valid && <p role="alert">{t('Enter a positive length in {units}.', { units })}</p>}
    <button className="source-adjust" type="submit" disabled={!valid}>{t('Compare distance')}</button>
  </form>
}

export function ExtraDistance(props: Input) {
  const { scale, units, lines, omit } = props
  const [open, show] = useState(false)
  const [repeat, setRepeat] = useState(false)
  const shown = useMemo(() => lines.filter((_,i) => !omit.includes(i)), [lines, omit])
  if (scale.extra) return <>
    <ExtraRecord units={units} scale={scale} extra={scale.extra} lines={shown} />
    <PreviousReadings units={units} scale={scale} lines={shown} />
    {(scale.previous?.length ?? 0)+1 >= maxReadings ? <p>{t('Reading limit reached.')}</p> : open ? <>
      <Reading key={locale()} {...props} repeat={repeat} onCompare={value => { show(false); props.onCompare(value) }} />
      <button type="button" className="sp-link" onClick={()=>show(false)}>{t('Cancel')}</button>
    </> : <div className="sp-links">
      {spanVisible(scale.extra.points,shown) && <button type="button" onClick={() => { setRepeat(true); show(true) }}>{t('Record again')}</button>}
      <button type="button" onClick={() => { setRepeat(false); show(true) }}>{t('Check another distance')}</button>
    </div>}
  </>
  return <details className="source-check" onToggle={e => show(e.currentTarget.open)}>
    <summary>{t('Check another distance')}</summary>
    {open && <Reading key={locale()} {...props} onCompare={value => { show(false); props.onCompare(value) }} />}
  </details>
}
