import { t, formatNumber, displayMeasure } from '../i18n'
// Manual fallback for keying a twin: when the feature finder cannot see the rim (no texture, an
// unusual feature, heavy clutter), the user taps points on the rim in a 3D view of the scan and a
// least-squares circle is fitted through them. Same fit as the automatic path (fitCircle3D), so the
// residual and size check mean the same thing.
import { wallDatum } from '../lib/footprint'
import { Checkmark, Close, Undo } from './icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Vec3 } from '../lib/linalg'
import { fitCircle3D, planeBasis, type CircleFit } from '../lib/twinfit'
import { Button, Dialog, fmtLen } from './ui'

export function ScanPicker({
  object,
  name,
  expectedDiameter,
  viewDir,
  units,
  onClose,
  onPick,
  onWall,
}: {
  object: THREE.Object3D
  name: string
  /** Profile's expected diameter (m), for the size check. */
  expectedDiameter?: number
  /** Direction to look from (scan frame), e.g. a known feature normal. Default: the scan's thinnest axis. */
  viewDir?: Vec3
  units: 'in' | 'mm'
  onClose: () => void
  onWall?: (left: Vec3, right: Vec3) => void
  onPick: (circle: CircleFit, points: Vec3[]) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [pts, setPts] = useState<Vec3[]>([])
  const st = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; controls: OrbitControls; marks: THREE.Group; ring: THREE.Line; size: number; render: () => void } | null>(null)

  const fit = useMemo(() => {
    if (pts.length < 3) return null
    try {
      const f = fitCircle3D(pts)
      return Number.isFinite(f.radius) ? f : null
    } catch {
      return null
    }
  }, [pts])

  // Scene setup: the scan (shared geometry and materials, never disposed here), lights, orbit.
  useEffect(() => {
    const canvas = canvasRef.current!
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xffffff)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404448, 2.2))
    const scan = object.clone(true)
    scene.add(scan)
    const box = new THREE.Box3().setFromObject(scan)
    const size = box.getSize(new THREE.Vector3()).length()
    const centre = box.getCenter(new THREE.Vector3())
    const cam = new THREE.PerspectiveCamera(50, 1, size / 500, size * 20)
    // Face the feature: a wall scan is thinnest along its normal.
    const ext = box.getSize(new THREE.Vector3())
    const dir = viewDir
      ? new THREE.Vector3(...viewDir).normalize()
      : ext.x <= ext.y && ext.x <= ext.z ? new THREE.Vector3(1, 0, 0) : ext.z <= ext.y ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)
    if (Math.abs(dir.y) > 0.95) cam.up.set(0, 0, -1)
    cam.position.copy(centre).addScaledVector(dir, size * 0.75)
    const controls = new OrbitControls(cam, canvas)
    controls.target.copy(centre)
    controls.update()
    controls.enableDamping = false
    const marks = new THREE.Group()
    scene.add(marks)
    const ring = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x0059bd, depthTest: false }))
    ring.renderOrder = 10
    scene.add(ring)
    const render = () => renderer.render(scene, cam)
    const resize = () => {
      const r = canvas.parentElement!.getBoundingClientRect()
      renderer.setSize(r.width, r.height, false)
      cam.aspect = r.width / Math.max(1, r.height)
      cam.updateProjectionMatrix()
      render()
    }
    controls.addEventListener('change', render)
    const ro = new ResizeObserver(resize)
    ro.observe(canvas.parentElement!)
    st.current = { renderer, scene, cam, controls, marks, ring, size, render }
    resize()
    return () => {
      ro.disconnect()
      controls.dispose()
      ring.geometry.dispose()
      ;(ring.material as THREE.Material).dispose()
      marks.children.forEach((m) => { (m as THREE.Mesh).geometry.dispose(); ((m as THREE.Mesh).material as THREE.Material).dispose() })
      renderer.dispose()
      st.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [object])

  // Markers and the fitted ring.
  useEffect(() => {
    const s = st.current
    if (!s) return
    s.marks.children.forEach((m) => { (m as THREE.Mesh).geometry.dispose(); ((m as THREE.Mesh).material as THREE.Material).dispose() })
    s.marks.clear()
    for (const p of pts) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(s.size * 0.004, 12, 8), new THREE.MeshBasicMaterial({ color: 0xc55a00, depthTest: false }))
      m.renderOrder = 11
      m.position.set(p[0], p[1], p[2])
      s.marks.add(m)
    }
    s.ring.geometry.dispose()
    if (fit) {
      const { u, v } = planeBasis(fit.normal)
      const line: THREE.Vector3[] = []
      for (let i = 0; i <= 128; i++) {
        const a = (i / 128) * Math.PI * 2
        line.push(new THREE.Vector3(
          fit.center[0] + fit.radius * (Math.cos(a) * u[0] + Math.sin(a) * v[0]),
          fit.center[1] + fit.radius * (Math.cos(a) * u[1] + Math.sin(a) * v[1]),
          fit.center[2] + fit.radius * (Math.cos(a) * u[2] + Math.sin(a) * v[2]),
        ))
      }
      s.ring.geometry = new THREE.BufferGeometry().setFromPoints(line)
    } else if (onWall && pts.length === 2) {
      s.ring.geometry = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)))
    } else {
      s.ring.geometry = new THREE.BufferGeometry()
    }
    s.render()
  }, [pts, fit])

  // Tap (not drag) to add a point on the surface.
  const down = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => { down.current = { x: e.clientX, y: e.clientY } }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current
    down.current = null
    const s = st.current
    if (!d || !s || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, s.cam)
    const hit = ray.intersectObjects(s.scene.children.filter((c) => c !== s.marks && c !== s.ring), true)[0]
    if (hit && (!onWall || pts.length < 2)) setPts((p) => [...p, [hit.point.x, hit.point.y, hit.point.z]])
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'z' && (e.metaKey || e.ctrlKey)) || e.key === 'Backspace') { e.preventDefault(); setPts((p) => p.slice(0, -1)) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  let span: number | undefined
  let problem = ''
  if (onWall && pts.length === 2) {
    try { span = wallDatum(pts[0], pts[1], 0, units).span }
    catch (e) {
      const message = (e as Error).message
      const distance = message.match(/\d+(?:\.\d+)? (?:mm|in)/)?.[0]
      problem = distance ? t(message.replace(distance, '{distance}'), { distance: displayMeasure(distance) }) : t(message)
    }
  }
  const sizeOff = fit && expectedDiameter ? (fit.radius * 2 - expectedDiameter) / expectedDiameter : null
  const spreadOk = fit ? fit.coverageDeg >= 120 : false
  const ready = !!fit && pts.length >= 4 && spreadOk
  return (
    <Dialog labelledBy="picker-title" className="modal modal-wide" onClose={onClose}>
      <>
        <div className="modal-head">
          <h2 id="picker-title" className="text-[15px] font-semibold">{t(onWall ? 'Select a wall on {name}' : 'Select rim points on {name}', {name})}</h2>
          <Button size="sm" variant="ghost" ariaLabel={t('Close')} onClick={onClose}><Close /></Button>
        </div>
        <div className="picker-body">
          <div className="picker-view" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
            <canvas ref={canvasRef} className="block h-full w-full" aria-label={t('Scan view. Drag to turn the view. Scroll to zoom. Tap to add a point.')} />
          </div>
          <div className="picker-side">
            {onWall ? <>
              <p className="hint">{t('Face the wall from inside the scan. Select two points where the wall meets the floor, from left to right. Drag to turn. Pinch or scroll to zoom.')}</p>
              <strong>{pts.length === 0 ? t('Select the left point') : pts.length === 1 ? t('Select the right point') : t('Check the span')}</strong>
              {problem && <div className="callout">{problem}</div>}
              {span != null && <>
                <p className="num text-lg">{fmtLen(span, units)} {units}</p>
                <p className="hint">{t('Compare this distance with a known dimension. The app puts the midpoint directly below the square center. It keeps the scan scale.')}</p>
              </>}
            </> : <>
            <p className="hint">
              {t('Tap 4 or more points around all of the rim. Put each point on the edge that the tape edge touches. Drag to turn the view. Scroll or pinch to zoom. The app fits a circle by least squares, as the automatic search does.')}
            </p>
            <dl className="picker-readout">
              <dt>{t('Points')}</dt><dd className="num">{pts.length}</dd>
              <dt>{t('Diameter')}</dt><dd className="num">{fit ? `${fmtLen(fit.radius * 2, units, 2)} ${units}` : '—'}</dd>
              {sizeOff !== null && <><dt>{t('Difference from profile')}</dt><dd className="num">{formatNumber(sizeOff * 100, 1)}%</dd></>}
              <dt>{t('Residual')}</dt><dd className="num">{fit ? `${fmtLen(fit.rms, units, units === 'in' ? 2 : 1)} ${units}` : '—'}</dd>
              <dt>{t('Spread')}</dt><dd className="num">{fit ? `${fit.coverageDeg.toFixed(0)}°` : '—'}</dd>
            </dl>
            {fit && !spreadOk && <div className="callout">{t('The points are on only one part of the rim. To find the center accurately, add points on the other side.')}</div>}
            {sizeOff !== null && Math.abs(sizeOff) > 0.03 && <div className="callout">{t('The fitted size is {error}% different from the profile. Make sure that all points are on the same edge.', {error: formatNumber(Math.abs(sizeOff) * 100, 1)})}</div>}
            </>}
            <div className="mt-auto flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => setPts((p) => p.slice(0, -1))} disabled={!pts.length}><Undo /> {t('Undo')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setPts([])}>{t('Clear')}</Button>
              <span className="flex-1" />
              {onWall ? <Button size="sm" variant="primary" disabled={span == null} onClick={() => onWall(pts[0], pts[1])}>{t('Use wall and cut')}</Button> :
              <Button size="sm" variant="primary" disabled={!ready} onClick={() => fit && onPick(fit, pts)} title={ready ? undefined : t('Select 4 or more points around the rim')}>
                <Checkmark /> {t('Align to this circle')}
              </Button>}
            </div>
          </div>
        </div>
      </>
    </Dialog>
  )
}
