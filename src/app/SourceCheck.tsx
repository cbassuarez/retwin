import { useEffect, useMemo, useState } from 'react'
import { decimalInput, displayMeasure, formatNumber, locale, t } from '../i18n'
import type { LayoutLine, ScanMeta } from '../lib/session'
import type { Vec3 } from '../lib/linalg'
import { compareDimensions, letters, spans, usableTriangle, type SourceDimensions, type Triangle } from '../lib/sourceDimensions'
import { limit, type SourceComparison } from '../lib/sourceReview'
import { scaleCandidate, type SourceScale } from '../lib/sourceScale'
import { measure, metres, type Units } from '../lib/units'
import '../styles/sourceCheck.css'

const dim = (m: number, units: Units) => displayMeasure(measure(m, units))
const messages = {
  mismatch: 'The scan and your measurements disagree. Confirm the corners and units before you tape.',
  impossible: 'The three measurements cannot form a triangle. Check the numbers and corners.',
  distortion: 'One scale cannot fit all three spans. Check the corners and scan the room again from another direction.',
  scale: 'Check the file units. The same scale change could fit all three spans. Verify another length before you resize the file.',
  within: 'These spans agree within {limit}. Check the remaining corners and floor separately.',
  partial: 'Measure all three spans to check for distortion.',
}

export function ScaleReceipt({ scale, units }: { scale: SourceScale; units: Units }) {
  const raw = compareDimensions(scale.before, limit)
  const adjusted = compareDimensions({points:scale.after, measured:scale.before.measured},limit)
  return <div className="scale-receipt">
    <p className="num">A–B &nbsp; ×{formatNumber(scale.factor, 5)} · {t('Cut at {height}',{height:dim(scale.cut,units)})}</p>
    <table>
      <thead><tr><th /><th>{t('File')}</th><th>{t('Adjusted')}</th><th>{t('Measured')}</th></tr></thead>
      <tbody>{spans.map(([a,b],i) => <tr key={i}>
        <th scope="row">{letters[a]}–{letters[b]}</th>
        <td>{dim(raw.lengths[i],units)}</td>
        <td>{dim(adjusted.lengths[i],units)}</td>
        <td>{dim(scale.before.measured[i]!,units)}</td>
      </tr>)}</tbody>
    </table>
    <p>{t('Difference')} · A–C {dim(Math.abs(adjusted.deltas[1]!),units)} · B–C {dim(Math.abs(adjusted.deltas[2]!),units)}</p>
    <p>{t('Check another length and the floor before taping.')}</p>
  </div>
}

export function SourceRecord({ scan, units, lines }: { scan: ScanMeta; units: Units; lines: LayoutLine[] }) {
  const [open, setOpen] = useState(false)
  const scale = scan.sourceScale
  const data = scale ? { points: scale.after, measured: scale.before.measured } : scan.sourceDimensions
  if (!data) return null
  const { measured, points } = data
  const { lengths, status } = compareDimensions(data, limit)
  // A plan can have been edited since import. Only draw the stored markers
  // against an outline if all three locations are still present.
  const paths = open && (!scale || scale.cut === scan.section?.cut)
    ? lines.filter(l => l.scanId === scan.id && l.source === 'twin-section').map(l => l.pts) : []
  const map = paths.length && points.every(([x,z]) => paths.some(path => path.some(p => p[0] === x && p[2] === z)))
    ? drawing(paths) : undefined
  return <details className="source-record" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('Source check')}{scale ? ' · ×'+formatNumber(scale.factor,5) :
      scan.section && ' · '+t('Cut at {height}',{height:dim(scan.section.cut,units)})}</summary>
    {map && <div className="source-map">
      <svg viewBox="0 0 340 212" fill="none" aria-hidden="true">
        <path d={map.path} stroke="currentColor" strokeWidth="2.5" />
        <polygon points={points.map(map.xy).join(' ')} stroke="var(--retwin-blueprint)" fill="#0059bd0b" strokeDasharray="5 4" />
        {points.map((p,i) => <g key={i} transform={'translate('+map.xy(p)+')'}>
          <circle r="14" fill="var(--retwin-blueprint)" stroke="white" strokeWidth="2" />
          <text y="5" fill="white" fontWeight="600" textAnchor="middle">{letters[i]}</text>
        </g>)}
      </svg>
    </div>}
    {scale ? <ScaleReceipt scale={scale} units={units} /> : <>
    <dl className="source-gaps">
      {spans.map(([a,b],i) => <div key={i}>
        <dt>{letters[a]}–{letters[b]}</dt>
        <dd className="num">{t('Scan')} {dim(lengths[i],units)} · {t('Measured')} {measured[i] == null ? '—' : dim(measured[i],units)}</dd>
      </div>)}
    </dl>
    <p>{t(messages[status],{limit:dim(limit,units)})}</p>
    </>}
  </details>
}

export function ComparisonGaps({ comparison, units }: { comparison: SourceComparison; units: Units }) {
  const { worstDistance, floorDifference, distanceCapped } = comparison
  return <dl className="source-gaps">
    {worstDistance != null && <div>
      <dt>{t('Largest sampled gap between edges')}</dt>
      <dd className="num">{distanceCapped ? t('At least {length}', { length: dim(worstDistance, units) }) : dim(worstDistance, units)}</dd>
    </div>}
    {floorDifference != null && <div><dt>{t('Floor height difference')}</dt><dd className="num">{dim(floorDifference, units)}</dd></div>}
  </dl>
}

type Props = {
  lines: Vec3[][]
  units: Units
  cut: number
  data: SourceDimensions
  adjust?: () => void
  rejected: boolean
  onChange: (data: SourceDimensions, invalid: boolean) => void
}

function drawing(lines: Vec3[][]) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (const line of lines) for (const [x,,z] of line) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x)
    z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  }
  const scale = Math.min(280/(x1-x0), 154/(z1-z0))
  const xy = ([x,z]: number[]) => [170 + (x-(x0+x1)/2)*scale, 106 + (z-(z0+z1)/2)*scale]
  const path = lines.map(line => 'M' + line.map(([x,,z]) => xy([x,z]).join(',')).join('L')).join('')
  // One small target per screen cell is enough, even for dense scan contours.
  const targets = new Map<string, string>()
  for (const line of lines) for (const [x,,z] of line) {
    const [u,v] = xy([x,z])
    targets.set(Math.round(u/6)+','+Math.round(v/6), 'M'+u+','+v+'h0')
  }
  return { path, xy, dots: [...targets.values()].join('') }
}

export function SourceCheck(props: Props) {
  // Defer drawing a dense contour until requested. Keep drafts on close.
  const [opened, setOpened] = useState(false)
  return <details className="source-check" onToggle={e => { if (e.currentTarget.open) setOpened(true) }}>
    <summary>{t('Check scan dimensions')}</summary>
    {opened && <SectionInputs {...props} />}
  </details>
}

function SectionInputs({ lines, units, data, cut, onChange, adjust, rejected }: Props) {
  const [selected, select] = useState<number>()
  const [focus, highlight] = useState(0)
  const [raw, setRaw] = useState<(string | undefined)[]>([])
  const language = locale()
  useEffect(() => { setRaw([]); select(undefined) }, [lines,language])
  const { path, xy, dots } = useMemo(() => drawing(lines), [lines])
  const { points, measured } = data
  const { lengths, deltas, status } = compareDimensions(data, limit)
  const factor = status === 'scale' ? scaleCandidate(data) : undefined
  const shown = points.map(xy)
  const pair = spans[focus]
  const entered = measured.some(v => v !== null)
  const issue = status !== 'partial' && status !== 'within'
  const invalid = raw.some((v, i) => v?.trim() && measured[i] === null)

  // A moved corner invalidates the two readings that used it. The third
  // reading still has exactly the same endpoints.
  function replace(index: number, corner: [number,number]) {
    const next = [...points] as Triangle
    next[index] = corner
    if (!usableTriangle(next) || corner[0] === points[index][0] && corner[1] === points[index][1]) return
    const values = [...measured] as SourceDimensions['measured']
    spans.forEach(([a,b], i) => { if (a === index || b === index) values[i] = null })
    setRaw([])
    select(undefined)
    onChange({ points: next, measured: values }, false)
  }

  // The plan is a map of real section vertices. Never create a check
  // point at an arbitrary pixel or silently project onto a nearby wall.
  function pick(x: number, y: number) {
    if (selected === undefined) return
    let best = 24
    let point: [number,number] | undefined
    for (const line of lines) for (const [u,,v] of line) {
      const [a,b] = xy([u,v])
      const d = Math.hypot(a-x,b-y)
      if (d < best) { best = d; point = [u,v] }
    }
    if (point) replace(selected, point)
  }

  return <>
    <p>{t('Measure between the marked corners in the original room, {height} above the floor.', {height:dim(cut,units)})}</p>
    <div className="source-map">
      <svg viewBox="0 0 340 212" aria-hidden="true" fill="none" data-picking={selected !== undefined}
        onClick={event => {
          const frame = event.currentTarget.getScreenCTM()
          if (!frame) return
          const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(frame.inverse())
          pick(p.x,p.y)
        }}>
        <path d={path} stroke="currentColor" strokeWidth="2.5" />
        <polygon points={shown.join(' ')} stroke="#386b99" fill="#0059bd0b" strokeDasharray="5 4" />
        <path d={'M'+shown[pair[0]]+'L'+shown[pair[1]]} stroke="var(--retwin-blueprint)" strokeWidth="4" />
        {selected !== undefined && <path d={dots} stroke="var(--retwin-blueprint)" strokeLinecap="round" strokeWidth="6" />}
      </svg>
      {shown.map(([x,y], index) => <button type="button" key={index} aria-pressed={selected === index}
        aria-label={t('Move point {point}', { point: letters[index] })}
        style={{ left: x/3.4 + '%', top: y/2.12 + '%' }}
        onClick={() => select(selected === index ? undefined : index)}
        onKeyDown={event => {
          if (event.key === 'Escape') select(undefined)
          if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return
          event.preventDefault()
          const all = lines.flat()
          const start = all.findIndex(([u,,v]) => u === points[index][0] && v === points[index][1])
          const sign = ['ArrowUp','ArrowLeft'].includes(event.key) ? -1 : 1
          for (let n = 1; n < all.length; n++) {
            const [u,,v] = all[(start + sign*n + all.length) % all.length]
            const p = [...points] as Triangle
            p[index] = [u,v]
            if (Math.hypot(u-points[index][0], v-points[index][1]) > 1e-5 && usableTriangle(p)) {
              replace(index,[u,v]); break
            }
          }
        }}><span>{letters[index]}</span></button>)}
    </div>
    <p className="source-help">{selected == null ? t('Tap a marked point to replace it, then choose another corner.') :
      t('Choose a corner for {point}', { point: letters[selected] })}</p>
    <div className="source-values">
      <div aria-hidden="true"><span /><span>{t('Scan')}</span><span>{t('Measured')} ({units})</span><span>{t('Difference')}</span></div>
      {spans.map(([a,b], i) => {
        const name = letters[a]+'–'+letters[b]
        const d = deltas[i]
        return <label key={name} data-active={focus === i} data-miss={d != null && Math.abs(d) > limit+1e-10}>
          <strong>{name}</strong>
          <span className="num">{dim(lengths[i], units)}</span>
          <input inputMode="decimal" className="field-input" aria-label={name+' '+t('Measured')+' ('+units+')'}
            value={raw[i] ?? (measured[i] == null ? '' : dim(measured[i], units).split(' ')[0])}
            aria-invalid={!!raw[i]?.trim() && measured[i] == null} onFocus={() => highlight(i)}
            onChange={e => {
              const next = [...raw], values = [...measured] as SourceDimensions['measured']
              next[i] = e.currentTarget.value
              const text = decimalInput(e.currentTarget.value)
              const value = metres(Number(text), units)
              values[i] = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && value > 0 && value < 1000 ? value : null
              setRaw(next)
              onChange({ points, measured: values }, next.some((v,j) => !!v?.trim() && values[j] === null))
            }} />
          <span className="num">{d == null ? '—' : dim(Math.abs(d), units)}</span>
        </label>
      })}
    </div>
    <p role="status" className={invalid || issue ? 'sp-notice' : ''}>{invalid ?
      t('Enter a positive length in {units}.', { units }) : rejected ?
      t('The outline or corners changed at this height. Keep the original scale and check the room again.') : factor && adjust ?
      t('A–B would scale the whole model by ×{factor}. Retwin checks A–C and B–C separately. The original file stays unchanged.', {factor:formatNumber(factor,5)}) :
      status === 'scale' && !factor ?
      t('Check the units and measure A–B again. A correction needs all three distances to agree and cannot exceed 5%.') : entered ?
        t(messages[status], { limit: dim(limit,units) }) : t('Check these distances in the original room. This does not change the plan.')}</p>
    {factor && adjust && !rejected && <button className="source-adjust" type="button" onClick={adjust}>
      {t('Adjust scale using A–B')}
    </button>}
    {(entered || invalid) && <button className="sp-link" type="button" onClick={() => {
      setRaw([]); onChange({ points, measured: [null,null,null] }, false)
    }}>{t('Clear measurements')}</button>}
  </>
}
