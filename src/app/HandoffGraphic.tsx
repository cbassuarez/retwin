import { useLayoutEffect, useMemo, useRef } from 'react'
import type { LayoutLine } from '../lib/session'
import { modelFrames } from './pageLayers'
import { useReducedMotion } from './motion'

// Presentation only. The QR always serializes the original full-precision plan.
// Both floor paths and wall elevations keep their saved three-dimensional frame.
export function handoffPaths(lines: LayoutLine[]) {
  const project = ([x,y,z]: number[]) => [x * .866 - z * .7, x * .27 + z * .42 - y * .92]
  const paths = lines.map(line => line.pts.filter(point => point.every(Number.isFinite)).map(project)).filter(points => points.length > 1)
  if (!paths.length) return []
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const points of paths) for (const [x,y] of points) {
    left = Math.min(left,x); right = Math.max(right,x)
    top = Math.min(top,y); bottom = Math.max(bottom,y)
  }
  const width = Math.max(.001, right - left), height = Math.max(.001, bottom - top)
  const scale = Math.min(600 / width, 270 / height)
  const dx = (720 - width * scale) / 2, dy = (340 - height * scale) / 2
  return paths.map(path => path.map(([x,y], i) => `${i ? 'L' : 'M'}${(dx + (x-left)*scale).toFixed(2)} ${(dy+(y-top)*scale).toFixed(2)}`).join(''))
}

export function HandoffGraphic({lines}:{lines:LayoutLine[]}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const still = useReducedMotion()
  const paths = useMemo(() => handoffPaths(lines), [lines])
  useLayoutEffect(() => {
    const target = canvas.current
    if (!target || still) return
    // Reuse the real model frame already on screen. Never capture a live camera,
    // load a replacement scan, or touch the source renderer's geometry/materials.
    const source = [...document.querySelectorAll<HTMLCanvasElement>('.sp-model > canvas:first-child,.scan-preview canvas,.draft-canvas canvas')]
      .find(node => modelFrames.has(node) && node.clientWidth > 0 && node.clientHeight > 0)
    if (!source) return
    try {
      modelFrames.get(source)?.()
      const scale = Math.min(1,1200 / Math.max(source.width,source.height))
      target.width = Math.max(1,Math.round(source.width * scale))
      target.height = Math.max(1,Math.round(source.height * scale))
      target.getContext('2d')?.drawImage(source,0,0,target.width,target.height)
      target.dataset.frame = 'source'
    } catch { /* The actual plan paths remain available after a GPU loss. */ }
  }, [still])
  return <div className="handoff-art" aria-hidden="true" data-still={still}>
    <canvas ref={canvas} className="handoff-source" />
    <svg className="handoff-outline" viewBox="0 0 720 340" fill="none">
      {paths.map((d,i) => <g key={i} style={{animationDelay:Math.min(i,8)*35+'ms'}}>
        <path d={d} className="handoff-path-shadow"/>
        <path d={d} pathLength="1" className="handoff-path"/>
      </g>)}
    </svg>
  </div>
}
