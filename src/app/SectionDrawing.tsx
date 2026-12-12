import { displayMeasure, locale, subscribeLanguage, t } from '../i18n'
import { memo, useState, useSyncExternalStore } from 'react'
import { animate, useMotionValue, useTransform, type MotionValue } from 'framer-motion'
import * as m from 'framer-motion/m'
import { tagBits } from '../lib/tags'
import { measure, regionalUnits } from '../lib/units'
import { timings, useBrowserLayoutEffect, useReducedMotion } from './motion'
import { at, curve, projectionAt, range, walls } from './projection'

const ring = (r: number, z = 0) => curve(96, (t) => at(r * Math.cos(2 * Math.PI * t), z, 1.55 + r * Math.sin(2 * Math.PI * t))) + 'Z'
const blueprint = 'var(--retwin-blueprint, #0059BD)'
const paper = 'var(--retwin-paper, #F8F7F1)'
const citron = 'var(--retwin-citron, #BEF21A)'
type Frame = MotionValue<ReturnType<typeof projectionAt>>

function Sweep({ frame }: { frame: Frame }) {
  const plane = useTransform(frame, (f) => f.plane)
  const opacity = useTransform(frame, (f) => f.scan)
  return <m.path d={plane} opacity={opacity} fill={citron} fillOpacity=".085" stroke={citron} strokeOpacity=".6" strokeDasharray="4 3" />
}

function Surface({ side, frame, home }: { side: 'left' | 'right'; frame: Frame; home: boolean }) {
  const wall = walls[side]
  const edge = useTransform(frame, (f) => f[side])
  const strength = useTransform(frame, (f) => f.strength)
  const contact = useTransform(frame, (f) => f.contact)
  const width = useTransform(contact, [0, 1], [2.5, home ? 16 : 7])
  const guides = useTransform(frame, (f) => f.guides)
  const scan = useTransform(frame, (f) => f.scan)
  const ink = home ? citron : '#165dc7'
  return (
    <g data-ink="mesh" stroke={home ? paper : '#334b62'}>
      <m.g data-ink="guides" opacity={guides}>
        <path data-ink="plumb" strokeWidth={home ? 1.3 : 1} strokeDasharray={home ? '3 4' : '3 3'} d={wall.guides} />
        {!home && <path className="room-detail" d={wall.offset} stroke={ink} strokeDasharray="4 3" />}
      </m.g>
      <m.path data-ink="tape" d={wall.floor} stroke={ink} strokeWidth={width} opacity={contact} />
      <m.g data-ink="strength" opacity={strength}>
        <path data-ink="wall" d={wall.mesh.outline} fill={home ? blueprint : '#f4f6f8'} fillOpacity={home ? 1 : .72} strokeWidth={home ? 2 : 1} />
        <path data-ink="rows" strokeWidth={home ? 1.1 : .65} strokeOpacity={home ? 1 : .74} d={wall.mesh.rows} />
        <path data-ink="ribs" strokeWidth={home ? 1.1 : .55} strokeOpacity={home ? 1 : .56} d={wall.mesh.ribs} />
        {home && <>
          <clipPath id={'mesh-' + side}><path d={wall.mesh.outline} /></clipPath>
          <g clipPath={'url(#mesh-' + side + ')'} stroke="none">
            <g className={'raking-light ' + side}>
              <rect x="-70" y="-155" width="140" height="765" transform="skewX(-13)" fill="url(#raking-light)" />
            </g>
          </g>
        </>}
      </m.g>
      {home && <m.path stroke={ink} strokeWidth="2.5" strokeLinecap="round" d={edge} opacity={scan} />}
    </g>
  )
}

function Tag({ x, y, id }: { x: number; y: number; id: number }) {
  return <g transform={`translate(${at(x, 0, y)}) matrix(2.4 .77 0 2.6 0 0)`}>
    <rect width="8" height="8" fill="#17202a" stroke="white" />
    {tagBits(id).map((row, i) => row.map((bit, j) => bit ? <rect key={i * 6 + j} x={1 + j} y={1 + i} width="1" height="1" fill="white" /> : null))}
  </g>
}

// The grid extends beyond the crop, including behind the home navigation and copy.
function Floor({ axes = true }: { axes?: boolean }) {
  return (
    <>
      <defs>
        <pattern id="survey-grid" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="matrix(.94 .3 -.66 .43 410 293)" stroke={paper}>
          <path d="M0 30H120M0 60H120M0 90H120M30 0V120M60 0V120M90 0V120" strokeWidth="1" opacity=".15" />
          <path d="M0 0H120V120H0Z" strokeWidth="1.6" opacity=".26" />
          <path d="M55 60h10m-5 -5v10" strokeWidth="1.6" opacity=".36" />
        </pattern>
      </defs>
      <rect x="-4000" y="-3000" width="8000" height="6000" fill="url(#survey-grid)" />
      {axes && <path d={`M${at(-22, 0, 0)}L${at(18, 0, 0)}M${at(0, -12, 0)}L${at(0, 18, 0)}`} stroke={paper} strokeOpacity=".4" strokeWidth=".8" strokeDasharray="14 5 2 5" />}
    </>
  )
}

export function AboutGrid() {
  return (
    <svg aria-hidden="true" className="about-grid" fill="none">
      <Floor axes={false} />
    </svg>
  )
}

function Board({ home }: { home: boolean }) {
  const panel = `M${at(-2, 0, 0)}L${at(-2, 0, 2.83)}L${at(2, 0, 2.83)}L${at(2, 0, 0)}Z`
  const span = home ? 2 : 1.4
  const axes = `M${at(-span, 0, 1.55)}L${at(span, 0, 1.55)} M${at(0, 0, 2.83)}L${at(0, 0, 0)}L${at(0, 3.9, 0)}`
  return (
    <>
      <path data-ink="panel" d={panel} fill={home ? blueprint : '#e8edf2'} stroke={home ? paper : '#657383'} strokeWidth={home ? 1.4 : 1} />
      <path data-ink="rim" d={ring(1.11)} stroke={home ? 'none' : '#263241'} strokeWidth="2" fill={home ? paper : '#c6d0db'} />
      <path data-ink="key" d={ring(home ? 1.047 : 1.067)} stroke={home ? 'none' : '#263241'} fill={home ? blueprint : '#f8fafc'} />
      {!home && <path className="room-detail" d={ring(1.067, -0.09)} stroke="#657383" />}
      <path data-ink="axes" d={axes} stroke={home ? paper : '#566675'} strokeWidth={home ? 1.2 : 1} strokeDasharray={home ? '7 4 2 4' : '10 4 2 4'} />
      <circle data-ink="center" cx="410" cy="138" r="4" fill={home ? paper : 'none'} stroke={home ? 'none' : '#17202a'} />
      {!home && <g className="room-detail">
        <Tag id={0} x={-0.105} y={2.94} />
        <Tag id={1} x={1.18} y={1.65} />
      </g>}
    </>
  )
}

// Going back to Home in the same tab should leave the tape on the floor.
let opened = false

const Room = memo(function Room({ home = false }: { home?: boolean }) {
  const still = useReducedMotion()
  const [projecting, setProjecting] = useState(() => home && !opened)
  const clock = useMotionValue(1)
  const frame = useTransform(clock, projectionAt)
  useBrowserLayoutEffect(() => {
    opened = true
    if (!home) return
    if (!projecting || still) {
      clock.set(1)
      // During hydration the server snapshot is still, even for motion users.
      if (projecting && window.matchMedia('(prefers-reduced-motion: reduce)').matches) setProjecting(false)
      return
    }
    clock.set(0)
    const playback = animate(clock, 1, {
      duration: timings.projection, ease: 'linear', onComplete: () => setProjecting(false),
    })
    return () => playback.stop()
  }, [clock, home, projecting, still])
  const grid = range(19).map((i) => i * 0.305 - 2.745)
  return (
    <>
      {home ? <>
        <defs>
          <linearGradient id="raking-light">
            {[[0, 0], [.24, .06], [.43, .18], [.51, .32], [.65, .13], [1, 0]].map(([offset, opacity]) =>
              <stop key={offset} offset={offset} stopColor={paper} stopOpacity={opacity} />)}
          </linearGradient>
        </defs>
      </> : <g className="room-grid" stroke="#b5c0cb" strokeWidth=".75">
        {grid.map((x) => <path key={x} d={`M${at(x, -0.35, 0)}L${at(x, 3.8, 0)} M${at(-2.55, x + 1, 0)}L${at(2.55, x + 1, 0)}`} />)}
      </g>}
      <Board home={home} />
      {home && <Sweep frame={frame} />}
      <g className={home && !projecting && !still ? 'projection-settled' : undefined}>
        <Surface side="left" home={home} frame={frame} />
        <Surface side="right" home={home} frame={frame} />
      </g>
    </>
  )
})

export const SectionDrawing = memo(function SectionDrawing() {
  useSyncExternalStore(subscribeLanguage, locale, locale)
  const diameter = displayMeasure(measure(84 * .0254, regionalUnits()))
  return (
    <svg viewBox="0 -65 680 610" fill="none" className="section-drawing" role="img" aria-label={t('Example. A circular key measuring {diameter} on a wall. Two curved scan walls project onto blue tape lines on the floor.', {diameter})}>
      <Room />
      <g className="room-leaders" stroke="#202e3d" strokeWidth="1.2">
        <path pathLength="1" d="M322 61 286 -9H35" />
        <path pathLength="1" d="M184 187l-54 -41H35" />
        <circle cx="322" cy="61" r="3" fill="#202e3d" />
        <circle cx="184" cy="187" r="3" fill="#202e3d" />
        <path pathLength="1" d="M369 442 424 505H542" stroke="#165dc7" strokeWidth="1.5" />
        <circle cx="369" cy="442" r="3.5" fill="#165dc7" stroke="none" />
      </g>
      <g className="room-labels" fill="#1d2733" fontSize="16" fontWeight="500">
        <text x="35" y="-38">{t('Key')}<tspan x="35" y="-16" className="num">Ø {diameter}</tspan></text>
        <text x="35" y="138">{t('Scan')}</text>
        <text x="447" y="496" fill="#165dc7">{t('Tape line')}</text>
      </g>
    </svg>
  )
})

export function HomeDrawing() {
  return (
    <div className="home-art">
      <svg className="projected-grid" viewBox="63 -64 554 548" overflow="visible" fill="none" aria-hidden="true"><Floor /></svg>
      <svg className="projected-room" viewBox="63 -64 554 548" overflow="visible" fill="none" role="img" aria-label={t('Two curved scan walls project down to bright yellow-green tape lines on a floor grid.')}>
        <Room home />
      </svg>
    </div>
  )
}
