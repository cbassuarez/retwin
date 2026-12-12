import { t, locale } from '../i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { distance, footprintBounds, fractionAt, pickPoint, type Pick, type Point } from '../lib/drawing'
import { lineLength, pointAlong } from '../lib/layout'
import { laneGeometry, stockById, type TapeStock } from '../lib/tape'
import { tagCorners, type KeyScene } from '../lib/scene'
import type { LayoutLine } from '../lib/session'
import { fmtLen } from './ui'
import { Add, Close, Reset } from './icons'
import '../styles/drawing.css'

type View = { cx: number; cz: number; ppm: number }
const snapLabel: Record<Pick['snap'], string> = { corner: 'corner', line: 'line', centre: 'center', free: 'free' }
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 })
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

export function PlanView({ scene, lines, stock, tapeWidth, units, compact = false, focus = -1, excluded, onFocus, station }: {
  scene: KeyScene; lines: LayoutLine[]; stock: TapeStock; tapeWidth: number; units: 'in' | 'mm'
  station?: number; compact?: boolean; focus?: number; excluded?: number[]; onFocus?: (i: number, fraction?: number) => void
}) {
  const language = locale()
  const ref = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [manual, setManual] = useState<View | null>(null)
  const [ruler, measuring] = useState(false)
  const [pins, mark] = useState<Pick[]>([])
  const [hover, highlight] = useState(-1)
  const pointers = useRef(new Map<number, Point>())
  const tap = useRef<Point>()
  const { w, h } = size
  const fit = useMemo(() => {
    let left = -.2, right = .2, near = 0, far = .25
    for (const s of scene.shapes) {
      left = Math.min(left, s.center[0] - s.size / 2)
      right = Math.max(right, s.center[0] + s.size / 2)
    }
    for (const l of lines) for (const [x, , z] of l.pts) {
      left = Math.min(left, x); right = Math.max(right, x)
      if (l.plane === 'floor') { near = Math.min(near, z); far = Math.max(far, z) }
    }
    if (scene.floorOnly) for (const tag of scene.tags) {
      left=Math.min(left,tag.center[0]-tag.size); right=Math.max(right,tag.center[0]+tag.size)
      near=Math.min(near,tag.center[2]-tag.size); far=Math.max(far,tag.center[2]+tag.size)
    }
    const pad = Math.min(w * .115, compact ? 50 : 96)
    const top = Math.min(h * .25, compact ? 48 : 96)
    const bottom = Math.min(h * .3, compact ? 62 : 102)
    const ppm = Math.max(.001, Math.min((w - 2 * pad) / (right - left), (h - top - bottom) / (far - near), 1300))
    return { cx: (left + right) / 2, cz: (near + far) / 2 + (bottom - top) / (2 * ppm), ppm }
  }, [w, h, scene, lines, compact])
  const view = manual ?? fit
  const world = ({ x, z }: Point) => ({ x: view.cx + (x - w / 2) / view.ppm, z: view.cz + (z - h / 2) / view.ppm })
  const scale = (mult: number, anchor = { x: w / 2, z: h / 2 }, dest = anchor) => {
    const ppm = clamp(view.ppm * mult, fit.ppm / 2, Math.max(2400, fit.ppm * 6))
    const old = world(anchor)
    setManual({ ppm, cx: old.x - (dest.x - w / 2) / ppm, cz: old.z - (dest.z - h / 2) / ppm })
  }
  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, z: e.clientY - r.top }
  }
  const hit = (p: Point, radius: number) => pickPoint(lines, world(p), radius / view.ppm, ruler, excluded)
  const zoom = useRef(scale)
  zoom.current = scale
  useEffect(() => {
    const node = wrap.current!
    const ro = new ResizeObserver(([e]) => {
      setSize({ w: e.contentRect.width, h: e.contentRect.height })
      setManual(null)
    })
    ro.observe(node)
    const wheel = (e: WheelEvent) => {
      // Let a trackpad scroll past a preview on the setup page.
      if (compact && !e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoom.current(Math.exp(-clamp(e.deltaY * .004, -.35, .35)), local(e))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => { ro.disconnect(); node.removeEventListener('wheel', wheel) }
  }, [compact])

  const length = (n: number) => fmtLen(n, units, units === 'in' ? 2 : 1) + ' ' + units
  const shapes = useMemo(() => lines.map(l => {
    if (l.plane !== 'floor') return
    const width = l.lane?.stockId && l.lane.stockId !== stock.id ? stockById(l.lane.stockId).width : tapeWidth
    return laneGeometry(l.pts, l.plane, l.lane?.side ?? 'center', width, l.lane?.towards)
  }), [lines, stock, tapeWidth])
  useEffect(() => {
    const c = ref.current
    if (!c || !w || !h) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr)
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const X = (x: number) => w / 2 + (x - view.cx) * view.ppm
    const Z = (z: number) => h / 2 + (z - view.cz) * view.ppm
    function rule(x: number, y: number, u: number, v: number, ink: string, width = 1) {
      g.beginPath(); g.moveTo(x, y); g.lineTo(u, v)
      g.strokeStyle = ink; g.lineWidth = width; g.stroke()
    }
    const dot = (x: number, y: number, r: number, ink: string) => {
      g.fillStyle = ink; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fill()
    }
    const mono = (px: number) => { g.font = '500 ' + px + 'px "IBM Plex Mono", monospace' }
    const bg = '#fff', labelInk = '#182b40', blue = '#1555ad', amber = '#914500'
    g.fillStyle = bg; g.fillRect(0, 0, w, h)
    g.textAlign = 'center'; g.textBaseline = 'middle'
    const bounds = footprintBounds(lines.filter((_, i) => !excluded?.includes(i)))
    let step = units === 'in' ? .3048 : .25
    while (step * view.ppm < 23) step *= 2
    while (step * view.ppm > 120) step /= 2
    const pitch = step * view.ppm
    const grid = (origin: number, extent: number, vertical: boolean) => {
      const start = Math.floor(-origin / pitch)
      for (let k = 0; k < extent / pitch + 2; k++) {
        const p = Math.floor(origin + (k + start) * pitch) + .5
        const major = (k + start) % 4 === 0
        const ink = major ? '#cdd8e4' : '#e8eef4'
        if (vertical) rule(p, 0, p, h, ink)
        else rule(0, p, w, p, ink)
      }
    }
    grid(X(0), w, true); grid(Z(0), h, false)
    const floor = Z(0)
    if (!scene.floorOnly) {
    g.fillStyle = '#ecf0f5'
    g.fillRect(0, floor - 10, w, 10)
    for (let x = -10; x < w; x += 7) rule(x, floor, x + 10, floor - 10, '#a7b7c9')
    }
    rule(0, floor, w, floor, '#607587')
    for (const s of scene.shapes) {
      rule(X(s.center[0] - s.size / 2), floor, X(s.center[0] + s.size / 2), floor, '#236bd6', 5)
    }
    g.setLineDash([4, 5])
    rule(X(0), floor, X(0), h - 48, '#4370ad99')
    g.setLineDash([])
    mono(11)
    g.fillStyle = blue
    g.fillText(scene.floorOnly?t('Plan origin'):t('Wall center'), X(0), floor - 23)
    for (const tag of scene.tags) if (tag.plane === 'floor') {
      g.fillStyle = tag.status === 'surveyed' ? '#283d53' : '#5c6d7e'
      g.beginPath(); tagCorners(tag).forEach(p => g.lineTo(X(p[0]), Z(p[2]))); g.fill()
      if(scene.floorOnly) g.fillText(t('Tag {id}', {id: tag.id}),X(tag.center[0]),Z(tag.center[2])-tag.size*view.ppm*.75-6)
    }
    const active = hover !== -1 && focus === -1 && !ruler ? hover : focus
    const labels: { x: number; y: number; text: string; selected: boolean }[] = []
    for (const [i, l] of lines.entries()) {
      const hidden = excluded?.includes(i)
      if (hidden && i !== focus) continue
      const selected = active === i && !ruler
      g.globalAlpha = active < 0 || selected || ruler ? 1 : .65
      const geo = shapes[i]
      const path = (pts: number[][]) => {
        g.beginPath()
        for (const p of pts) g.lineTo(X(p[0]), l.plane === 'floor' ? Z(p[2]) : floor + 3)
      }
      if (geo) {
        path([...geo.band[0], ...[...geo.band[1]].reverse()])
        g.fillStyle = hidden ? '#efb56255' : selected ? '#78b1fa' : '#7caeee77'
        g.fill('evenodd')
        g.lineWidth = 1; g.strokeStyle = '#2d5d94'; g.setLineDash([4, 4])
        for (const far of geo.farEdges) { path(far); g.stroke() }
        g.setLineDash([])
      }
      path(l.pts)
      g.strokeStyle = hidden ? amber : selected ? '#062f6b' : l.source === 'profile' ? '#435872' : blue
      g.lineWidth = selected ? 3 : 1.75
      g.setLineDash(hidden ? [5, 4] : []); g.stroke(); g.setLineDash([])
      if (l.plane !== 'floor' || ruler) continue
      if (l.pts.length <= 6 || selected) {
        const marks = l.pts.length <= 6 ? l.pts : [l.pts[0], l.pts[l.pts.length - 1]]
        for (const p of marks) { dot(X(p[0]), Z(p[2]), 3.6, bg); dot(X(p[0]), Z(p[2]), 2, blue) }
      }
      if (active !== -1 && !selected) continue
      const segments = l.pts.length <= 6 && lines.length <= 3 ? l.pts.slice(1).map((p, j) => [l.pts[j], p]) : [l.pts]
      for (const pts of segments) {
        const m = pointAlong(pts)
        const len = lineLength(pts)
        const number = String(i + 1).padStart(2, '0')
        const text = lines.length > 3 && !selected ? number : (lines.length > 1 ? number + ' · ' : '') + fmtLen(len, units, units === 'in' ? 1 : 0) + ' ' + units
        const dx = Math.abs(pts[0][0] - pts[pts.length - 1][0])
        const dz = Math.abs(pts[0][2] - pts[pts.length - 1][2])
        const short = text === number
        labels.push({ x: X(m[0]) + (short ? 0 : dx < dz ? (m[0] < view.cx ? 40 : -40) : 0),
          y: Z(m[2]) + (short ? 0 : dx >= dz ? (m[2] < view.cz ? 19 : -19) : 0), text, selected })
      }
    }
    g.globalAlpha = 1
    dot(X(0), floor, 5, bg); dot(X(0), floor, 3, blue)
    if (bounds && !ruler && !compact && active < 0 && w > 500 && h > 320) {
      const a = X(bounds.left), b = X(bounds.right), y = Z(bounds.far) + 33
      const ink = '#607587'
      if (b - a > 125 && y < h - 40) {
        mono(12)
        rule(a, y, b, y, ink); rule(a, y - 9, a, y + 6, ink); rule(b, y - 9, b, y + 6, ink)
        for (const p of [a,b]) rule(p - 4, y + 4, p + 4, y - 4, ink, 1.5)
        const t = length(bounds.width), tw = g.measureText(t).width + 18
        g.fillStyle = bg; g.fillRect((a + b - tw) / 2, y - 10, tw, 20)
        g.fillStyle = blue; g.fillText(t, (a + b) / 2, y)
      }
    }
    const used: { x: number; y: number; half: number }[] = []
    for (const l of labels) {
      mono(l.text.length === 2 ? 11 : 12)
      const half = g.measureText(l.text).width / 2 + 6
      if (l.x < 0 || l.x > w || l.y < 0 || l.y > h - 28) continue
      const x = clamp(l.x, half + 4, w - half - 4), y = clamp(l.y, 14, h - 28)
      if (used.some(p => Math.abs(p.x - x) < p.half + half + 4 && Math.abs(p.y - y) < 24)) continue
      used.push({ x, y, half })
      g.fillStyle = l.selected ? blue : bg
      g.beginPath(); g.roundRect(x - half, y - 10, 2 * half, 20, 3); g.fill()
      g.strokeStyle = l.selected ? blue : '#8ea7be'; g.lineWidth = 1; g.stroke()
      g.fillStyle = l.selected ? bg : labelInk; g.fillText(l.text, x, y)
    }
    if (!ruler && station != null && lines[focus]?.plane === 'floor') {
      const p = pointAlong(lines[focus].pts, station)
      const x = X(p[0]), y = Z(p[2])
      g.setLineDash([4, 4])
      rule(X(0), floor, x, floor, amber, 1.5)
      rule(x, floor, x, y, amber, 1.5)
      g.setLineDash([])
      dot(x, y, 8, '#121921'); dot(x, y, 6, '#ffcc70'); dot(x, y, 2.5, '#121921')
    }
    if (pins.length === 2) {
      const [a, b] = pins
      g.setLineDash([3, 3])
      rule(X(a.x), Z(a.z), X(b.x), Z(a.z), amber)
      rule(X(b.x), Z(a.z), X(b.x), Z(b.z), amber)
      g.setLineDash([])
      rule(X(a.x), Z(a.z), X(b.x), Z(b.z), amber, 2)
    }
    pins.forEach((p, i) => {
      dot(X(p.x), Z(p.z), 6, amber); dot(X(p.x), Z(p.z), 3, bg)
      mono(13); g.fillStyle = amber; g.fillText(i ? 'B' : 'A', X(p.x), Z(p.z) - 16)
    })
    const bar = step === .3048 ? '1 ft' : fmtLen(step, units, step < .02 ? 1 : 0) + ' ' + units
    g.textAlign = 'left'; mono(11); g.fillStyle = labelInk
    g.fillText(bar, 16, h - 29)
    rule(16, h - 16, 16 + pitch, h - 16, labelInk, 2)
    for (const p of [16, 16 + pitch]) rule(p, h - 20, p, h - 15, labelInk)
  }, [w, h, view, lines, scene, shapes, units, focus, compact, excluded, hover, ruler, pins, station, language])

  const finish = () => { measuring(false); mark([]) }
  const [a, b] = pins
  return <div className="draft-board" onKeyDown={e => {
    if (e.key === 'Escape') { finish(); onFocus?.(-1) }
  }}>
    <div ref={wrap} className="draft-canvas" data-cursor={ruler ? 'crosshair' : hover >= 0 ? 'pointer' : 'grab'}
      onPointerDown={e => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const p = local(e)
        pointers.current.set(e.pointerId, p)
        tap.current = pointers.current.size === 1 ? p : undefined
        highlight(-1)
      }}
      onPointerMove={e => {
        const ps = pointers.current, p = local(e)
        const prev = ps.get(e.pointerId)
        if (!prev) {
          if (e.pointerType === 'mouse' && onFocus && !ruler) highlight(hit(p, 9).line)
          return
        }
        if (tap.current && distance(p, tap.current) < 5) return
        tap.current = undefined
        ps.set(e.pointerId, p)
        const other = [...ps].find(([id]) => id !== e.pointerId)?.[1]
        if (other) scale(distance(p, other) / Math.max(1, distance(prev, other)), mid(prev, other), mid(p, other))
        else scale(1, prev, p)
      }}
      onPointerUp={e => {
        if (tap.current && pointers.current.size === 1 && pointers.current.has(e.pointerId)) {
          const p = hit(local(e), e.pointerType === 'mouse' ? 11 : 19)
          if (ruler) mark(a && !b ? [a, p] : [p])
          else if (!compact && p.line !== -1) {
            const pts = lines[p.line].pts
            onFocus?.(p.line, fractionAt(pts, [p.x, pts[0][1], p.z]))
          } else onFocus?.(p.line === focus ? -1 : p.line)
        }
        pointers.current.delete(e.pointerId)
        tap.current = undefined
      }}
      onLostPointerCapture={e => { pointers.current.delete(e.pointerId); tap.current = undefined }}
      onPointerLeave={() => highlight(-1)}>
      <canvas ref={ref} aria-label={scene.floorOnly?t('Floor plan with measured tags. Select a line to inspect it.'):t('Floor plan with the wall at the top. Select a line to inspect it.')} />
    </div>
    {ruler && <output className="draft-reading">
      {!a ? t('Tap the first point') : !b ? 'A · ' + t(snapLabel[a.snap]) + '  /  ' + t('Tap the second point') :
        <><strong className="num">{length(distance(a, b))}</strong>
        <span>{t('{first} to {last}', {first: t(snapLabel[a.snap]), last: t(snapLabel[b.snap])})} · ΔX {length(b.x - a.x)} · ΔZ {length(b.z - a.z)}</span></>}
    </output>}
    <div className="draft-tools">
      {!compact && <button className="draft-measure" aria-pressed={ruler} onClick={() => ruler ? finish() : measuring(true)}>
        {ruler ? <Close /> : <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M2 13L13 2l5 5L7 18ZM5 10l2 2m1-5 3 3m0-6 2 2"/></svg>}
        {ruler ? t('Done') : t('Measure')}
      </button>}
      <button aria-label={t('Zoom out')} onClick={() => scale(.75)}>−</button>
      <button aria-label={t('Zoom in')} onClick={() => scale(4 / 3)}><Add /></button>
      <button aria-label={t('Fit plan')} onClick={() => setManual(null)}><Reset /></button>
    </div>
  </div>
}
