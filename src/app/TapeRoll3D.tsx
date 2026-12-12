import { t, displayMeasure, locale } from '../i18n'
// The tape roll preview in 3D. Its own module, loaded on demand: three.js is not on the first screen.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { TapeStock } from '../lib/tape'
import { rollColor, finishName } from './TapeStock'
import { rollFrame, rollTrack, stripLength, stripLift } from '../lib/tapeRoll'
import { formatTape, regionalUnits } from '../lib/units'
import { tapeMaterial, tapeTileSize } from './tapeMaterial'
import { useReducedMotion } from './motion'

// ---------------------------------------------------------------------------
// 3D roll: a neutral product shot, built procedurally (no downloads)
// ---------------------------------------------------------------------------

/**
 * One WebGL context for every roll preview: each preview owns only a 2D canvas, and the shared
 * renderer draws into it on demand. Released when the last preview unmounts.
 */
// A small linear HDR studio. Two long diffusers make readable reflections
// on shiny vinyl. Three filters these light sources by the local roughness.
function lightTent() {
  const w = 256, h = 128
  const pixels = new Uint16Array(w * h * 4)
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
    const u = (x + .5) / w, v = (y + .5) / h
    const panel = (cx: number, cy: number, halfW: number, halfH: number) =>
      Math.max(0, Math.min(1, 20 * (1 - Math.max(Math.abs(u - cx) / halfW, Math.abs(v - cy) / halfH))))
    const power = (v < .45 ? .38 : .08) + 4.8 * panel(.79, .69, .09, .08)
      + 3.6 * panel(.48, .56, .032, .16) + 2 * panel(.26, .78, .08, .1)
    const p = 4 * (y * w + x)
    pixels[p] = pixels[p + 1] = pixels[p + 2] = THREE.DataUtils.toHalfFloat(power)
    pixels[p + 3] = 0x3c00
  }
  const map = new THREE.DataTexture(pixels, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  map.mapping = THREE.EquirectangularReflectionMapping
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

const shared: { r: THREE.WebGLRenderer | null; studio?: THREE.Texture; users: number } = { r: null, users: 0 }

function acquireRenderer() {
  if (!shared.r) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false })
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.NeutralToneMapping
    r.toneMappingExposure = 1
    r.shadowMap.enabled = true
    r.shadowMap.type = r.extensions.has('EXT_color_buffer_float') ? THREE.VSMShadowMap : THREE.PCFSoftShadowMap
    r.setClearColor(0x000000, 0)
    shared.studio = lightTent()
    shared.r = r
  }
  shared.users++
  return { r: shared.r }
}

function releaseRenderer() {
  shared.users--
  if (shared.users <= 0 && shared.r) {
    shared.studio?.dispose()
    shared.studio = undefined
    shared.r.dispose()
    shared.r.forceContextLoss()
    shared.r = null
    shared.users = 0
  }
}

function texture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const map = new THREE.CanvasTexture(c)
  map.anisotropy = 4
  map.colorSpace = THREE.SRGBColorSpace
  return map
}

// One solid ink on cardboard, using the Return outline from public/icon.svg.
const returnMark = 'M0 64V18L18 0H64L50 14H14V50Z M24 64V24H64L50 38H38V50Z'

// The setup preview can run to the window edge. Keep the inspector
// preview inside its panel and a reverse orbit clear of the copy.
function trackSize(el: Element, direction: number, radiusFraction: number) {
  const stage = el.closest('.setup-roll')
  if (!stage) return { gap: 0, radius: 1 }
  const rect = el.getBoundingClientRect()
  const space = direction > 0 ? document.documentElement.clientWidth - rect.right :
    rect.left - (window.matchMedia('(max-width: 760px)').matches ? 0 : stage.getBoundingClientRect().left)
  return { gap: Math.max(0, space), radius: Math.max(1, rect.width * radiusFraction) }
}

// Editing a project can clone its measured stock without choosing a new roll.
function sameRoll(a: TapeStock, b: TapeStock) {
  return a === b || ((a.modelId ?? a.id) === (b.modelId ?? b.id) && a.width === b.width &&
    a.finish === b.finish && a.rollOd === b.rollOd && a.coreId === b.coreId && a.thickness === b.thickness)
}

function buildRoll(stock: TapeStock, hero: boolean, units: 'in' | 'mm') {
  const root = new THREE.Group()
  const spool = new THREE.Group()
  root.add(spool)
  const resources: { dispose: () => void }[] = []
  function keep<T extends { dispose: () => void }>(item: T) {
    resources.push(item)
    return item
  }
  const R = stock.rollOd / 2,
    core = stock.coreId / 2,
    sleeve = core + (core > 0.025 ? 0.0032 : 0.0017)
  const width = stock.width,
    gauge = stock.thickness
  const paper = stock.finish === 'crepe',
    cloth = stock.finish === 'cloth' || stock.finish === 'scrim'
  let seed = 121
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const n = hero ? 1024 : 256
  // Radius varies slightly from wrap to wrap. Cut fibres at the side are far
  // rougher than the backing, even when the top of a vinyl strip is smooth.
  const face = keep(texture(n, n, g => {
    const r = n / 2
    g.translate(r, r)
    g.fillStyle = '#fbfaf8'
    g.fillRect(-r, -r, n, n)
    for (let radius = sleeve; radius < R; radius += gauge) {
      const x = r * radius / R
      const spacing = r * gauge / R
      const inset = .14 + random() ** 2 * .54
      g.strokeStyle = 'rgba(8,7,6,' + inset + ')'
      g.lineWidth = Math.max(.55, spacing * (.24 + random() * .34))
      g.beginPath()
      g.arc(0, 0, x, 0, 2 * Math.PI)
      g.stroke()
      g.lineWidth = Math.max(.6, .2 * spacing)
      g.strokeStyle = 'rgba(255,255,255,.6)'
      g.beginPath()
      g.arc(0, 0, x + spacing * .35, 0, 2 * Math.PI)
      g.stroke()
    }
  }))
  const faceRelief = hero ? keep(texture(n, n, g => {
    const relief = g.createImageData(n, n)
    const data = relief.data
    const pitch = gauge / R * n / 2
    const bands = Float32Array.from({length: Math.ceil(R / gauge) + 1}, () => random() - .5)
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) {
      const a = x - n / 2, b = n / 2 - y, r = Math.sqrt(a * a + b * b)
      if (r < n * core / (2 * R) || r > n * .5 + 1) continue
      const d = Math.max(0, (r - n * sleeve / (2 * R)) / pitch)
      const slope = .34 * Math.sin(d * 2 * Math.PI) + .6 * bands[Math.floor(d)]
      const nx = slope * a / r + (random() - .5) * .2
      const ny = slope * b / r + (random() - .5) * .2
      const length = 127 / Math.sqrt(1 + nx * nx + ny * ny)
      data[i] = 128 + nx * length
      data[i + 1] = 128 + ny * length
      data[i + 2] = 128 + length
      data[i + 3] = 255
    }
    g.putImageData(relief, 0, 0)
  })) : null
  if (faceRelief) faceRelief.colorSpace = THREE.NoColorSpace
  const lining = keep(
    texture(n, Math.max(32, Math.round((n * width) / (2 * Math.PI * core))), (g) => {
      const h = g.canvas.height
      const shade = g.createLinearGradient(0, 0, 0, h)
      shade.addColorStop(0, '#bd9168')
      shade.addColorStop(0.5, '#957553')
      shade.addColorStop(1, '#dec4a4')
      g.fillStyle = shade
      g.fillRect(0, 0, n, h)
      for (let i = 0; i < 4500; i++) {
        g.fillStyle = random() < 0.5 ? '#69452438' : '#f6e6cb46'
        g.fillRect(random() * n, random() * h, random() * 4, 0.8)
      }
      g.fillStyle = '#302a26'
      g.fillRect(0, h * 0.15, n, 1)
      g.fillRect(0, h * 0.85, n, 1)
      // Spiral lap of the kraft liner, visible through the hollow core.
      g.strokeStyle = '#41220450'
      g.lineWidth = Math.max(1, n / 720)
      g.beginPath()
      g.moveTo(0.26 * n, 0)
      g.lineTo(0.26 * n + h * .48, h)
      g.stroke()
      const copies = 4
      const mark = new Path2D(returnMark)
      const size = Math.min(n / 14, h * 0.39)
      const finish = locale().startsWith('en-') ? stock.finish : t(finishName[stock.finish])
      const stamp = displayMeasure(formatTape(stock.width, units)) + '  /  ' + finish.toLocaleUpperCase(locale())
      g.fillStyle = '#000'
      g.font = Math.min(n / 46, h * 0.19) + 'px monospace'
      g.textBaseline = 'middle'
      g.textAlign = 'center'
      g.translate(n, 0)
      g.scale(-1, 1)
      for (let i = 0; i < copies; i++) {
        const x = ((i + 0.5) * n) / copies
        g.save()
        // Read the mark across the core, upright on the near edge at rest.
        g.translate(x + size / 2, h * 0.39 - size / 2)
        g.rotate(Math.PI / 2)
        g.scale(size / 64, size / 64)
        g.fill(mark)
        g.restore()
        g.fillText(stamp, x, h * 0.69, n / copies * 0.9)
      }
    }),
  )
  const backing = keep(tapeMaterial(stock, hero))
  if (hero) backing.normalScale.setScalar(cloth ? 1.65 : paper ? 1.68 : 1.12)
  for (const map of [backing.map, backing.normalMap, backing.roughnessMap]) {
    if (!map) continue
    keep(map)
    map.repeat.set(Math.round(Math.PI * stock.rollOd / tapeTileSize), width / tapeTileSize)
  }
  // Neutral cut edges keep their winding detail during an ink change.
  const end = keep(new THREE.MeshStandardMaterial({
    map: face, color: backing.color, normalMap: faceRelief, roughness: cloth ? .52 : .46,
  }))
  // On a roll, many layers of clear vinyl stack up to a pale edge. A
  // single layer across the floor passes most of the light through.
  const stripMaterial = stock.modelId === '471' ? keep(backing.clone()) : backing
  function paint({ color: [r, g, b], colorName }: TapeStock) {
    backing.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
    end.color.copy(backing.color)
    if (stripMaterial !== backing) {
      const clear = colorName === 'Transparent'
      stripMaterial.color.copy(backing.color)
      stripMaterial.opacity = clear ? .16 : 1
      if (stripMaterial.transparent !== clear) stripMaterial.needsUpdate = true
      stripMaterial.transparent = clear
      stripMaterial.depthWrite = !clear
      tail.castShadow = !clear
    }
  }
  const inside = keep(new THREE.MeshStandardMaterial({ map: lining, side: THREE.BackSide, roughness: 0.96 }))
  const card = keep(new THREE.MeshStandardMaterial({ color: 0xd1ad86, roughness: 0.92 }))
  function add(geo: THREE.BufferGeometry, mat: THREE.Material, parent = spool) {
    const m = new THREE.Mesh(keep(geo), mat)
    m.castShadow = true
    m.receiveShadow = true
    parent.add(m)
    return m
  }
  const steps = hero ? 144 : 64
  spool.position.y = R
  for (const [radius, material] of [
    [R, backing],
    [core, inside],
  ] as const) {
    const shell = add(new THREE.CylinderGeometry(radius, radius, width, steps, 1, true), material)
    shell.rotation.x = Math.PI / 2
  }
  for (const s of [1, -1]) {
    for (const [a, b, mat] of [
      [sleeve, R, end],
      [core, sleeve, card],
    ] as const) {
      const ring = add(new THREE.RingGeometry(a, b, steps), mat)
      ring.rotation.y = s === 1 ? 0 : Math.PI
      ring.position.z = (s * width) / 2
    }
    // A rounded cut lip catches the studio light even on black cloth.
    for (const r of [R - gauge * 0.55, core + gauge * 0.55]) {
      const lip = add(new THREE.TorusGeometry(r, gauge * 0.64, 6, steps), r < core + gauge ? card : backing)
      lip.position.z = s * (width / 2 - gauge * 0.27)
    }
  }
  // A full-width strip, tangent at the bottom, springs back at the torn end.
  // Width runs along the spool axis. Physical thickness closes both edges.
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const cols = hero ? 114 : 24,
    rows = 28,
    stride = cols + 1,
    layer = (rows + 1) * stride
  const length = R * stripLength
  const torn = Array.from({ length: stride }, () => (random() - 0.5) * (cloth ? 0.00195 : paper ? 0.00115 : 0.00014))
  function join(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, c, b, d)
  }
  for (let k = 0; k < 2; k++)
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols,
          t = j / rows
        const x = t * length + Math.pow(t, 10) * (torn[i] + width * (u - 0.5) * 0.12)
        const lift = Math.pow(Math.max(0, (t - 0.62) / 0.38), 2.5)
        const lip = cloth ? .115 : paper ? .225 : .17
        const y = gauge * (1.2 - k) + R * lip * lift * (.89 + u * .23 + Math.cos(u * 5.9) * .028)
        vertices.push(x, y, (u - 0.5) * width)
        uv.push(x / (2 * Math.PI * R), u)
        const a = k * layer + j * stride + i
        if (i < cols && j < rows) join(a, a + 1, a + stride, a + stride + 1)
        if (k === 0 && (i === 0 || i === cols) && j < rows) join(a, a + layer, a + stride, a + layer + stride)
        if (k === 0 && j === rows && i < cols) join(a, a + 1, a + layer, a + layer + 1)
      }
  const strip = new THREE.BufferGeometry()
  const position = new THREE.Float32BufferAttribute(vertices, 3)
  strip.setAttribute('position', position)
  strip.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  strip.setIndex(indices)
  strip.computeVertexNormals()
  const tail = add(strip, stripMaterial, root)
  paint(stock)
  const rest = hero ? position.array.slice() : null
  if (hero) {
    position.setUsage(THREE.DynamicDrawUsage)
    strip.computeBoundingSphere()
  }
  let wound = 0
  function wind(radians: number) {
    if (!rest || wound === radians) return
    wound = radians
    const contact = R * radians
    spool.position.x = contact
    spool.rotation.z = -radians
    tail.visible = radians < stripLength
    if (!tail.visible) return
    // Keep the torn edge, weave and every exposed point fixed to the table.
    // Swallow rows at the moving tangent instead of stretching the texture.
    for (let i = 0; i < rest.length; i += 3) {
      const base = gauge * (i < 3 * layer ? 1.2 : 0.2)
      const lift = stripLift((rest[i] - contact) / R)
      position.array[i] = Math.max(contact, rest[i])
      position.array[i + 1] = base + (rest[i + 1] - base) * lift
    }
    position.needsUpdate = true
    strip.computeVertexNormals()
  }
  return { root, stock, units, R, wind, paint, dispose: () => resources.forEach((x) => x.dispose()) }
}

// Render each catalogue thumbnail once, on visibility, then release its GPU resources.
// A large roll stays interactive without an idle animation loop.
export default function TapeRoll3D({
  stock,
  units = regionalUnits(),
  width = 220,
  height = 150,
  className = '',
  interactive = false,
}: {
  stock: TapeStock
  units?: 'in' | 'mm'
  width?: number
  height?: number
  className?: string
  interactive?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [fallback, setFallback] = useState(false)
  const still = useReducedMotion()
  const selection = useRef({ stock, still, units })
  const redraw = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    selection.current = { stock, still, units }
    redraw.current?.()
  }, [stock, still, units])

  // Only thumbnails remount their one-shot scene when their stock changes.
  const thumbnail = interactive ? null : stock
  const language = locale()
  const thumbnailUnits = interactive ? null : units
  useEffect(() => {
    const cv = ref.current,
      ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    let gl: ReturnType<typeof acquireRenderer>
    try {
      gl = acquireRenderer()
    } catch {
      setFallback(true)
      return
    }
    const dpr = 2
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(height * dpr)
    let clean: (() => void) | undefined,
      raf = 0
    const enter = () => {
      raf = 0
      const { r } = gl
      const scene = new THREE.Scene()
      scene.environment = shared.studio ?? null
      scene.environmentIntensity = .54
      scene.add(new THREE.HemisphereLight(0xfffefe, 0xe5dfd5, .38))
      let roll = buildRoll(thumbnail ?? selection.current.stock, interactive, thumbnailUnits ?? selection.current.units)
      // Keep diameter constant in the shot, even when the actual roll size changes.
      const { R } = roll
      scene.add(roll.root)
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(R * 5, R * 5),
        new THREE.ShadowMaterial({ opacity: .115, depthWrite: false, shadowSide: THREE.BackSide }),
      )
      floor.rotation.x = -Math.PI / 2
      floor.receiveShadow = true
      const key = new THREE.DirectionalLight(0xfffbf5, 3.4)
      key.position.set(-2.6 * R, 5 * R, 4.1 * R)
      key.castShadow = true
      key.shadow.mapSize.setScalar(interactive ? 512 : 128)
      key.shadow.bias = -0.0004
      key.shadow.radius = interactive ? 23 : 6
      key.shadow.blurSamples = interactive ? 12 : 6
      Object.assign(key.shadow.camera, { left: -3 * R, right: 3 * R, top: 3 * R, bottom: -3 * R, near: 0.001, far: 12 * R })
      key.shadow.camera.updateProjectionMatrix()
      const rim = new THREE.DirectionalLight(0xeaf2ff, 1.84)
      rim.position.set(2, .4, -2.8)
      // A low light grazing the free end catches the crosswise threads.
      const rake = new THREE.DirectionalLight(0xfff9f0, .29)
      rake.position.set(-1.04, .52, -1)
      scene.add(floor, key, key.target, rim, rake)
      // Soft contact occlusion under the spool and the strip.
      const tex = texture(128, 128, (g) => {
        const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
        gr.addColorStop(0, '#11131bc4')
        gr.addColorStop(.42, '#14152365')
        gr.addColorStop(.8, '#1719250a')
        gr.addColorStop(1, '#07132600')
        g.fillStyle = gr
        g.fillRect(0, 0, 128, 128)
      })
      const shade = new THREE.Mesh(
        new THREE.PlaneGeometry(R * 2.5, 1),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
      )
      shade.rotation.x = -Math.PI / 2
      shade.position.y = 0.00001
      scene.add(shade)
      const pooled = new THREE.Mesh(new THREE.PlaneGeometry(R * 3.3, 1), shade.material)
      pooled.rotation.x = -Math.PI / 2
      pooled.position.set(R * 0.87, 0.000009, -0.002)
      scene.add(pooled)
      const cam = new THREE.PerspectiveCamera(24, width / height, 0.001, 3)
      const target = new THREE.Vector3(R * 0.35, R * 0.88, 0)
      const dist = R * Math.max(6.96, (9 * height) / width)
      const projectedRadius = R * height / (2 * width * dist * Math.hypot(1, .42) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)))
      const enter = interactive && !selection.current.still && cv.closest('.setup-roll, .tape-stage')
      let track = enter ? trackSize(cv, 1, projectedRadius) : { gap: 0, radius: 1 }
      let angle = 0.78,
        down: number | undefined,
        direction = 1,
        phase = enter ? 1 : 0,
        last = performance.now()
      const draw = (now: number) => {
        raf = 0
        const { stock: next, still, units } = selection.current
        const changing = interactive && !sameRoll(next, roll.stock)
        if (phase === 0 && changing && !still) {
          direction = Math.cos(angle) < 0 ? -1 : 1
          track = trackSize(cv, direction, projectedRadius)
        }
        const frame = rollFrame(phase, now - last, changing, still)
        phase = frame.phase
        last = now
        const previous = roll
        if (frame.swap || roll.units !== units) {
          roll = buildRoll(frame.swap ? next : roll.stock, interactive, units)
          scene.remove(previous.root)
          scene.add(roll.root)
        }
        if (!changing && next !== roll.stock) {
          // Repaint the shell, the wound edges and loose strip in the same draw.
          // The physical model, orbit and winding animation are untouched.
          roll.paint(next)
          roll.stock = next
        }
        const scale = R / roll.R
        rake.visible = roll.stock.finish === 'cloth' || roll.stock.finish === 'scrim'
        roll.root.scale.setScalar(scale)
        const { turn, inFrame, shift } = rollTrack(frame.radians, track.gap, track.radius)
        cv.style.translate = shift ? direction * shift + 'px' : ''
        roll.wind(turn)
        const contact = turn * R
        floor.position.x = contact + .3 * R
        const laid = Math.max(0, 1 - turn / stripLength)
        key.position.x = contact - 2.6 * R
        key.target.position.x = contact
        shade.position.x = contact
        shade.scale.y = (roll.stock.width * 1.8 + 0.025) * scale
        pooled.visible = laid > 0 && roll.stock.colorName !== 'Transparent'
        pooled.scale.set(laid, (roll.stock.width * 1.6 + 0.015) * scale, 1)
        pooled.position.x = contact + R * 0.87 * laid
        // Track the spool in depth and let it cross the shot laterally. Even
        // looking straight down the strip, the swap occurs past the edge.
        const sin = Math.sin(angle), cos = Math.cos(angle)
        const halfWidth = roll.stock.width / (2 * roll.R)
        // A low orbit can crop the raised tip. Allow for the tear and fit
        // the nearest corner of the strip against the lower edge of the lens.
        const front = Math.max(0, (stripLength - 0.35 + 0.12 * halfWidth + 0.04) * sin) + halfWidth * Math.abs(cos)
        const edge = 0.98 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))
        const minDist = ((0.88 + 0.42 * front) / edge + front - 0.88 * 0.42) / (1 + 0.42 ** 2)
        const fit = Math.max(1, Math.hypot(1, halfWidth) / 1.24, minDist * R / dist)
        const travel = direction * inFrame * R * fit
        target.set(R * 0.35 + contact - cos * travel, R * 0.88, sin * travel)
        cam.position.set(sin, 0.42, cos).multiplyScalar(dist * fit).add(target)
        cam.lookAt(target)
        if (r.domElement.width !== cv.width || r.domElement.height !== cv.height) r.setSize(cv.width, cv.height, false)
        r.render(scene, cam)
        ctx.clearRect(0, 0, cv.width, cv.height)
        ctx.drawImage(r.domElement, 0, 0)
        if (previous !== roll) previous.dispose()
        if (interactive && (phase > 0 || !sameRoll(next, roll.stock))) raf = requestAnimationFrame(draw)
      }
      const schedule = () => {
        if (raf) return
        last = performance.now()
        raf = requestAnimationFrame(draw)
      }
      const press = (e: PointerEvent) => {
        down = e.clientX
        cv.setPointerCapture(e.pointerId)
      }
      const move = (e: PointerEvent) => {
        if (down === undefined) return
        angle -= (e.clientX - down) * 0.015
        down = e.clientX
        schedule()
      }
      const end = () => {
        down = undefined
      }
      const keyboard = (e: KeyboardEvent) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        angle += e.key === 'ArrowRight' ? 0.32 : -0.32
        schedule()
      }
      draw(performance.now())
      if (interactive) {
        redraw.current = schedule
        cv.onpointerdown = press
        cv.onpointermove = move
        cv.onlostpointercapture = end
        cv.onkeydown = keyboard
      }
      clean = () => {
        redraw.current = null
        cv.onpointerdown = cv.onpointermove = cv.onlostpointercapture = cv.onkeydown = null
        roll.dispose()
        floor.geometry.dispose()
        floor.material.dispose()
        key.shadow.dispose()
        pooled.geometry.dispose()
        shade.geometry.dispose()
        shade.material.dispose()
        tex.dispose()
      }
      if (!interactive) {
        clean()
        clean = undefined
      }
    }
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      io.disconnect()
      raf = requestAnimationFrame(enter)
    })
    io.observe(cv)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
      clean?.()
      releaseRenderer()
    }
  }, [thumbnail, thumbnailUnits, width, height, interactive, language])
  const english = language.startsWith('en-')
  const label = t('Roll of {color} {family} tape, {width}', {
    color: english && stock.modelId ? rollColor(stock).toLowerCase() : rollColor(stock),
    family: english ? stock.family.toLowerCase() : t(stock.family),
    width: displayMeasure(formatTape(stock.width, units)),
  })
  if (fallback) return <RollProfile stock={stock} label={label} width={width} still={still || !interactive} />
  return (
    <canvas
      ref={ref}
      className={'tape-roll ' + className}
      style={{ width, maxWidth: '100%', height: 'auto' }}
      tabIndex={interactive ? 0 : undefined}
      role="img"
      aria-label={label + (interactive ? '. ' + t('Drag or use the arrow keys to rotate.') : '')}
    />
  )
}

// A side elevation for browsers without WebGL. Use the same travel and stock
// handoff as the 3D scene, including when a different roll is picked mid-turn.
function RollProfile({ stock, label, width, still }: { stock: TapeStock; label: string; width: number; still: boolean }) {
  const ref = useRef<SVGSVGElement>(null)
  const radius = 29
  const track = useRef({ gap: 0, radius: 1 })
  const pose = useRef({ stock, phase: 0, radians: 0 })
  const [frame, setFrame] = useState(pose.current)
  useLayoutEffect(() => {
    if (sameRoll(pose.current.stock, stock) && pose.current.phase === 0) {
      pose.current = { ...pose.current, stock }
      return
    }
    if (ref.current && !still && pose.current.phase === 0) track.current = trackSize(ref.current, 1, radius / 120)
    let last = performance.now(), raf = 0
    const draw = (now: number) => {
      const current = pose.current
      const { phase, radians, swap } = rollFrame(current.phase, now - last, !sameRoll(current.stock, stock), still)
      last = now
      pose.current = { stock: swap ? stock : current.stock, phase, radians }
      setFrame(pose.current)
      if (phase > 0 || !sameRoll(pose.current.stock, stock)) raf = requestAnimationFrame(draw)
    }
    draw(last)
    return () => cancelAnimationFrame(raf)
  }, [stock, still])

  const { turn, inFrame, shift } = rollTrack(frame.radians, track.current.gap, track.current.radius)
  const core = radius * frame.stock.coreId / frame.stock.rollOd
  const ink = 'rgb(' + (sameRoll(frame.stock, stock) ? stock : frame.stock).color.join(',') + ')'
  const centre = 38 + radius * inFrame
  const remaining = Math.max(0, stripLength - turn)
  const tip = centre + radius * remaining
  const curl = stripLift(remaining)
  return (
    <svg ref={ref} role="img" aria-label={label} viewBox="0 0 120 80" style={{ width, maxWidth: '100%', overflow: 'hidden', translate: shift ? shift + 'px' : undefined }}>
      <ellipse cx={centre} cy="68" rx="20" ry="2.3" fill="#20324617" />
      {remaining > 0 && <path d={`M${centre} 67 H${tip - 17 * curl} Q${tip - 5 * curl} 67 ${tip} ${67 - 6 * curl}`} stroke={ink} strokeWidth="2" fill="none" />}
      <g transform={`translate(${centre} 38) rotate(${turn * 180 / Math.PI})`}>
        <circle r={radius} fill={ink} stroke="#13223a30" strokeWidth=".5" />
        {[.25, .5, .75].map(t => <circle key={t} r={core + t * (radius - core)} stroke="#13223a33" strokeWidth=".35" fill="none" />)}
        <circle r={core + 1.5} fill="#bc916a" stroke="#d8b997" strokeWidth=".6" />
        <circle cx="1.8" r={core - 1.5} fill="white" />
        <path d={returnMark} fill="#000" transform={`translate(${-core - .55} -1.5) scale(.047)`} />
        <path d={`M0 ${-radius} V${-core - 2}`} stroke="#13223a66" strokeWidth="1.4" />
      </g>
    </svg>
  )
}
