import { formatNumber } from '../../i18n'
import { compareDimensions, type Triangle } from '../../lib/sourceDimensions'
import { limit } from '../../lib/sourceReview'

const lime = '#bef21a'
const measured: [number, number, number] = [4, 3, 5]
const mm = (meters: number) => formatNumber(meters * 1000, 0)

export function ScanDiagram({mode}: {mode: number}) {
  const [width, depth] = measured
  const offset = mode === 2 ? -0.1 : 0
  const points: Triangle = [
    [offset, 0],
    [offset + width * (mode === 0 ? 1.02 : 1), 0],
    [offset, depth * (mode === 2 ? 1 : 1.02)],
  ]
  const { lengths } = compareDimensions({ points, measured }, limit)
  // Use the same drawing scale for both outlines, including the offset.
  const px = 50
  const w = width * px, h = depth * px
  const sw = lengths[0] * px, sh = lengths[1] * px

  return <svg viewBox="0 0 460 236" aria-hidden="true">
    <g fill="white" fontFamily="ui-monospace, monospace" fontSize="19">
      <g transform="translate(28 42)">
        <g stroke="white" fill="none">
          <rect x="-5" y="-5" width={w + 10} height={h + 10} strokeWidth="10" opacity=".16"/>
          <path d={`M-10 -10H${w + 10}V${h + 10}H-10Z`} opacity=".55"/>
          <g opacity=".16">
            {[1, 2, 3].map(i => <path key={i} d={`M${i * px} 0V${h}`}/>)}
            {[1, 2].map(i => <path key={i} d={`M0 ${i * px}H${w}`}/>)}
          </g>
          <path d="M0 15H15V0"/>
          <path d={`M0 0H${w}V${h}H0ZM0 ${h}L${w} 0`} strokeWidth="1.6"/>
          {[[0, 0], [w, 0], [0, h]].map(([x, y]) =>
            <circle key={x + y} cx={x} cy={y} r="6" strokeWidth="1.5"/>)}
        </g>
        <g transform={`translate(${offset * px} 0)`} fill={lime}>
          <path d={`M0 0H${sw}L0 ${sh}Z`} fillOpacity=".1"/>
          <path d={`M0 0H${sw}V${sh}H0ZM0 ${sh}L${sw} 0`}
            fill="none" stroke={lime} strokeWidth="2.2" strokeDasharray="8 5"/>
          <circle r="3.5"/><circle cx={sw} r="3.5"/><circle cy={sh} r="3.5"/>
        </g>
        <g textAnchor="middle">
          <text y="-18">A</text><text x={w} y="-18">B</text><text y={h + 32}>C</text>
          {offset !== 0 && <text x={w / 2} y={h + 32} fill={lime}>← {mm(-offset)} mm</text>}
        </g>
      </g>
      <g transform="translate(258 0)">
        <text y="52">mm</text>
        <path d="M61 46h48" stroke="white" strokeWidth="1.6"/>
        <circle cx="85" cy="46" r="5" fill="#0059bd" stroke="white" strokeWidth="1.5"/>
        <path d="M136 46h48" stroke={lime} strokeWidth="2.2" strokeDasharray="8 5"/>
        <circle cx="160" cy="46" r="3.5" fill={lime}/>
        <path d="M0 66h186M0 110h186M0 154h186M0 198h186" stroke="white" opacity=".4"/>
        {['A–B', 'A–C', 'B–C'].map((span, i) =>
          <g key={span} transform={`translate(0 ${95 + 44 * i})`}>
            <text>{span}</text>
            <text x="108" textAnchor="end">{mm(measured[i])}</text>
            <text x="183" textAnchor="end" fill={lime}>{mm(lengths[i])}</text>
          </g>)}
      </g>
    </g>
  </svg>
}
