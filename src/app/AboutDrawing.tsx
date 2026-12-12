import { formatNumber, t } from '../i18n'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { animate, useMotionValueEvent, useSpring } from 'framer-motion'
import { examplePath, exampleHeight, perimeter, tracedPath, turns } from '../lib/exampleRoom'
import { useReducedMotion } from './motion'

type Point = readonly [number, number]

// Rotate around the middle of the floor before projecting so the grid,
// measurements, tape and walls all stay registered.
function camera(yaw: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const dx = 92*c + 68*s, dy = 27*c - 43*s
  const zx = 92*s - 68*c, zy = 27*s + 43*c
  const project = ([x, z]: Point, up = 0) =>
    [315.4 + x*dx + (z-1.2)*zx, 364.6 + x*dy + (z-1.2)*zy - up]
  const origin = project(examplePath[1])
  return {
    project,
    matrix: [dx/2, dy/2, zx/2, zy/2, ...origin].join(' '),
    floorMatrix: [dx, dy, zx, zy, ...project([0, 0])].join(' '),
  }
}

function nearestRun(floor: number[][], x: number, y: number) {
  let best = Infinity, distance = 0
  for (let i = 1; i < floor.length; i++) {
    const [a, b] = floor[i-1]
    const dx = floor[i][0] - a, dy = floor[i][1] - b
    const length = Math.hypot(dx, dy)
    const along = ((x-a)*dx + (y-b)*dy) / length
    // Small detents let a finger land exactly at a turn.
    const u = along < 8 ? 0 : along > length-8 ? 1 : along/length
    const miss = Math.hypot(x-a-dx*u, y-b-dy*u)
    if (miss < best) {
      best = miss
      distance = turns[i-1] + (turns[i]-turns[i-1])*u
    }
  }
  return Math.round(distance)
}

function Dimension({ start, end, label }: { start: number[]; end: number[]; label: string }) {
  const dx = end[0] - start[0], dy = end[1] - start[1]
  const length = Math.hypot(dx, dy)
  return <g transform={'translate(' + start + ') rotate(' + Math.atan2(dy, dx)*180/Math.PI + ')'}>
    <path d={'M0 -10V10M0 0H' + length + 'm0 -10v20M-6 6l12 -12M' + length + ' 0m-6 6l12 -12'}
      stroke="currentColor" strokeWidth="1.25" />
    <text x={length/2} y="-9" fill="currentColor" className="num" fontSize="22" fontWeight="500" textAnchor="middle">{label}</text>
  </g>
}

const lift = 42
const height = exampleHeight * 57.5

function Wall({ index, project, prefix }: { prefix: string; index: number; project: ReturnType<typeof camera>['project'] }) {
  const from = examplePath[index], to = examplePath[index + 1]
  const [x, y] = project(from, lift)
  const [ex, ey] = project(to, lift)
  const w = Math.abs(ex - x)
  const side = from[0] === to[0]
  const transform = 'matrix(' + [(ex - x) / w, (ey - y) / w, 0, 1, x, y].join(' ') + ')'
  return (
    <g transform={transform}>
      <rect y={-height} width={w} height={height} fill={side ? '#0869ca' : '#0054b5'} fillOpacity=".91" />
      <rect y={-height} width={w} height={height} fill={'url(#' + prefix + 'wall-mesh)'} />
      <rect y={-height} width={w} height={height} stroke="currentColor" strokeWidth="1.6" />
      <path d={'M0 -6H' + w} stroke="currentColor" strokeWidth=".9" />
      <path d={'M0 0V-' + height + 'H' + w} stroke="currentColor" strokeWidth="2.3" />
    </g>
  )
}

const radius = 42, tapeWidth = 22 // cm in the enlarged schematic
const rise = 1.03 // projected vertical units per centimeter
const directions = examplePath.slice(1).map(([x, z], i) =>
  Math.atan2(z - examplePath[i][1], x - examplePath[i][0]))

// Pivot on the contact point at a corner. Derive the pose from the ruler,
// so reversing a drag unwinds the exact same turns and rotations.
function heading(distance: number) {
  let angle = directions[0]
  for (let i = 1; i < directions.length; i++) {
    const t = Math.max(0, Math.min(1, .5 + (distance - turns[i]) / 36))
    const bend = directions[i] - directions[i-1]
    angle += Math.atan2(Math.sin(bend), Math.cos(bend)) * t * t * (3 - 2 * t)
  }
  return angle
}

function TapeRoll({ distance, project, prefix }: { prefix: string; distance: number; project: ReturnType<typeof camera>['project'] }) {
  const angle = heading(distance), c = Math.cos(angle), s = Math.sin(angle)
  const [x, y] = project([0, 0])
  const [tx, ty] = project([c, s]), [nx, ny] = project([-s, c])
  // The wheel is vertical in the direction of travel. Its axle runs
  // across the strip. Always paint the far rim before the near one.
  const side = tx < x ? -1 : 1
  const ux = side * (tx - x) / 100, uy = side * (ty - y) / 100
  const ax = side * (nx - x) / 100, ay = side * (ny - y) / 100
  const axis = Math.hypot(ax, ay), half = axis * tapeWidth / 2
  // Start the circular profile at its two tangencies with the axle.
  // In this basis the curved tread joins both rims without any gaps.
  const start = Math.atan2(-rise * ax, ux * ay - uy * ax)
  const a = ux * Math.cos(start), b = uy * Math.cos(start) + rise * Math.sin(start)
  const depth = Math.hypot(-ux * Math.sin(start), rise * Math.cos(start) - uy * Math.sin(start))
  const frame = [a, b, ax / axis, ay / axis, 0, -radius * rise]
  const spin = (side * distance / radius - start) * 180 / Math.PI
  const r = radius, h = r * depth

  return (
    <g>
      <defs>
        <linearGradient id={prefix + 'tape-edge'}>
          <stop stopColor="#719b00" /><stop offset=".32" stopColor="#b7e510" />
          <stop offset=".63" stopColor="#e2ff66" /><stop offset="1" stopColor="#8cbb00" />
        </linearGradient>
        <linearGradient id={prefix + 'tape-core'}>
          <stop stopColor="#f3d4a0" /><stop offset=".48" stopColor="#946839" /><stop offset="1" stopColor="#c19762" />
        </linearGradient>
        <clipPath id={prefix + 'tape-bore'}><circle r="24" /></clipPath>
      </defs>
      <g transform={'matrix(' + [ux, uy, ax, ay, 0, 0] + ')'}>
        <ellipse rx="29" ry="19" fill="#003179" opacity=".35" />
        <ellipse rx="13" ry="12" fill="#002361" opacity=".55" />
      </g>
      <g transform={'matrix(' + frame + ')'}>
        <path d={`M${-r} ${-half}a${r} ${h} 0 0 1 ${2*r} 0v${2*half}a${r} ${h} 0 0 0 ${-2*r} 0Z`}
          fill={'url(#' + prefix + 'tape-edge)'} stroke="#99c705" strokeWidth=".7" />
        {depth > .002 && <g transform={`translate(0 ${half}) scale(1 ${depth})`}>
          <g clipPath={'url(#' + prefix + 'tape-bore)'}>
            <circle cy={-Math.min(48, 2*half/depth)} r="53" stroke={'url(#' + prefix + 'tape-core)'} strokeWidth="58" />
          </g>
          <circle r="34" stroke="var(--retwin-citron)" strokeWidth="16" />
          <circle r="25" stroke="#f8dda9" strokeWidth="2" />
          <circle r="42" stroke="#edff97" strokeWidth="1.2" />
          {[28, 31, 34, 37, 40].map(r => <circle key={r} r={r} stroke="#7da500" strokeWidth=".6" opacity=".62" />)}
          <g transform={`rotate(${spin})`}>
            <path d="M28 -1H41M-41 -1H-37" stroke="#688d00" strokeWidth="2.4" />
            <path d="M28 1H41" stroke="#f8ffb4" strokeWidth="1.4" />
          </g>
        </g>}
      </g>
    </g>
  )
}

function projection(distance: number, yaw: number) {
  const { project, matrix, floorMatrix } = camera(yaw)
  const points = examplePath.map(p => project(p))
  const floor = 'M' + points.join('L')
  const laid = tracedPath(distance)
  const tape = 'M' + laid.join('L')
  const roll = project(laid[laid.length-1])
  return { project, matrix, floorMatrix, points, floor, tape, distance, roll }
}

// The room key is a fixed print of the same geometry. Its SVG paints
// need their own IDs so rotating the live demo never moves this grid.
function RoomProjection({ view, prefix = '' }: { view: ReturnType<typeof projection>; prefix?: string }) {
  const { project, matrix, floorMatrix, floor, tape, distance, roll } = view
  return (
    <>
      <defs>
        <pattern id={prefix + 'wall-mesh'} width="23" height="23" patternUnits="userSpaceOnUse">
          <path d="M0 23V0H23" stroke="currentColor" strokeWidth="1.35" opacity=".72" />
          <path d="M0 0L23 23" stroke="currentColor" opacity=".48" strokeWidth=".7" />
        </pattern>
        <pattern id={prefix + 'room-grid'} width="1" height="1" patternUnits="userSpaceOnUse" patternTransform={'matrix(' + matrix + ')'}>
          <path d="M0 1V0H1" stroke="currentColor" strokeWidth=".05" opacity=".5" />
        </pattern>
      </defs>
      <path d={floor + 'Z'} fill="#0051b4" fillOpacity=".65" />
      <path d={floor + 'Z'} fill={'url(#' + prefix + 'room-grid)'} />
      <path d={floor} stroke="currentColor" strokeDasharray="6 5" strokeWidth="1.6" />
      <g className={prefix ? undefined : 'laid-tape'} transform={'matrix(' + floorMatrix + ')'} strokeWidth={tapeWidth / 100}>
        <path d={tape} stroke="#003d8d" transform="translate(.025 .035)" />
        <path d={tape} stroke="var(--retwin-citron)" />
        <path d={tape} stroke="#e7ff95" strokeWidth=".014" />
      </g>
      <g stroke="currentColor" strokeWidth="1.2" strokeDasharray="4 4">
        {examplePath.map((pt, i) => <path key={i} d={'M' + project(pt, lift) + 'v' + lift} />)}
      </g>
      {[1, 0, 2, 3, 4].map(index => <Wall key={index} index={index} project={project} prefix={prefix} />)}
      <Dimension start={project(examplePath[1], lift+height+30)} end={project(examplePath[2], lift+height+30)} label="4 m" />
      <Dimension start={project(examplePath[0], lift+height+30)} end={project(examplePath[1], lift+height+30)} label={formatNumber(2.4) + ' m'} />
      <g className={prefix ? undefined : 'moving-roll'} transform={'translate(' + roll + ')'}><TapeRoll distance={distance} project={project} prefix={prefix} /></g>
    </>
  )
}

export function RoomKeyDrawing() {
  return (
    <svg className="faq-room" viewBox="0 -15 620 525" fill="none" aria-hidden="true">
      <RoomProjection view={projection(perimeter, 0)} prefix="faq-" />
    </svg>
  )
}

// The projected floor itself is the control. A tap moves the roll to
// that part of the room. Dragging follows the closest wall in either direction.
export function AboutDrawing() {
  const still = useReducedMotion()
  const [enabled, enable] = useState(false)
  const [distance, setDistance] = useState(perimeter)
  const [yaw, turn] = useState(0)
  const swivel = useSpring(0, { stiffness: 125, damping: 21, mass: .75 })
  useMotionValueEvent(swivel, 'change', turn)
  const playback = useRef<ReturnType<typeof animate>>()
  const pressed = useRef<{ id: number; x: number; y: number; moved: boolean }>()
  const view = projection(distance, still ? 0 : yaw)
  const { points, roll } = view

  function move(from: number, to: number, seconds: number) {
    playback.current?.stop()
    if (!seconds) return setDistance(to)
    playback.current = animate(from, to, { duration: seconds, ease: 'easeInOut', onUpdate: n => setDistance(Math.round(n)) })
  }
  useEffect(() => {
    enable(true)
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !document.hidden && ['', '#about'].includes(location.hash)) {
      move(0, perimeter, 3.35)
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const stop = () => { if (reduced.matches) playback.current?.stop() }
    reduced.addEventListener('change', stop)
    return () => { playback.current?.stop(); reduced.removeEventListener('change', stop) }
  }, [])

  function local(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM()!
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
  }
  function drag(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary) return
    const hand = pressed.current
    const p = local(event)
    if (!hand) {
      if (!still && event.pointerType === 'mouse') swivel.set((p.x/310 - 1)*.16)
      return
    }
    if (hand.id !== event.pointerId) return
    if (Math.hypot(hand.x-p.x, hand.y-p.y) < 5 && !hand.moved) return
    hand.moved = true
    setDistance(nearestRun(points, p.x, p.y))
  }

  return (
    <div className="tape-demo">
      <input className="sr-only" type="range" hidden={!enabled} min="0" max={perimeter} value={distance}
        aria-label={t('Tape laid in the example room')}
        aria-valuetext={t('{length} meters', { length: formatNumber(distance / 100, 2) })}
        onFocus={() => playback.current?.stop()}
        onChange={event => move(distance, event.currentTarget.valueAsNumber, 0)} />
      <svg className="about-drawing" viewBox="0 -15 620 525" fill="none" role="img"
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return
          const p = local(event)
          playback.current?.stop()
          swivel.jump(yaw)
          pressed.current = { id: event.pointerId, x: p.x, y: p.y, moved: false }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={drag}
        onPointerUp={event => {
          const hand = pressed.current
          if (hand?.id !== event.pointerId) return
          pressed.current = undefined
          if (hand.moved) return
          const onRoll = Math.hypot((hand.x-roll[0])/54, (hand.y-roll[1]+radius*rise)/52) < 1
          if (onRoll && !still) move(distance === perimeter ? 0 : distance, perimeter, distance === perimeter ? 3.35 : 1.8)
          else move(distance, nearestRun(points, hand.x, hand.y), still ? 0 : .42)
        }}
        onPointerLeave={() => swivel.set(0)}
        onLostPointerCapture={() => { pressed.current = undefined }}
        aria-label={t('The example room, 4 meters wide and 2.4 meters deep. Its five walls line up with the tape on the floor, leaving the front open.')}>
        <RoomProjection view={view} />
      </svg>
    </div>
  )
}
