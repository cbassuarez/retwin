import { formatNumber, t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import * as m from 'framer-motion/m'
import { examplePath } from '../lib/exampleRoom'
import { useReducedMotion } from './motion'
import type { roomText } from './roomText'

const points = examplePath.map(([x, z]) => [100 * (x + 2), 100 * z])
const plan = 'M' + points.join('L')
const names = ['Front left', 'Back left', 'Back right', 'Outer turn', 'Inner turn', 'Front right']
const views = {
  drawn: { name: 'As drawn', caption: 'The blue tape meets all six floor marks. Now shift the room.' },
  shifted: { name: 'Shifted', caption: 'Every length still matches. Each corner is 100\u00a0mm too far right.' },
  stretched: { name: 'Stretched', caption: 'Add 2% to the depth. Both front corners miss by 48\u00a0mm.' },
}
type View = keyof typeof views
const modes = Object.keys(views) as View[]

// Keep the diagrams and radio buttons in the public HTML. Fetch the type
// engine only for visitors to this page, after the browser has the fonts.
function useRoomText() {
  const figure = useRef<HTMLElement>(null)
  const [typeset, setTypeset] = useState<ReturnType<typeof roomText>>()
  const [width, resize] = useState(0)
  useEffect(() => {
    let active = true
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width))
    observer.observe(figure.current!)
    Promise.all([import('./roomText'), document.fonts.ready]).then(([module]) => {
      if (active) setTypeset(() => module.roomText())
    }).catch(() => { /* The plain caption remains available. */ })
    return () => { active = false; observer.disconnect() }
  }, [])
  return { figure, typeset, width }
}

function Loupe({ point, mode, cx, cy, miss }: { point: number; mode: View; cx: number; cy: number; miss: number }) {
  const still = useReducedMotion()
  const [x, y] = points[point]
  const shift = mode === 'shifted' ? 10 : 0
  const stretch = mode === 'stretched' ? 1.02 : 1
  return (
    <m.g initial={false} animate={{ x: cx, y: cy }}
      transition={still ? { duration: 0 } : { type: 'spring', stiffness: 450, damping: 38 }}>
      <circle r="63" fill="#0c2a4a" opacity=".13" cy="4" />
      <circle r="62" fill="var(--retwin-paper)" stroke="currentColor" strokeWidth="2" />
      <g clipPath="url(#corner-zoom)">
        <g transform={'translate(-13 -12) scale(4) translate(' + -x + ' ' + -y + ')'}>
          <path d={plan} stroke="#678199" strokeDasharray="2 2" strokeWidth=".6" />
          <path d={plan} transform={'translate(' + shift + ' 0) scale(1 ' + stretch + ')'} stroke="var(--retwin-blueprint)" strokeWidth="3.5" />
        </g>
        <use href="#floor-mark" x="-13" y="-12" />
        <rect x="-65" width="130" y="16" height="56" fill="var(--ink)" />
        <text y="40" fill="white" textAnchor="middle" className="num" fontSize="20" fontWeight="500">{miss} mm</text>
      </g>
    </m.g>
  )
}

export function RoomComparison() {
  const { figure, typeset, width } = useRoomText()
  const [mode, setMode] = useState<View>('drawn')
  const [selected, select] = useState<number>()
  // Lead with a useful example. Once someone picks a corner, hold it
  // across comparisons so the same point can be checked three ways.
  const point = selected ?? (mode === 'shifted' ? 1 : mode === 'stretched' ? 5 : 0)
  const [x, y] = points[point]
  const cx = x === 0 ? 67 : x === 400 && y === 0 ? 332 : x === 400 ? 307 : 245
  const cy = y === 0 ? 66 : y === 145 ? 83 : 173
  const copy = t(views[mode].caption)
  const layout = width && typeset ? typeset(copy, width, cx, cy) : undefined
  const miss = mode === 'shifted' ? 100 : mode === 'stretched' ? Math.round(y * .2) : 0

  return (
    <fieldset className="layout-comparison">
      <legend>{t('Compare the example room')}</legend>
      {modes.map(key => <input key={key} className="sr-only" type="radio" id={key} name="layout" defaultChecked={key === 'drawn'}
        onChange={() => setMode(key)} />)}
      {modes.map(key => <label htmlFor={key} key={key}>{t(views[key].name)}</label>)}
      <figure ref={figure} data-inside={layout?.inside || undefined}>
        <div className="compare-view">
          <svg viewBox="-68 -60 510 337" aria-hidden="true" fill="none">
            <defs>
              <pattern id="check-grid" width="25" height="25" patternUnits="userSpaceOnUse">
                <path d="M0 25V0H25" stroke="currentColor" strokeOpacity=".16" strokeWidth="1" />
              </pattern>
              <g id="floor-mark" stroke="currentColor" strokeWidth="2">
                <circle r="6" fill="var(--retwin-paper)" /><path d="M-12 0H12M0 -12V12" />
              </g>
              <clipPath id="corner-zoom"><circle r="58" /></clipPath>
            </defs>
            <rect x="-25" y="-25" width="450" height="290" fill="url(#check-grid)" />
            <g stroke="currentColor" strokeWidth="1.25">
              <path d="M0 -14V-44M400 -14V-44M0 -33H160M240 -33H400M-5 -26L5 -40M395 -26L405 -40" />
              <path d="M-12 0H-48M-12 240H-48M-36 0V68M-36 172V240M-42 6L-30 -6M-42 246L-30 234" />
            </g>
            <g className="num" fill="currentColor" textAnchor="middle" fontSize="19">
              <text x="200" y="-26">4 m</text>
              <text transform="translate(-30 120) rotate(-90)">{formatNumber(2.4)} m</text>
            </g>
            <path d={plan} stroke="currentColor" strokeDasharray="6 5" strokeWidth="1.5" />
            <path d={plan} className="test-line" stroke="var(--retwin-blueprint)" strokeWidth="6" />
            {points.map(([px, py], i) => <use href="#floor-mark" key={i} x={px} y={py} />)}
            {layout && <>
              <path d={'M' + x + ' ' + y + 'L' + cx + ' ' + cy} stroke="currentColor" />
              <circle cx={x} cy={y} r="15" stroke="currentColor" strokeWidth="2" />
              <Loupe point={point} mode={mode} cx={cx} cy={cy} miss={miss} />
            </>}
          </svg>
          {layout && points.map(([px, py], index) => (
            <button key={index} type="button" aria-label={t('{location} corner', {location:t(names[index])})} aria-pressed={point === index}
              className="inspect-corner" style={{ left: (px + 68) / 5.1 + '%', top: (py + 60) / 3.37 + '%' }}
              onClick={() => select(index)} />
          ))}
        </div>
        {layout && <p className="inspect-hint">
          <span>{t('Choose a corner to inspect')}</span>
          <span role="status">{t(names[point])} · {miss} mm</span>
        </p>}
        <figcaption aria-live="polite" aria-atomic="true" style={layout ? { fontSize: layout.font, lineHeight: layout.leading + 'px', top: layout.top } : undefined}>
          {layout ? layout.lines.map((line, i) => <span className="room-line" key={mode + point + '-' + i} style={{ paddingLeft: line.left }}>{line.text} </span>)
            : modes.map(key => <span key={key} className={'case-' + key}>{t(views[key].caption)}</span>)}
        </figcaption>
      </figure>
    </fieldset>
  )
}
