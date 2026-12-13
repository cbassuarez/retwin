import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Matrix4, Box3, Vector3, type Group } from 'three'
import { Upload, X } from 'lucide-react'
import { displayMeasure, t } from '../i18n'
import { store, type ScanMeta, type SessionThing } from '../lib/session'
import { regionalUnits, unitValue } from '../lib/units'
import { roomGuide } from '../lib/roomGuide'
import { GuideIcon } from './GuideIcon'
import { Mitre } from './Mitre'
import { useReducedMotion } from './motion'
import { sourceNotice } from './sourceNotice'
import { Turntable } from './turntable'
import { Dialog } from './ui'
import '../styles/phoneCode.css'
import '../styles/tapeGate.css'
import '../styles/modelPicker.css'

type Props = { sessions: SessionThing[]; recent?: SessionThing; onChoose: (layout: SessionThing) => void; onClose: () => void }
type Size = { width: number; depth: number; height: number }
type Preview = Size | 'none'

// Previews read the stored files again. Leave very large scans as an icon:
// a phone must not hold several of them only to draw a list.
const previewLimit = 80e6
const upload = 'upload'

function sourceScan(layout: SessionThing) {
  const scans = layout.features.twin.properties.scans
  return scans.find(m => m.visible && m.blobs.length) ?? scans.find(m => m.blobs.length)
}

// A preview needs a frame. A placed scan uses its own; an unplaced one stands
// on its lowest point, as in the point cloud preview. Nothing here is saved.
function displayFrame(meta: ScanMeta, object: Group, floorToCenter: number): { meta: ScanMeta; floorY: number } {
  if (meta.toKey?.length === 16) return { meta, floorY: -floorToCenter }
  const bounds = new Box3().setFromObject(object), center = bounds.getCenter(new Vector3())
  const toKey = new Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z).transpose().toArray()
  return { meta: { ...meta, toKey }, floorY: 0 }
}

// A layout sent to a phone carries its plan, not its scan files. Draw the tape
// lines instead: floor lines from above, wall lines from the front. The same
// drawing shows while a scan loads, and when a scan has no preview.
type PlanArt = { paths: string; width: number; depth: number }
function planArt(layout: SessionThing): PlanArt | undefined {
  const lines = layout.features.layout.properties.lines.filter(l => l.pts.length >= 2)
  const floor = lines.some(l => l.plane === 'floor')
  const flat = lines.filter(l => (l.plane === 'floor') === floor).map(l => l.pts.map(([x, y, z]) => [x, floor ? z : -y]))
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const line of flat) for (const [u, v] of line) {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return
    left = Math.min(left, u); right = Math.max(right, u); top = Math.min(top, v); bottom = Math.max(bottom, v)
  }
  if (!Number.isFinite(left)) return
  const width = right - left, depth = bottom - top
  const scale = Math.min(88 / Math.max(width, 1e-3), 61.6 / Math.max(depth, 1e-3))
  const x = (u: number) => (50 + (u - (left + right) / 2) * scale).toFixed(2)
  const y = (v: number) => (35 + (v - (top + bottom) / 2) * scale).toFixed(2)
  return { paths: flat.map(line => line.map(([u, v], i) => (i ? 'L' : 'M') + x(u) + ' ' + y(v)).join('')).join(''), width, depth }
}

async function loadPreview(layout: SessionThing, turntable: Turntable): Promise<Preview> {
  const meta = sourceScan(layout)
  if (!meta || meta.blobs.reduce((sum, b) => sum + b.size, 0) > previewLimit) return 'none'
  const files: File[] = []
  for (const b of meta.blobs) {
    const blob = await store.getBlob(b.id)
    if (blob) files.push(new File([blob], b.name, { type: b.type }))
  }
  if (!files.length) return 'none'
  const { loadScanFiles } = await import('../lib/loaders')
  const loaded = await loadScanFiles(files)
  if (loaded.name === 'Example exhibit') await (await import('../lib/exampleExhibit')).restoreExhibit(files, loaded.object)
  const frame = displayFrame(meta, loaded.object, layout.features.site.properties.floorToCenter)
  return turntable.add(layout.thingId, loaded.object, frame.meta, frame.floorY) ?? 'none'
}

function Tile({ layout, preview, turntable, selected, onSelect }: {
  layout: SessionThing; preview?: Preview; turntable?: Turntable; selected: boolean; onSelect: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current
    if (!target || !turntable || !preview || preview === 'none') return
    turntable.attach(target, layout.thingId)
    return () => turntable.detach(target)
  }, [turntable, preview, layout.thingId])
  const plan = useMemo(() => planArt(layout), [layout])
  const units = layout.attributes.units ?? regionalUnits()
  const digits = 0
  const dimensions = preview && preview !== 'none' ? [preview.width, preview.depth, preview.height]
    : plan && preview === 'none' ? [plan.width, plan.depth] : []
  const size = dimensions.length ? displayMeasure(dimensions.map(m => unitValue(m, units, digits)).join(' × ') + ' ' + units) : ''
  const notice = sourceNotice(layout)
  return <button type="button" className="model-tile" aria-pressed={selected} aria-busy={preview === undefined} onClick={onSelect}>
    <span className="model-art">
      {preview && preview !== 'none' ? <canvas ref={canvas} width={360} height={252} aria-hidden />
        : plan ? <svg className="model-plan" viewBox="0 0 100 70" aria-hidden><path d={plan.paths} /></svg>
        : <GuideIcon name={sourceScan(layout) ? 'model' : 'layout'} />}
    </span>
    <strong><bdi>{layout.attributes.name || t('Untitled layout')}</bdi></strong>
    <span className="model-meta">
      <span className="num">{size}</span>
      {notice && <span className="badge badge-warn" title={notice}>{t('Preview only')}</span>}
    </span>
  </button>
}

export default function ModelPicker({ sessions, recent, onChoose, onClose }: Props) {
  const id = useId()
  const reduce = useReducedMotion()
  const still = useRef(reduce)
  still.current = reduce
  const layouts = useMemo(() => {
    const list = sessions.map(s => recent && s.thingId === recent.thingId ? recent : s)
    if (recent && !list.some(s => s.thingId === recent.thingId)) list.unshift(recent)
    return list.filter(s => s.attributes.handoff?.kind !== 'report')
  }, [sessions, recent])
  const [chosen, choose] = useState(() => recent && layouts.some(s => s.thingId === recent.thingId) ? recent.thingId : layouts[0]?.thingId ?? upload)
  const [turntable, setTurntable] = useState<Turntable>()
  const [previews, setPreviews] = useState<Record<string, Preview>>({})

  useEffect(() => {
    let live = true
    let table: Turntable
    try { table = new Turntable(() => still.current) }
    catch { setPreviews(Object.fromEntries(layouts.map(s => [s.thingId, 'none' as const]))); return }
    setTurntable(table)
    // One file at a time, the chosen layout first.
    const order = [...layouts].sort((a, b) => Number(b.thingId === chosen) - Number(a.thingId === chosen))
    void (async () => {
      for (const layout of order) {
        let preview: Preview = 'none'
        try { preview = await loadPreview(layout, table) } catch { /* Keep the icon. The workspace reports file errors. */ }
        if (!live) return
        setPreviews(all => ({ ...all, [layout.thingId]: preview }))
      }
    })()
    return () => { live = false; table.dispose() }
    // The list is read once when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const layout = layouts.find(s => s.thingId === chosen)
  function next() {
    if (layout) { onChoose(layout); return }
    onClose()
    location.hash = 'start'
  }
  return createPortal(<Dialog className="tape-gate model-gate" labelledBy={id} onClose={onClose}>
    <header><h2 id={id} data-autofocus tabIndex={-1}>{t('Choose your model.')}</h2>
      <button type="button" aria-label={t('Close')} onClick={onClose}><X /></button>
    </header>
    <div className="model-grid" role="group" aria-label={t('Models')}>
      <button type="button" className="model-tile model-upload" aria-pressed={chosen === upload} onClick={() => choose(upload)}>
        <span className="model-art"><Upload aria-hidden /></span>
        <strong>{t('Upload a 3D file')}</strong>
        <span className="model-meta">{t('GLB, glTF, OBJ or ZIP')}</span>
      </button>
      {layouts.map(s => <Tile key={s.thingId} layout={s} preview={previews[s.thingId]} turntable={turntable}
        selected={s.thingId === chosen} onSelect={() => choose(s.thingId)} />)}
    </div>
    {/* A layout with floor lines goes on to tape. Any other opens at its next setup step. */}
    <footer><Mitre onClick={next}>{!layout ? t('Choose a file') : roomGuide(layout) ? t('Choose tape') : t('Open layout')}</Mitre></footer>
  </Dialog>, document.body)
}
