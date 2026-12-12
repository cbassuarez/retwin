import { modelFrames } from './pageLayers'
import { t } from '../i18n'
// Read-only, floor-registered view. All measurements stay in the saved coordinate
// frames. Only this drawing brings source and shop floors to the same elevation.
import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { fractionAt } from '../lib/drawing'
import { pointAlong } from '../lib/layout'
import type { LayoutLine } from '../lib/session'
import { previewFrame } from '../lib/previewFrame'
import { laneGeometry, stockById, type TapeStock } from '../lib/tape'
import type { LiveScan } from './ctx'
import { Reset } from './icons'
import '../styles/scan-preview.css'

interface PreviewProps {
  scan: LiveScan
  lines: LayoutLine[]
  stock: TapeStock
  floorY: number
  tapeWidth?: number
  focus?: number
  station?: number
  excluded?: number[]
  compact?: boolean
  units?: 'in' | 'mm'
  onFocus?: (index: number, fraction?: number) => void
  onPlan: () => void
}

// A continuous raking cut drops the near walls, keeping the far wall tall.
// Face derivatives work with unlit photogrammetry meshes and missing normals.
function clayMaterial(span: number, ceiling: number, step: number) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ceiling: { value: ceiling }, stepM: { value: step }, span: { value: span }, cut: { value: true }, front: { value: new T.Vector2() } },
    vertexShader: `
      varying vec3 p;
      void main() {
        p = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `
      uniform bool cut;
      uniform float span, ceiling, stepM;
      uniform vec2 front;
      varying vec3 p;
      void main() {
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float depth = dot(p.xz, front);
        float level = clamp(ceiling * (1.08 - depth / span * 1.22), .18, ceiling);
        if(cut && (p.y > level || p.y < -.06 || (p.y > 1.8 && abs(n.y) > .88))) discard;
        float key = dot(n, normalize(vec3(-.66,.74,.48)));
        float side = max(0., dot(n, normalize(vec3(.86,.3,-.65))));
        float ao = .49 + .51 * smoothstep(.025, .45, p.y);
        vec3 col = mix(vec3(.22,.29,.37), vec3(.91,.91,.87), .5 + .47 * key) * ao;
        col += side * vec3(.16,.19,.22);
        // Feather horizontal contours to pixel scale on the projected mesh.
        float h = p.y / stepM;
        float line = 1. - smoothstep(0., max(.00001, fwidth(h)), abs(fract(h + .5) - .5));
        col *= 1. - .21 * line * (1. - abs(n.y));
        if(cut) col = mix(col, vec3(.90,.94,.99), 1. - smoothstep(0., .025, level-p.y));
        col = mix(vec3(.155,.20,.245) + .045 * key, col, smoothstep(.0,.095,p.y));
        gl_FragColor = vec4(col,1.);
      }`,
  })
}

function clearGroup(group: T.Group) {
  group.traverse((node) => {
    if (node instanceof T.Mesh || node instanceof T.Line) {
      node.geometry.dispose()
      node.material.dispose()
    }
  })
  group.clear()
}

function drawTape(group: T.Group, { lines, stock, tapeWidth, floorY, focus = -1, excluded, station }: PreviewProps) {
  clearGroup(group)
  lines.forEach((l, i) => {
    const omitted = excluded?.includes(i)
    if ((omitted && i !== focus) || l.pts.length < 2) return
    const width = l.lane?.stockId && l.lane.stockId !== stock.id
      ? stockById(l.lane.stockId).width : tapeWidth ?? stock.width
    const { band } = laneGeometry(l.pts, l.plane, l.lane?.side ?? 'center', width, l.lane?.towards)
    const pos = new Float32Array(band[0].length * 6)
    const indices: number[] = []
    for (let k = 0; k < band[0].length; k++) {
      for (const j of [0, 1]) {
        const [x, y, z] = band[j][k]
        pos.set([x, y - floorY, z], 6 * k + j * 3)
      }
      const a = k * 2
      if (k) indices.push(a - 2, a - 1, a, a - 1, a + 1, a)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(pos, 3))
    g.setIndex(indices)
    const shared = { transparent: true, depthWrite: false, depthTest: false }
    const dim = focus >= 0 && focus !== i
    const tape = new T.Mesh(g, new T.MeshBasicMaterial({
      ...shared, side: T.DoubleSide, color: omitted ? 0xffae71 : dim ? 0x456690 : focus === i ? 0x12dfff : 0x2686fc, opacity: dim ? .55 : 1,
    }))
    // A one-pixel reference stroke retains the measured edge for subpixel tapes.
    const path = new T.BufferGeometry().setFromPoints(l.pts.map(([x,y,z]) => new T.Vector3(x,y-floorY,z)))
    const edge = new T.Line(path, new T.LineBasicMaterial({ ...shared, color: omitted ? 0x914500 : 0x0059bd, opacity: dim ? .5 : width < .02 || focus === i ? 1 : .71 }))
    tape.renderOrder = i === focus ? 5 : 3
    edge.renderOrder = tape.renderOrder + 1
    edge.userData.run = i
    group.add(tape, edge)
    if (focus === i && station != null) {
      const [x, y, z] = pointAlong(l.pts, station)
      const pin = new T.Mesh(new T.SphereGeometry(.034, 20, 12),
        new T.MeshBasicMaterial({ ...shared, color: 0xffcc70 }))
      pin.position.set(x, y - floorY, z)
      pin.renderOrder = 7
      group.add(pin)
    }
  })
}

function createPreview(canvas: HTMLCanvasElement, props: PreviewProps, lost: () => void) {
  const { scan, floorY, lines } = props
  const { placement, sourceFloor } = previewFrame(scan.meta, floorY)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  const scene = new T.Scene()
  const world = new T.Group()
  const tape = new T.Group()
  scene.add(world, tape)
  const bounds = new T.Box3().setFromCenterAndSize(new T.Vector3(0, .85, .5), new T.Vector3(1.2, 1.7, 1))
  for (const l of lines) for (const [x,y,z] of l.pts) bounds.expandByPoint(new T.Vector3(x, y - floorY, z))
  const radius = scan.meta.keyFit?.radius
  const ceiling = radius ? Math.max(1.8, -sourceFloor + radius + .07) : 2.15
  bounds.max.y = Math.max(bounds.max.y, ceiling)
  const step = props.units === 'mm' ? .25 : .3048
  const size = bounds.getSize(new T.Vector3())
  const target = bounds.getCenter(new T.Vector3())
  const span = Math.max(size.z, .48 * size.x)
  const clay = clayMaterial(span, ceiling, step)
  // Copy transforms and create independent GPU buffer handles. No reparenting,
  // normal generation, texture upload or disposal on the original scan.
  const walk = (o: T.Object3D, parent: T.Matrix4) => {
    const local = o.matrixAutoUpdate ? new T.Matrix4().compose(o.position, o.quaternion, o.scale) : o.matrix
    const matrix = new T.Matrix4().multiplyMatrices(parent, local)
    if (o instanceof T.Mesh && o.geometry.attributes.position) {
      const geometry = new T.BufferGeometry()
      geometry.setAttribute('position', o.geometry.attributes.position)
      geometry.setIndex(o.geometry.index)
      const mesh = new T.Mesh(geometry, clay)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(matrix)
      world.add(mesh)
    }
    o.children.forEach(child => walk(child, matrix))
  }
  walk(scan.object, placement)
  // Keep the floor grid tied to the datum, even when orbiting or panning.
  const grid = new T.GridHelper(step * 100, 100, 0x637990, 0x93a8bd)
  grid.material.transparent = true
  grid.material.opacity = .4
  grid.position.y = .002
  grid.renderOrder = 1
  world.add(grid)
  if (radius) {
    const loop = Array.from({ length: 161 }, (_, i) => {
      const a = i * Math.PI / 80
      return new T.Vector3(radius * Math.cos(a), radius * Math.sin(a) - sourceFloor, 0)
    })
    const ring = new T.Line(new T.BufferGeometry().setFromPoints(loop),
      new T.LineBasicMaterial({ color: 0x162b40, transparent: true, opacity: .9, depthTest: false }))
    ring.renderOrder = 2
    world.add(ring)
    const plumb = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(0,-sourceFloor,0), new T.Vector3()]),
      new T.LineDashedMaterial({ color: 0x334454, dashSize: .046, gapSize: .036, depthTest: false, transparent: true }))
    plumb.computeLineDistances()
    plumb.renderOrder = 2
    world.add(plumb)
  }
  const cross = new T.LineSegments(new T.BufferGeometry().setFromPoints([
    new T.Vector3(-.083,-sourceFloor,0), new T.Vector3(.083,-sourceFloor,0),
    new T.Vector3(0,-sourceFloor-.083,0), new T.Vector3(0,-sourceFloor+.083,0)
  ]), new T.LineBasicMaterial({ color: 0x162b40, depthTest: false, transparent: true }))
  cross.renderOrder = 2
  world.add(cross)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, size.length() * 20)
  camera.position.copy(target).addScaledVector(new T.Vector3(.43, .83, 1).normalize(), size.length() * 5)
  const controls = new OrbitControls(camera, canvas)
  controls.target.copy(target)
  controls.maxPolarAngle = Math.PI * .48
  controls.minPolarAngle = .02
  controls.minZoom = .3
  controls.maxZoom = 24
  controls.update()
  controls.saveState()
  let frame = 0
  const draw = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      clay.uniforms.front.value.set(camera.position.x - controls.target.x, camera.position.z - controls.target.z).normalize()
      try { renderer.render(scene, camera) } catch { lost() }
    })
  }
  const fit = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    renderer.setSize(w, h, false)
    const strip = Math.min(32, h * .1)
    const ppm = Math.min(w / (size.x + .46 * size.z), (h - strip) / (.81 * size.y + .68 * size.z + .24 * size.x)) * .93
    camera.left = -w / (2 * ppm)
    camera.right = -camera.left
    camera.top = (h - strip * .56) / (2 * ppm)
    camera.bottom = camera.top - h / ppm
    camera.updateProjectionMatrix()
    draw()
  }
  fit()
  const observer = new ResizeObserver(fit)
  observer.observe(canvas)
  controls.addEventListener('change', draw)
  canvas.addEventListener('webglcontextlost', lost)
  const reset = () => { controls.reset(); draw() }
  const keydown = (e: KeyboardEvent) => {
    const delta = .15
    const offset = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    switch (e.key) {
      case 'ArrowUp': offset.phi -= delta; break
      case 'ArrowDown': offset.phi += delta; break
      case 'ArrowRight': offset.theta += delta; break
      case 'ArrowLeft': offset.theta -= delta; break
      case '+': case '=': camera.zoom = Math.min(controls.maxZoom, camera.zoom * 1.2); break
      case '-': camera.zoom = Math.max(controls.minZoom, camera.zoom / 1.2); break
      case 'Home': reset(); e.preventDefault(); return
      default: return
    }
    e.preventDefault()
    camera.position.setFromSpherical(offset).add(controls.target)
    camera.updateProjectionMatrix()
    controls.update()
    draw()
  }
  modelFrames.set(canvas, () => renderer.render(scene, camera))
  canvas.addEventListener('keydown', keydown)
  return {
    reset,
    update: (p: PreviewProps, cut: boolean) => { drawTape(tape, p); clay.uniforms.cut.value = cut; draw() },
    pick: (x: number, y: number) => {
      const r = canvas.getBoundingClientRect()
      const ray = new T.Raycaster()
      ray.params.Line.threshold = (camera.right - camera.left) * 9 / (r.width * camera.zoom)
      ray.setFromCamera(new T.Vector2((x-r.left)/r.width*2 - 1, 1 - (y-r.top)/r.height*2), camera)
      // These are drawn through the mesh. Choose the closest line on screen,
      // not the line closest to the camera when several fall in the pick radius.
      const hits = ray.intersectObjects(tape.children.filter(o => o instanceof T.Line))
      hits.sort((a, b) => ray.ray.distanceSqToPoint(a.point) - ray.ray.distanceSqToPoint(b.point))
      const hit = hits[0]
      if (!hit) return
      return { line: hit.object.userData.run as number, point: hit.point }
    },
    dispose: () => {
      modelFrames.delete(canvas)
      observer.disconnect()
      controls.dispose()
      canvas.removeEventListener('keydown', keydown)
      canvas.removeEventListener('webglcontextlost', lost)
      cancelAnimationFrame(frame)
      clearGroup(tape)
      clearGroup(world)
      renderer.dispose()
    },
  }
}

export function ScanPreview(props: PreviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<ReturnType<typeof createPreview>>()
  const start = useRef<{x: number; y: number}>()
  const [cut, setCut] = useState(true)
  const [failed, setFailed] = useState(false)
  const { scan, lines, floorY, focus, excluded, stock, tapeWidth, onPlan, onFocus, units } = props
  const transform = scan.meta.toKey?.join(',')
  const source = scan.meta.section?.sourceHeight ?? scan.meta.keyFit?.floorY
  const cutHeight = scan.meta.section?.cut
  useEffect(() => {
    if (!canvas.current || failed) return
    try {
      view.current = createPreview(canvas.current, props, () => setFailed(true))
    } catch {
      setFailed(true)
    }
    return () => { view.current?.dispose(); view.current = undefined }
  }, [scan.object, transform, source, cutHeight, floorY, units, failed])
  useEffect(() => {
    view.current?.update(props, cut)
  }, [cut, scan.object, transform, source, cutHeight, floorY, units, lines, focus, excluded, stock, tapeWidth, props.station])

  if (failed) return (
    <div className="scan-preview scan-preview-failed" role="status">
      {t('This device could not display the 3D scan.')}
      <button type="button" onClick={onPlan}>{t('View floor plan')}</button>
    </div>
  )
  return (
    <div className="scan-preview" data-compact={props.compact ?? true}>
      <canvas ref={canvas} tabIndex={0}
        aria-label={t('3D scan and tape lines. Drag or use arrow keys to orbit. Pinch or use plus and minus to zoom. Home resets the view.')}
        onPointerDown={e => { start.current = e.isPrimary ? {x:e.clientX, y:e.clientY} : undefined }}
        onPointerCancel={() => { start.current = undefined }}
        onPointerUp={e => {
          const p = start.current
          start.current = undefined
          if (!p || !onFocus || Math.hypot(e.clientX-p.x, e.clientY-p.y) > 5) return
          const hit = view.current?.pick(e.clientX,e.clientY)
          if (!hit) { onFocus(-1); return }
          const { line, point } = hit
          if (props.compact) onFocus(line === focus ? -1 : line)
          else onFocus(line, fractionAt(lines[line].pts, [point.x, point.y + floorY, point.z]))
        }}
      />
      <div className="scan-preview-tools">
        <span>{t('Drag to orbit')}<span className="scan-preview-grid"> · {t('Grid')} {units === 'mm' ? '250 mm' : '1 ft'}</span></span>
        <button type="button" aria-pressed={cut} onClick={() => setCut(!cut)}>{t('Cutaway')}</button>
        <button type="button" onClick={() => view.current?.reset()} aria-label={t('Reset 3D view')} title={t('Reset 3D view')}><Reset size={18}/></button>
      </div>
    </div>
  )
}
