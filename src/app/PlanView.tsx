// Plan drawing of the layout in key coordinates: the "dimensions" view. x right, z out of the wall.
import { useEffect, useRef, useState } from 'react'
import { grade, heat, lineLength } from '../lib/layout'
import type { Vec3 } from '../lib/linalg'
import type { Tolerance } from '../lib/profiles'
import { tagCorners, type KeyScene } from '../lib/scene'
import type { LayoutLine } from '../lib/session'
import type { LineStat } from './FieldStage'
import { fmtLen } from './ui'

export function PlanView({ scene, lines, stats, tolerance, units }: { scene: KeyScene; lines: LayoutLine[]; stats: Record<string, LineStat>; tolerance: Tolerance; units: 'in' | 'mm' }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<{ cx: number; cz: number; ppm: number } | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)

  // Fit everything once.
  useEffect(() => {
    if (view || !wrap.current) return
    let minx = -1, maxx = 1, minz = -0.3, maxz = 1.5
    for (const l of lines) for (const p of l.pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); if (l.plane === 'floor') { minz = Math.min(minz, p[2]); maxz = Math.max(maxz, p[2]) } }
    const r = wrap.current.getBoundingClientRect()
    const ppm = Math.min(r.width / (maxx - minx + 0.6), r.height / (maxz - minz + 0.6))
    setView({ cx: (minx + maxx) / 2, cz: (minz + maxz) / 2, ppm })
  }, [lines, view])

  useEffect(() => {
    const c = ref.current, w = wrap.current
    if (!c || !w || !view) return
    const draw = () => {
      const r = w.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr)
      const ctx = c.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#121416'
      ctx.fillRect(0, 0, r.width, r.height)
      const X = (x: number) => r.width / 2 + (x - view.cx) * view.ppm
      const Z = (z: number) => r.height / 2 + (z - view.cz) * view.ppm
      // grid
      const step = units === 'in' ? 0.3048 : 0.25
      const x0 = view.cx - r.width / 2 / view.ppm, x1 = view.cx + r.width / 2 / view.ppm
      const z0 = view.cz - r.height / 2 / view.ppm, z1 = view.cz + r.height / 2 / view.ppm
      for (let k = Math.floor(x0 / step); k <= Math.ceil(x1 / step); k++) {
        ctx.strokeStyle = k % 4 === 0 ? '#ffffff30' : '#ffffff12'
        ctx.beginPath(); ctx.moveTo(X(k * step), 0); ctx.lineTo(X(k * step), r.height); ctx.stroke()
      }
      for (let k = Math.floor(z0 / step); k <= Math.ceil(z1 / step); k++) {
        ctx.strokeStyle = k % 4 === 0 ? '#ffffff30' : '#ffffff12'
        ctx.beginPath(); ctx.moveTo(0, Z(k * step)); ctx.lineTo(r.width, Z(k * step)); ctx.stroke()
      }
      // wall (hatched band behind z = 0)
      ctx.fillStyle = '#ffffff14'
      ctx.fillRect(0, Z(-0.12), r.width, Z(0) - Z(-0.12))
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(0, Z(0)); ctx.lineTo(r.width, Z(0)); ctx.stroke()
      // key shapes on the wall: their horizontal extent
      for (const s of scene.shapes) {
        const half = s.size / 2
        ctx.fillStyle = '#7aa7e8'
        ctx.fillRect(X(s.center[0] - half), Z(0) - 3, (2 * half) * view.ppm, 6)
        ctx.fillStyle = '#121416'
        ctx.font = '500 11px "IBM Plex Sans", sans-serif'
        ctx.fillText('Key', X(s.center[0]) - 9, Z(0) + 4)
      }
      // floor tags
      for (const t of scene.tags) {
        if (t.plane !== 'floor') continue
        const c4 = tagCorners(t)
        ctx.fillStyle = t.status === 'surveyed' ? '#e6e8ea' : '#9ba1a7'
        ctx.beginPath(); c4.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[2])) : ctx.moveTo(X(p[0]), Z(p[2])))); ctx.closePath(); ctx.fill()
      }
      // lines
      for (const l of lines) {
        const st = stats[l.id]
        const col = st && Number.isFinite(st.max) ? heat(st.max, tolerance) : '#d9d9d9'
        const pts: Vec3[] = l.plane === 'floor' ? l.pts : l.pts.map((p) => [p[0], 0, 0.02] as Vec3)
        ctx.strokeStyle = col
        ctx.lineWidth = l.plane === 'floor' ? 2.5 : 1.5
        ctx.setLineDash(st && grade(st.max, tolerance) !== 'ok' ? [6, 4] : [])
        ctx.beginPath()
        pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[2])) : ctx.moveTo(X(p[0]), Z(p[2]))))
        ctx.stroke()
        ctx.setLineDash([])
        // dimension label at the middle
        const m = pts[Math.floor(pts.length / 2)]
        const len = `${fmtLen(lineLength(l.pts), units, 1)} ${units}`
        ctx.font = '500 11px "IBM Plex Mono", monospace'
        const tw = ctx.measureText(len).width
        ctx.fillStyle = 'rgba(16,18,20,0.85)'
        ctx.beginPath(); ctx.roundRect(X(m[0]) + 6, Z(m[2]) - 9, tw + 10, 17, 3); ctx.fill()
        ctx.fillStyle = '#e6e8ea'
        ctx.fillText(len, X(m[0]) + 11, Z(m[2]) + 3.5)
      }
      // origin + scale bar
      ctx.strokeStyle = '#e0102e'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(X(0), Z(0)); ctx.lineTo(X(0.15), Z(0)); ctx.stroke()
      ctx.strokeStyle = '#0057b8'
      ctx.beginPath(); ctx.moveTo(X(0), Z(0)); ctx.lineTo(X(0), Z(0.15)); ctx.stroke()
      const bar = units === 'in' ? 0.3048 : 0.5
      ctx.fillStyle = '#e6e8ea'
      ctx.fillRect(16, r.height - 24, bar * view.ppm, 3)
      ctx.font = '500 11px "IBM Plex Sans", sans-serif'
      ctx.fillText(units === 'in' ? '1 ft' : '500 mm', 16, r.height - 30)
      ctx.fillStyle = '#9ba1a7'
      ctx.fillText('Plan view. Key axes: x to the right, z into the room.', 16, r.height - 44)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(w)
    return () => ro.disconnect()
  }, [view, lines, stats, scene, tolerance, units])

  return (
    <div
      ref={wrap}
      className="absolute inset-0 touch-none"
      onWheel={(e) => view && setView({ ...view, ppm: Math.max(20, Math.min(2000, view.ppm * (e.deltaY > 0 ? 1 / 1.1 : 1.1))) })}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => {
        if (!drag.current || !view) return
        setView({ ...view, cx: view.cx - (e.clientX - drag.current.x) / view.ppm, cz: view.cz - (e.clientY - drag.current.y) / view.ppm })
        drag.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerUp={() => (drag.current = null)}
    >
      <canvas ref={ref} className="h-full w-full" />
    </div>
  )
}
