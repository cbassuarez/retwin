import { useEffect, useRef, useState } from 'react'
import { useInView } from 'framer-motion'
import { t } from '../i18n'
import { examplePath } from '../lib/exampleRoom'

// Perspective camera above the floor. The room center stays on the same
// grid node for each quarter-turn, as in the camera's grid snap mode.
function project(x: number, z: number, height = 0) {
  const scale = 650 / (7.6 - .8 * z - .6 * height)
  return [320 + scale * x, 182 + scale * (.6 * z - .8 * height)]
}

const grid = Array.from({ length: 49 }, (_, i) => {
  const x = (i - 24) / 4, z = 3 - i / 4
  return 'M' + project(x, -8) + 'L' + project(x, 3) + 'M' + project(-7, z) + 'L' + project(7, z)
}).join('')

const headings = [-180, -90, 0, 90]

function Model({ angle }: { angle: number }) {
  const radians = angle * Math.PI / 180
  const c = Math.round(Math.cos(radians)), s = Math.round(Math.sin(radians))
  const floor = examplePath.map(([x, z]) => [x * c - (z - 1.2) * s, x * s + (z - 1.2) * c])
  const edge = floor.map(([x, z]) => project(x, z))
  const wall = floor.map(([x, z]) => project(x, z, .65))
  const line = 'M' + edge.join('L')
  return <>
    <path d={line + 'Z'} fill="#6cbcff" fillOpacity=".15" />
    {wall.slice(1).map((p, i) =>
      <path key={i} d={'M' + [wall[i], p, edge[i + 1], edge[i]].join('L') + 'Z'}
        fill="#72c5ff" fillOpacity=".24" stroke="currentColor" strokeWidth="1.4" />
    )}
    <path d={line} stroke="#003369" strokeWidth="10" opacity=".7" />
    <path d={line} stroke="currentColor" strokeWidth="6" opacity=".65" />
    <path className="sketch-line" pathLength="1" d={line} stroke="var(--retwin-citron)" strokeWidth="7" />
    {edge.map(([x, y], i) =>
      <circle key={i} cx={x} cy={y} r="5.5" fill="#0059bd" stroke="var(--retwin-citron)" strokeWidth="3" />
    )}
  </>
}

export function StepSketch() {
  const ref = useRef<SVGSVGElement>(null)
  const visible = useInView(ref, { once: true, amount: .45 })
  const [ready, setReady] = useState(false)
  // Keyboard users can reach the control before the drawing scrolls into view.
  useEffect(() => setReady(true), [])
  const [angle, turn] = useState(0)
  return (
    <div className="placement-demo">
      <svg ref={ref} viewBox="0 0 640 370" aria-hidden="true" data-draw={visible || undefined} fill="none">
        <defs>
          <clipPath id="camera-screen"><rect x="27" y="21" width="586" height="318" rx="34" /></clipPath>
          <linearGradient id="camera-floor" x1="0" y1="0" x2=".75" y2="1">
            <stop stopColor="#1587df" /><stop offset="1" stopColor="#003985" />
          </linearGradient>
          <linearGradient id="phone-case">
            <stop stopColor="#82b6eb" /><stop offset=".06" stopColor="#e2f2ff" />
            <stop offset=".55" stopColor="#658db7" /><stop offset=".95" stopColor="#ebf4ff" />
            <stop offset="1" stopColor="#76a2cf" />
          </linearGradient>
        </defs>
        <rect x="15" y="14" width="610" height="345" rx="46" fill="#003473" />
        <path stroke="#9dc7ea" strokeWidth="5" d="M146 9H204M215 9H273M430 352H516" />
        <rect x="15" y="9" width="610" height="342" rx="46" fill="#072649" stroke="url(#phone-case)" strokeWidth="3" />
        <g clipPath="url(#camera-screen)">
          <rect width="640" height="370" fill="url(#camera-floor)" />
          <path d={grid} className="scan-grid" stroke="#b6dfff" strokeWidth="1" strokeOpacity=".4" />
          <Model angle={angle} />
          <path d="M79 69V53H95M545 53H561V69M561 292V308H545M95 308H79V292M310 182H330M320 172V192"
            stroke="currentColor" strokeWidth="2.5" />
        </g>
        <rect x="37" y="143" width="15" height="74" rx="8" fill="#072649" />
        <circle cx="44.5" cy="154" r="3" fill="#254c70" />
        <path d="M259 328H381" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity=".85" />
      </svg>
      <div className="turn-controls" hidden={!ready}>
        <label htmlFor="room-angle">{t('Turn the model')}</label>
        <div className="tape-track">
          <span aria-hidden="true" style={{ position: 'absolute', inset: '50% 7px auto', height: 2, background: '#fff9', pointerEvents: 'none' }}>
            {headings.map((value, i) => <i key={value} style={{ left: i * 100 / (headings.length - 1) + '%' }} />)}
          </span>
          <input id="room-angle" type="range" min={headings[0]} max={headings[headings.length - 1]} step={90} value={angle} aria-valuetext={angle + '°'}
            onChange={event => turn(event.currentTarget.valueAsNumber)} />
        </div>
        <output aria-hidden="true" className="num" style={{ minWidth: '5ch' }}>{angle}°</output>
      </div>
    </div>
  )
}
