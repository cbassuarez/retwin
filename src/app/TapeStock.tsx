// Tape stock picker, lane side picker, key advice and edge verdict, and a 3D product shot of the
// chosen roll. Neutral structure; colour appears only for status and for the tape itself.
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { BandReport } from '../lib/keying'
import type { EdgeRef } from '../lib/scene'
import { EDGE_CHOICES, TAPE_FAMILIES, TAPE_STOCKS, measuredStock, type KeyRecommendation, type LaneSide, type TapeStock } from '../lib/tape'
import { Badge, Button, Field, NumberInput, Segmented } from './ui'
import '../styles/tape.css'

// ---------------------------------------------------------------------------
// Stock picker
// ---------------------------------------------------------------------------

/** Swatch scale: 0.5 CSS px per mm, the same for every row, so widths compare at a glance. */
const SWATCH_PX_PER_M = 500

function css(c: [number, number, number]) {
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

export function TapeSwatch({ stock, length = 44 }: { stock: TapeStock; length?: number }) {
  const h = Math.max(1.5, stock.width * SWATCH_PX_PER_M)
  return (
    <span className="tape-swatch" aria-hidden>
      <span style={{ width: length, height: h, background: css(stock.color) }} />
    </span>
  )
}

/**
 * Stocks grouped by family, each with a to-scale swatch. `custom` is the user's measured stock,
 * listed under "Measured" when present.
 */
export function TapeStockPicker({ value, custom, onChange, filter }: { value: string; custom?: TapeStock; onChange: (s: TapeStock) => void; filter?: (s: TapeStock) => boolean }) {
  const all = useMemo(() => [...TAPE_STOCKS, ...(custom ? [custom] : [])].filter((s) => !filter || filter(s)), [custom, filter])
  return (
    <div className="tape-list" role="radiogroup" aria-label="Tape type">
      {TAPE_FAMILIES.map((fam) => {
        const rows = all.filter((s) => s.family === fam)
        if (!rows.length) return null
        return (
          <div key={fam} className="tape-family">
            <div className="lbl tape-family-name">{fam}</div>
            {rows.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={value === s.id} className="tape-row" onClick={() => onChange(s)} title={s.note}>
                <TapeSwatch stock={s} />
                <span className="tape-row-name">
                  {s.colorName} {s.family === 'Measured' ? 'measured' : s.family.toLowerCase()}
                  <span className="hint tape-row-examples">{s.examples}</span>
                </span>
                <span className="num tape-row-width">{s.label}</span>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Calipered width of the actual roll. Labels are nominal (a "48 mm" roll is often 47.0–47.6 mm);
 * one caliper reading beats any amount of inference.
 */
export function MeasuredTapeInput({ base, units, onUse }: { base: TapeStock; units: 'in' | 'mm'; onUse: (s: TapeStock) => void }) {
  const [w, setW] = useState(base.width)
  useEffect(() => setW(base.width), [base.width])
  const show = units === 'mm' ? w * 1000 : w / 0.0254
  return (
    <div className="tape-measured">
      <Field label="Measured width" unit={units} hint="Measure a strip of tape at three places with a caliper. Enter the mean.">
        <NumberInput value={show} digits={units === 'mm' ? 1 : 3} step={units === 'mm' ? 0.1 : 0.005} min={0} ariaLabel="Measured tape width" onChange={(v) => setW(units === 'mm' ? v / 1000 : v * 0.0254)} />
      </Field>
      <Button size="sm" onClick={() => onUse(measuredStock(w * 1000, { color: base.color, finish: base.finish, name: `${base.colorName} ${base.family.toLowerCase()}, measured` }))} disabled={!(w > 0.001)}>
        Use measured width
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lane side and key edge choices
// ---------------------------------------------------------------------------

export function LaneSidePicker({ value, onChange, closed, hasTowards }: { value: LaneSide; onChange: (s: LaneSide) => void; closed: boolean; hasTowards?: boolean }) {
  const options: { value: LaneSide; label: string; title: string }[] = closed || hasTowards
    ? [
        { value: 'outside', label: 'Outside', title: 'Tape edge on the line, tape outside it' },
        { value: 'center', label: 'Centred', title: 'Tape centred on the line (by eye, least accurate)' },
        { value: 'inside', label: 'Inside', title: 'Tape edge on the line, tape inside it' },
      ]
    : [
        { value: 'left', label: 'Left', title: 'Tape edge on the line, tape to its left' },
        { value: 'center', label: 'Centred', title: 'Tape centred on the line (by eye, least accurate)' },
        { value: 'right', label: 'Right', title: 'Tape edge on the line, tape to its right' },
      ]
  return <Segmented options={options} value={value} onChange={onChange} block ariaLabel="Tape side" />
}

export function KeyEdgePicker({ value, onChange }: { value: EdgeRef; onChange: (e: EdgeRef) => void }) {
  return <Segmented options={EDGE_CHOICES.map((c) => ({ value: c.value, label: c.label, title: c.detail }))} value={value} onChange={onChange} block ariaLabel="Which tape edge is on the mark" />
}

/** The recommendation for how to key, in words. */
export function KeyAdvice({ rec, onApply, applied }: { rec: KeyRecommendation; onApply?: () => void; applied?: boolean }) {
  return (
    <div className="tape-advice">
      <div className="tape-advice-head">
        <Badge tone="info">{rec.style === 'exact' ? 'Exact key' : 'Taped key'}</Badge>
        <span className="tape-advice-title">{rec.headline}</span>
      </div>
      {rec.reasons.length > 0 && (
        <ul className="tape-advice-list">
          {rec.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {rec.warnings.length > 0 && (
        <ul className="tape-advice-list tape-advice-warn">
          {rec.warnings.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {onApply && (
        <Button size="sm" variant={applied ? 'default' : 'primary'} onClick={onApply} disabled={applied}>
          {applied ? 'Applied' : 'Use this'}
        </Button>
      )}
    </div>
  )
}

const EDGE_LABEL: Record<EdgeRef, string> = { inner: 'Tape outside', center: 'Centred', outer: 'Tape inside' }

/**
 * What the engine sees on the key: which tape edge is on the mark (declared vs measured), how wide
 * the tape really is, and, on a mismatch, the one-tap fix.
 */
export function EdgeVerdict({ band, units, onFix }: { band: BandReport; units: 'in' | 'mm'; onFix?: (e: EdgeRef) => void }) {
  const fmtW = (m: number) => (!Number.isFinite(m) ? '—' : units === 'mm' ? (m * 1000).toFixed(1) : (m / 0.0254).toFixed(3))
  if (band.style === 'exact') {
    const tone = band.sizeCheck === 'ok' ? 'ok' : band.sizeCheck === 'no-scale' || !band.sizeCheck ? 'neutral' : 'bad'
    return (
      <div className="tape-verdict">
        <div className="tape-verdict-row">
          <span className="lbl">Exact key size</span>
          <Badge tone={tone}>{band.sizeCheck === 'ok' ? 'Agrees' : band.sizeCheck === 'off-twin' ? 'Not the twin size' : band.sizeCheck === 'off-nominal' ? 'Not the design size' : 'No scale'}</Badge>
        </div>
        <div className="tape-verdict-row">
          <span className="lbl">Measured</span>
          <span className="num">{fmtW(band.measuredSize ?? NaN)} {units}</span>
        </div>
      </div>
    )
  }
  const acc = band.accumulated
  const conf = acc[band.best]
  const settled = band.frames >= 5
  const tone = band.mismatch ? 'bad' : !settled ? 'neutral' : band.best === band.declared ? 'ok' : 'warn'
  return (
    <div className="tape-verdict" data-mismatch={band.mismatch || undefined}>
      <div className="tape-verdict-row">
        <span className="lbl">Edge on the mark</span>
        <Badge tone={tone}>{!settled ? 'In progress' : band.mismatch ? 'Does not agree' : band.best === band.declared ? 'As set' : 'Not certain'}</Badge>
      </div>
      <div className="tape-verdict-grid">
        <span className="lbl">Setting</span>
        <span>{EDGE_LABEL[band.declared]}</span>
        <span className="lbl">Camera sees</span>
        <span>
          {EDGE_LABEL[band.best]} <span className="num tape-dim">{Number.isFinite(conf) ? `${Math.round(conf * 100)}%` : ''}</span>
        </span>
        <span className="lbl">Tape width</span>
        <span className="num">
          {fmtW(band.widthEst)} <span className="tape-dim">± {fmtW(2 * band.widthEstSigma)} {units}</span>
        </span>
        <span className="lbl">Contrast</span>
        <span>{band.contrastSeen === 'unknown' ? '—' : band.contrastSeen === 'darker' ? 'Tape darker than wall' : 'Tape lighter than wall'}</span>
      </div>
      {band.mismatch && (
        <div className="tape-verdict-fix">
          <p className="hint">The camera sees {EDGE_LABEL[band.best].toLowerCase()} the mark, not {EDGE_LABEL[band.declared].toLowerCase()}. Until you correct this, the alignment can be incorrect by up to one tape width.</p>
          {onFix && (
            <Button size="sm" variant="primary" onClick={() => onFix(band.best)}>
              Change to {EDGE_LABEL[band.best].toLowerCase()}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3D roll: a neutral product shot, built procedurally (no downloads)
// ---------------------------------------------------------------------------

/**
 * One WebGL context for every roll preview: each preview owns only a 2D canvas, and the shared
 * renderer draws into it on demand. Released when the last preview unmounts.
 */
const shared: { r: THREE.WebGLRenderer | null; env: THREE.Texture | null; users: number } = { r: null, env: null, users: 0 }

function acquireRenderer() {
  if (!shared.r) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false })
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.NeutralToneMapping
    r.toneMappingExposure = 1.05
    r.shadowMap.enabled = true
    r.shadowMap.type = THREE.PCFSoftShadowMap
    r.setClearColor(0x000000, 0)
    const pm = new THREE.PMREMGenerator(r)
    const room = new RoomEnvironment()
    shared.env = pm.fromScene(room, 0.04).texture
    room.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.() })
    pm.dispose()
    shared.r = r
  }
  shared.users++
  return { r: shared.r, env: shared.env! }
}

function releaseRenderer() {
  shared.users--
  if (shared.users <= 0 && shared.r) {
    shared.env?.dispose()
    shared.r.dispose()
    shared.r.forceContextLoss()
    shared.r = null
    shared.env = null
    shared.users = 0
  }
}

const KRAFT = new THREE.Color().setRGB(0.69, 0.55, 0.39, THREE.SRGBColorSpace)

function finishParams(f: TapeStock['finish']) {
  switch (f) {
    case 'crepe': return { roughness: 0.88, sheen: 0 }
    case 'cloth': return { roughness: 0.72, sheen: 0.25 }
    case 'vinyl': return { roughness: 0.38, sheen: 0 }
    default: return { roughness: 0.3, sheen: 0 }
  }
}

/** Concentric wound-layer texture for the roll's faces (RingGeometry UVs: radius 1 = outer edge). */
function ringTexture(color: [number, number, number], rIn: number, rOut: number, finish: TapeStock['finish']) {
  const N = 512
  const cv = document.createElement('canvas')
  cv.width = cv.height = N
  const g = cv.getContext('2d')!
  const dark = color.map((c) => Math.round(c * 0.84))
  g.fillStyle = `rgb(${dark[0]},${dark[1]},${dark[2]})`
  g.fillRect(0, 0, N, N)
  const c0 = N / 2
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const step = finish === 'crepe' ? 1.6 : 1.2
  for (let r = (rIn / rOut) * c0; r < c0; r += step) {
    const a = 0.03 + 0.07 * rnd()
    g.strokeStyle = rnd() > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a * 0.7})`
    g.lineWidth = 0.8
    g.beginPath()
    g.arc(c0, c0, r, 0, Math.PI * 2)
    g.stroke()
  }
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function buildRoll(stock: TapeStock) {
  const group = new THREE.Group()
  const disposables: { dispose(): void }[] = []
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x)
  const w = Math.max(0.003, stock.width)
  const R = stock.rollOd / 2
  const rCoreIn = stock.coreId / 2
  const wall = stock.coreId > 0.05 ? 0.0035 : 0.0018
  const rCoreOut = rCoreIn + wall
  const tapeColor = new THREE.Color().setRGB(stock.color[0] / 255, stock.color[1] / 255, stock.color[2] / 255, THREE.SRGBColorSpace)
  const fp = finishParams(stock.finish)

  const tapeMat = keep(new THREE.MeshPhysicalMaterial({ color: tapeColor, roughness: fp.roughness, metalness: 0, sheen: fp.sheen, sheenColor: new THREE.Color(1, 1, 1), sheenRoughness: 0.8 }))
  const faceTex = keep(ringTexture(stock.color, rCoreOut, R, stock.finish))
  const faceMat = keep(new THREE.MeshStandardMaterial({ map: faceTex, roughness: Math.min(0.95, fp.roughness + 0.05), metalness: 0 }))
  const kraftMat = keep(new THREE.MeshStandardMaterial({ color: KRAFT, roughness: 0.92, metalness: 0 }))
  const kraftIn = keep(new THREE.MeshStandardMaterial({ color: KRAFT.clone().multiplyScalar(0.8), roughness: 0.95, metalness: 0, side: THREE.BackSide }))

  // Axis along x: cylinders are built along y, then turned.
  const outer = new THREE.Mesh(keep(new THREE.CylinderGeometry(R, R, w, 128, 1, true)), tapeMat)
  outer.rotation.z = Math.PI / 2
  const coreInner = new THREE.Mesh(keep(new THREE.CylinderGeometry(rCoreIn, rCoreIn, w, 96, 1, true)), kraftIn)
  coreInner.rotation.z = Math.PI / 2
  group.add(outer, coreInner)
  for (const s of [1, -1]) {
    const face = new THREE.Mesh(keep(new THREE.RingGeometry(rCoreOut, R, 128, 1)), faceMat)
    face.rotation.y = (s * Math.PI) / 2
    face.position.x = (s * w) / 2
    const coreEnd = new THREE.Mesh(keep(new THREE.RingGeometry(rCoreIn, rCoreOut, 96, 1)), kraftMat)
    coreEnd.rotation.y = (s * Math.PI) / 2
    coreEnd.position.x = (s * w) / 2 + s * 0.00005
    group.add(face, coreEnd)
  }
  group.traverse((o) => { o.castShadow = true; o.receiveShadow = true })
  group.position.y = R

  // A pulled tail lying flat on the table, with a torn end.
  const L = Math.max(0.05, R * 1.15)
  const sh = new THREE.Shape()
  sh.moveTo(-w / 2, 0)
  sh.lineTo(w / 2, 0)
  sh.lineTo(w / 2, L)
  const teeth = Math.max(3, Math.round(w / 0.004))
  for (let i = 1; i <= teeth; i++) {
    const x = w / 2 - (w * i) / teeth
    sh.lineTo(x + w / teeth / 2, L + (i % 2 ? 0.0018 : -0.0012))
    sh.lineTo(x, L + (i % 3 === 0 ? 0.0012 : -0.0006))
  }
  sh.lineTo(-w / 2, 0)
  const tail = new THREE.Mesh(keep(new THREE.ShapeGeometry(sh)), tapeMat)
  tail.rotation.x = Math.PI / 2
  tail.rotation.z = Math.PI / 2
  tail.position.set(0, 0.0003, 0)
  tail.receiveShadow = true
  const tailGroup = new THREE.Group()
  tailGroup.add(tail)
  tailGroup.rotation.y = Math.PI / 2

  const root = new THREE.Group()
  root.add(group, tailGroup)
  return { root, R, w, dispose: () => disposables.forEach((d) => d.dispose()) }
}

/**
 * Product shot of the chosen roll: soft studio light, shadow on a transparent floor, a slow sway
 * unless the user prefers reduced motion (then one still frame).
 */
export function TapeRoll3D({ stock, width = 220, height = 150, className }: { stock: TapeStock; width?: number; height?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx2d = cv.getContext('2d')
    if (!ctx2d) return
    let gl: ReturnType<typeof acquireRenderer>
    try {
      gl = acquireRenderer()
    } catch {
      return // No WebGL: the swatch elsewhere still shows the stock.
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(height * dpr)
    const scene = new THREE.Scene()
    scene.environment = gl.env
    const roll = buildRoll(stock)
    scene.add(roll.root)
    const size = Math.max(roll.R * 2, roll.w)
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(size * 8, size * 8), new THREE.ShadowMaterial({ opacity: 0.16 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(-size * 1.2, size * 3, size * 2)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.radius = 6
    key.shadow.bias = -0.0004
    const sc = key.shadow.camera as THREE.OrthographicCamera
    sc.left = sc.bottom = -size * 1.5
    sc.right = sc.top = size * 1.5
    sc.near = 0.01
    sc.far = size * 10
    scene.add(key, new THREE.HemisphereLight(0xffffff, 0xd9dcdf, 0.45))
    const cam = new THREE.PerspectiveCamera(28, width / height, 0.005, 5)
    const dist = size * 2.6
    const target = new THREE.Vector3(0, roll.R * 0.8, size * 0.15)
    const place = (a: number) => {
      cam.position.set(Math.sin(a) * dist, dist * 0.42 + roll.R * 0.5, Math.cos(a) * dist)
      cam.lookAt(target)
    }
    const draw = () => {
      const r = gl.r
      r.setPixelRatio(1)
      r.setSize(cv.width, cv.height, false)
      r.render(scene, cam)
      ctx2d.clearRect(0, 0, cv.width, cv.height)
      ctx2d.drawImage(r.domElement, 0, 0)
    }
    const base = 0.75
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    place(base)
    draw()
    let raf = 0
    let visible = true
    let last = 0
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting })
    io.observe(cv)
    if (!still) {
      const t0 = performance.now()
      const tick = (t: number) => {
        raf = requestAnimationFrame(tick)
        if (!visible || document.hidden || t - last < 33) return
        last = t
        place(base + 0.32 * Math.sin(((t - t0) / 9000) * Math.PI * 2))
        draw()
      }
      raf = requestAnimationFrame(tick)
    }
    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
      roll.dispose()
      floor.geometry.dispose()
      ;(floor.material as THREE.Material).dispose()
      key.shadow.map?.dispose()
      releaseRenderer()
    }
  }, [stock, width, height])
  return <canvas ref={ref} className={`tape-roll ${className ?? ''}`} style={{ width, height }} role="img" aria-label={`${stock.name}, ${stock.label} roll`} />
}
