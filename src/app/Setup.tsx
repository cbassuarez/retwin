import { CutSensitivity } from './CutSensitivity'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as m from 'framer-motion/m'
import { referenceAudit } from '../lib/reference'
import type { Placement, RimFrame } from '../lib/preparation'
import { lineLength, profileLines } from '../lib/layout'
import { measure, metres, regionalUnits, totalLength, unitValue } from '../lib/units'
import { INCH, profileById } from '../lib/profiles'
import {
  newSession,
  resetStartTags,
  saveLayout,
  setFloor,
  setStock,
  storageErrorMessage,
  uid,
  type ScanMeta,
  type SessionThing,
} from '../lib/session'
import { stockById, type TapeStock } from '../lib/tape'
import { modelOptions, nominalStock } from '../lib/tapeCatalogue'
import { ChevronLeft, ChevronRight, FolderOpen, Printer, SettingsAdjust } from './icons'
import { useRailMotion, useStepMotion } from './motion'
import { Mitre } from './Mitre'
import { SectionDrawing } from './SectionDrawing'
import { Drawing } from './Drawing'
import { floorContours, scaleByFace, sourceLevel } from '../lib/footprint'
import { TapeControls, TapeDisplay } from './TapeStock'
import { TagSheet } from './TagSheet'
import type { LiveScan } from './ctx'
import type { StepId } from './StepDialog'
import '../styles/setup.css'

type Slice = { cut: number; sourceHeight?: number }
type Edited = { section: Slice; contours: Placement['contours']; frame?: RimFrame }
const standardCut: Slice = { cut: 0.0508 }
type Draft = {
  reference?: boolean; scan: LiveScan; files: File[]; choices: Placement[]
  triangles: (toKey?: number[]) => Float32Array
}
export type OnLayout = (s: SessionThing, step: StepId | null, scan: LiveScan) => Promise<unknown>

function example() {
  // Open-front mock room with a short alcove. Run it through the real OBJ loader.
  const path = [
    [-2, 2.4],
    [-2, 0],
    [2, 0],
    [2, 1.45],
    [1.25, 1.45],
    [1.25, 2.4],
  ]
  const obj = path.flatMap(([x, z]) => ['v ' + x + ' 0 ' + z, 'v ' + x + ' 2.8 ' + z])
  path.slice(1).forEach((_, i) => obj.push('f ' + [1, 3, 4, 2].map((j) => i * 2 + j).join(' ')))
  obj.push('f 3 5 7', 'f 3 7 9', 'f 3 9 1', 'f 1 9 11')
  return new File([obj.join('\n')], 'Example room.obj', { type: 'text/plain' })
}

function layout(draft: Draft, choice: Placement | undefined, stock: TapeStock, manual?: string, section: Slice = standardCut) {
  const profile = manual ?? (choice?.keyFit ? 'rim' : 'wall')
  const s = newSession(profile, draft.scan.meta.name)
  const f = s.features
  setStock(s, stock)
  const meta = { ...draft.scan.meta }
  if (choice && !manual) {
    meta.toKey = [...choice.toKey]
    meta.wallFit = choice.wallFit
    meta.keyFit = choice.keyFit
    if (choice.keyFit?.radius) f.key.properties.scene.shapes[0].size = 2 * choice.keyFit.radius
    meta.section = section
    f.layout.properties.lines = choice.contours.map((pts, i) => ({
      id: uid('s'),
      label: meta.name + ' · ' + (i + 1),
      plane: 'floor',
      pts: structuredClone(pts),
      source: 'twin-section',
      scanId: meta.id,
    }))
  } else f.layout.properties.lines = profileLines(profileById(profile))
  f.twin.properties.scans.push(meta)
  return s
}

const labels = ['Scan', 'Tape', 'Review']
export default function Setup({ onNew, onLayout }: { onNew: (profile: string) => void; onLayout: OnLayout }) {
  const [units] = useState(() => regionalUnits())
  const length = (m: number) => measure(m, units)
  const [page, go] = useState(0)
  const stepMotion = useStepMotion(page, true)
  const railMotion = useRailMotion(page)
  const [draft, setDraft] = useState<Draft>()
  const [which, choose] = useState(0)
  const [stock, pick] = useState(() => stockById('gaffer-black-48'))
  const [custom, setCustom] = useState<TapeStock>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState(false)
  const [height, setHeight] = useState('')
  const [tag, setTag] = useState(() => String(unitValue(.15, units)))
  const [focus, setFocus] = useState(-1)
  const [omit, setOmit] = useState<number[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker>()
  const mounted = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const [edit, revise] = useState<Edited>()
  const [known, setKnown] = useState('')
  const [source, setSource] = useState('')
  const [cut, setCut] = useState(() => String(unitValue(standardCut.cut, units)))
  const [cutError, setCutError] = useState('')
  const [history, remember] = useState<{ edit?: Edited; omit: number[]; focus: number }>()
  const [dragged, dragging] = useState(false)
  const original = draft?.choices[which]
  const choice = useMemo(() => original && edit ? { ...original, ...edit.frame, contours: edit.contours } : original, [original, edit])
  const applied = edit?.section ?? standardCut
  const desired = { sourceHeight: source === '' ? undefined : metres(+source, units), cut: metres(+cut, units) }
  const calibration = choice?.keyFit?.calibration
  const face = original?.face
  const diameter = calibration?.diameter ?? 2 * (choice?.keyFit?.radius ?? 0)
  const audit = draft?.reference && choice?.keyFit && referenceAudit(choice, applied.cut)
  // Compare at the same precision used to restore the fields after Undo.
  const fieldValue = (m?: number) => m == null ? '' : String(unitValue(m, units, 8))
  const differs = (input: string, value?: number) =>
    input === '' ? value != null : value == null || Math.abs(metres(+input, units) - value) > 1e-9
  const pending = differs(known, calibration?.diameter) || differs(cut, applied.cut) || differs(source, applied.sourceHeight)
  function restore(section?: Edited) {
    revise(section)
    setKnown(fieldValue(section?.frame?.keyFit.calibration?.diameter))
    setSource(fieldValue(section?.section.sourceHeight))
    setCut(fieldValue(section?.section.cut ?? standardCut.cut))
    setCutError('')
  }
  function resetReview() {
    restore()
    remember(undefined)
    setFocus(-1)
    setOmit([])
    setHeight('')
    setConfirmed(false)
  }
  const rim = !!choice?.keyFit
  const clearance = rim ? diameter / 2 + stock.width : 18 * INCH
  const suggested = (rim ? Math.max(61, Math.ceil(clearance / INCH + 2)) : 48) * INCH
  const centre = height === '' ? suggested : metres(+height, units)
  // Preserve the precise print size when its inch equivalent is rounded in the input.
  const tagSize = [.05, .15, .3].find(m => unitValue(m, units) === +tag) ?? metres(+tag, units)
  const valid = tagSize >= .05 && tagSize <= .3 && centre > clearance && centre < 500 * INCH
  const job = useMemo(() => {
    if (!draft || !choice) return
    const s = layout(draft, choice, stock, undefined, applied)
    if (valid) {
      setFloor(s, centre)
      resetStartTags(s, tagSize)
    }
    return s
  }, [draft, choice, stock, centre, tagSize, valid, applied])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      worker.current?.terminate()
    }
  }, [])
  useEffect(() => {
    title.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
    document.title = 'retwin · ' + labels[page]
  }, [page])

  async function openReference() {
    setBusy('Opening reference room…')
    try {
      const res = await fetch('./reference-room.glb')
      if (!res.ok) throw Error()
      const file = new File([await res.blob()], 'Reference room.glb', { type: 'model/gltf-binary' })
      if (mounted.current) await read([file], true)
    } catch {
      setError('The reference room could not be opened.')
      setBusy('')
    }
  }

  async function read(selected: File[], reference = false) {
    if (!selected.length || busy) return
    setBusy('Reading the scan on this device…')
    setDraft(undefined)
    choose(0)
    resetReview()
    setError('')
    try {
      // Opening the form needs neither Three nor a file parser.
      const { unpackScan, loadScanFiles, meshSamples, trianglesInFrame } = await import('../lib/loaders')
      if (!mounted.current) return
      const files = await unpackScan(selected)
      if (files.filter((f) => /\.(glb|gltf|obj)$/i.test(f.name)).length !== 1)
        throw new Error('Open one scan at a time. Include its materials and textures.')
      const loaded = await loadScanFiles(files)
      if (!mounted.current) return
      const meta: ScanMeta = {
        name: loaded.name,
        id: uid('scan-'),
        visible: true,
        triangles: loaded.triangles,
        blobs: files.map((f) => ({ id: uid('blob-'), name: f.name, size: f.size, type: f.type })),
      }
      const scan = { meta, object: loaded.object }
      const triangles = (toKey?: number[]) => trianglesInFrame(loaded.object, toKey)
      setDraft({ files, scan, triangles, choices: [] })
      setBusy('Finding the floor and checking the walls…')
      await new Promise((r) => setTimeout(r, 30))
      if (!mounted.current) return
      const pos = triangles()
      const mesh = meshSamples(loaded.object)
      const choices = await new Promise<Placement[]>((resolve, reject) => {
        const w = new Worker(new URL('../worker/prepare.worker.ts', import.meta.url), { type: 'module' })
        worker.current = w
        w.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.placements))
        w.onerror = () => reject(new Error('Analysis stopped. Try a smaller scan or use Advanced settings.'))
        w.postMessage({ pos, mesh }, [pos.buffer, ...(mesh ? [mesh.P.buffer, mesh.N.buffer, mesh.A.buffer, mesh.L.buffer] : [])])
      })
      if (!choices.length)
        throw new Error(
          'No reliable floor outline. Use a room scan that includes the floor and walls, or align this scan manually in Advanced settings.',
        )
      setDraft({ files, scan, triangles, choices, reference })
      go(1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The scan could not be opened.')
    } finally {
      worker.current?.terminate()
      worker.current = undefined
      setBusy('')
    }
  }

  function recut() {
    if (!job || !draft || !choice || !pending) return
    if (cut === '' || !Number.isFinite(desired.cut) || desired.cut < 0 ||
        (desired.sourceHeight != null && !(desired.sourceHeight > 0 && Number.isFinite(desired.sourceHeight)))) {
      setCutError('Enter a positive source height and a cut at or above the floor.')
      return
    }
    let frame: RimFrame | undefined
    if (known !== '' && face) {
      try { frame = scaleByFace(face, metres(+known, units)) }
      catch (e) { setCutError((e as Error).message); return }
    }
    // Always recut from the file. Clearing the diameter restores its native frame.
    const meta = frame ?? original!
    const shopY = -job.features.site.properties.floorToCenter
    const level = sourceLevel({ ...meta, section: desired }, shopY)
    if (level == null) return
    const contours = floorContours(draft.triangles(meta.toKey), level, shopY, desired.cut)
    if (!contours.length) {
      setCutError('No lines cross that height. Try a lower cut or keep the current plan.')
      return
    }
    remember({ edit, omit, focus })
    revise({ section: desired, contours, frame })
    setFocus(-1)
    setOmit([])
    setConfirmed(false)
    setCutError('')
  }

  async function finish(manual?: string) {
    if (!draft || busy) return
    const s = manual ? layout(draft, undefined, stock, manual) : job && structuredClone(job)
    if (!s) return
    if (!manual) {
      const lines = s.features.layout.properties.lines.filter((_, i) => !omit.includes(i))
      // Keep numbering identical in the plan, lines dialog, backups and field sheet.
      lines.forEach((line,i) => { line.label = draft.scan.meta.name + ' · ' + (i + 1) })
      s.features.layout.properties.lines = lines
    }
    setBusy('Saving the layout…')
    setError('')
    try {
      await saveLayout(s, draft.files)
      if (mounted.current) await onLayout(s, manual ? 'twin' : null, { ...draft.scan, meta: s.features.twin.properties.scans[0] })
    } catch (e) {
      setError(storageErrorMessage(e))
    } finally {
      setBusy('')
    }
  }
  function select(s: TapeStock) {
    if (s.family === 'Measured') setCustom(s)
    pick(s)
    setConfirmed(false)
  }

  const manual = (
    <details className="setup-advanced">
      <summary>
        <SettingsAdjust /> Advanced settings
      </summary>
      {page === 0 && <>
        <p>Test the importer with a dimensioned 3D model. The rim is {length(84 * INCH)} across and the room is {unitValue(120 * INCH, units)} × {length(96 * INCH)}.</p>
        <div><button disabled={!!busy} onClick={() => void openReference()}>Check a reference model</button>
          <a href="./reference-room.glb" download>Download GLB</a></div>
      </>}
      {page === 2 && draft && draft.choices.length > 1 && (
        <label>
          Reference in the scan
          <select
            className="field-input"
            value={which}
            onChange={(e) => {
              choose(+e.target.value)
              resetReview()
            }}
          >
            {draft.choices.map((item, i) => (
              <option key={i} value={i}>
                {i + 1} · {item.wallFit ? 'Wall · ' + length(item.wallFit.span) : 'Circular rim · ' + length(2 * (item.keyFit?.radius ?? 0))}
              </option>
            ))}
          </select>
        </label>
      )}
      <p>
        {draft ? 'Open this scan for manual alignment. This starts a new plan.' : 'Choose a key manually, or practise without a scan.'}
      </p>
      <div>
        {['wall', 'rim', 'mba-bezel', ...(draft ? [] : ['tutorial'])].map((id, i) => (
          <button key={id} disabled={!!busy} onClick={() => (draft ? void finish(id) : onNew(id))}>
            {['Straight wall', 'Circular rim', 'MBA preset', 'Practice square'][i]}
          </button>
        ))}
      </div>
    </details>
  )

  const showDrawing = page === 2 && !!job && !!choice
  // Leave every contour visible initially. A short return may be intentional.
  const short = choice?.contours.flatMap((p, i) => lineLength(p) < .3048 && !omit.includes(i) ? [i] : []) ?? []
  return (
    <div className="setup" data-drag={dragged || undefined}
      onDragOver={e => {
        if (page === 0 && e.dataTransfer.types.includes('Files')) { e.preventDefault(); dragging(true) }
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dragging(false) }}
      onDrop={e => {
        e.preventDefault()
        dragging(false)
        if (page === 0) void read(Array.from(e.dataTransfer.files))
      }}>
      <ol className="setup-track">
        {labels.map((l, i) => (
          <li key={l} data-complete={i < page || undefined} aria-current={page === i ? 'step' : undefined}>
            {i === 0 && <m.span aria-hidden className="step-cursor" {...railMotion} />}
            <button disabled={!!busy || i === page || (i > page && !choice)} onClick={() => go(i)}>
              <span className="num">0{i + 1}</span>
              {l}
            </button>
          </li>
        ))}
      </ol>
      <m.div key={page} {...stepMotion} className={'setup-body page-' + page}>
        <section className="setup-copy">
          <h1 tabIndex={-1} ref={title}>
            {['Bring in a scan.', 'Match your tape.', 'Check the plan.'][page]}
          </h1>
          {page === 0 && (
            <>
              <p className="lead">
                Retwin finds a reference in the scan and traces the floor outline. Your files stay on this device.
              </p>
              <input
                hidden
                type="file"
                ref={input}
                multiple
                accept=".obj,.glb,.gltf,.zip,.mtl,.bin,.png,.jpg,.jpeg"
                onChange={(e) => {
                  void read(Array.from(e.currentTarget.files ?? []))
                  e.currentTarget.value = ''
                }}
              />
              <div className="launch-actions">
                <Mitre disabled={!!busy} onClick={() => input.current?.click()}>
                  {draft ? 'Change scan' : 'Open scan'} <FolderOpen />
                </Mitre>
                <Mitre secondary disabled={!!busy} onClick={() => (choice ? go(1) : void read([example()]))}>
                  {choice ? 'Continue' : 'Try an example'} <ChevronRight />
                </Mitre>
              </div>
              <p className="setup-meta">GLB, glTF, OBJ or a ZIP with one GLB · Metres, Y up</p>
              {draft && (
                <p className="setup-name">
                  {draft.scan.meta.name} · {draft.scan.meta.triangles.toLocaleString()} triangles
                </p>
              )}
            </>
          )}
          {page === 1 && (
            <>
              <p className="lead">Choose the model on your roll, then match its width and color.</p>
              <TapeControls stock={stock} custom={custom} units={units} onChange={select} />
              {modelOptions(stock).some(c => c.colorName === 'Transparent' && c.width === nominalStock(stock)?.width) ? (
                <p className="callout" data-tone={stock.colorName === 'Transparent' ? undefined : 'info'}>
                  Clear vinyl works for floor layouts. Choose an opaque color for wall alignment.
                </p>
              ) : !stock.uses.includes('key') && (
                <p className="callout">
                  One roll sets both the wall and floor tape. For reliable alignment, select wide tape that contrasts with the wall.
                </p>
              )}
            </>
          )}
          {page === 2 && job && choice && (
            <>
              <p className="lead">Check the outline at full scale. After saving, choose Place in room to position it on any level floor.</p>
              <details className="section-options" open={!valid || undefined}>
              <summary>Advanced · Printed wall reference</summary>
              <p className="setup-guide">{rim
                  ? 'In the new room, tape a circle measuring ' + length(diameter) + ' across its inside edges.'
                  : 'In the new room, tape a level square measuring ' + length(36 * INCH) + ' across its outside edges. Centre it above the blue wall mark.'}</p>
              <p className="setup-guide">Place tag 0 above the tape and tag 1 to the right. Leave a {length(.05)} gap at each edge.</p>
              <div className="setup-measure">
                <label>
                  Shop floor to centre · {units}
                  <input
                    type="number"
                    step="any"
                    className="field-input num"
                    value={height}
                    placeholder={String(unitValue(suggested, units))}
                    onChange={(e) => {
                      setHeight(e.target.value)
                      setConfirmed(false)
                    }}
                  />
                </label>
                <label>
                  Tag square · {units}
                  <input
                    type="number"
                    step="any"
                    className="field-input num"
                    value={tag}
                    onChange={(e) => {
                      setTag(e.target.value)
                      setConfirmed(false)
                    }}
                  />
                </label>
              </div>
              <p className="setup-meta">{height === '' ? 'Default height ' + length(centre) + '. ' : ''}Measure the printed black square.</p>
              <Mitre secondary disabled={!!busy || !valid} onClick={() => setSheet(true)}>
                <Printer /> Print tags
              </Mitre>
              </details>
              <details className="section-options cut-options" open={pending || undefined} onToggle={e => {
                if (pending && !e.currentTarget.open) e.currentTarget.open = true
              }}>
                <summary>{rim ? 'Scale, floor and cut' : 'Section height'} <span className="num">
                  {rim && (applied.sourceHeight != null ? length(applied.sourceHeight) + ' measured' :
                    length(-choice.keyFit!.floorY!) + ' est.')}
                  {!rim && length(applied.cut)}
                </span></summary>
                {face && <div className="face-size">
                  <label>Known face diameter · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={known} placeholder="Use file scale"
                      onChange={e => { setKnown(e.target.value); setCutError('') }} />
                  </label>
                  <p className="setup-meta">Face edge Ø {length(2 * face.keyFit.radius!)} · Fit residual {length(face.keyFit.rmsM)}.
                    {' '}Only enter a dimension for this exact circular face from a drawing or measurement. This scales the whole model and sets the shop circle.</p>
                </div>}
                <p className="setup-meta">{rim && 'Measure straight down from the original rim centre to its floor. Leave blank to use the scan estimate. '}The cut traces the walls at this height above the source floor.</p>
                <div className="setup-measure">
                  {rim && <label>Source height · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={source}
                      placeholder={String(unitValue(-choice.keyFit!.floorY!, units))} onChange={e => { setSource(e.target.value); setCutError('') }} />
                  </label>}
                  <label>Cut height · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={cut}
                      onChange={e => { setCut(e.target.value); setCutError('') }} />
                  </label>
                </div>
                {pending && <div className="section-apply">
                  <button disabled={!!busy} onClick={recut}>Update outline</button>
                  <button onClick={() => restore(edit)}>Keep current</button>
                </div>}
                {pending && !!omit.length && <p className="setup-meta">Updating the outline starts with all new lines included.</p>}
                {!pending && draft && <CutSensitivity units={units} triangles={draft.triangles} choice={choice} section={applied} omit={omit} />}
                {cutError && <p role="alert">{cutError}</p>}
              </details>
              {history && !pending && <div className="section-revert" role="status">Outline updated.
                <button onClick={() => {
                  restore(history.edit); setOmit(history.omit); setFocus(history.focus)
                  setConfirmed(false); remember(undefined)
                }}>Undo cut</button>
              </div>}
              {!valid && <p role="alert">Keep the full shape above the floor. Use tag sizes from {unitValue(.05, units)} to {length(.3)}.</p>}
              {choice.warning && (
                <div className="setup-warning">
                  <p>{calibration
                    ? 'Face scaled from ' + length(calibration.rawDiameter) + ' to ' + length(diameter) + '. Check another span before taping.'
                    : choice.warning}</p>
                  {(choice.keyFit?.floorSpread ?? 0) > .00635 && <p>
                    Floor heights vary by {length(choice.keyFit!.floorSpread!)} across the middle 80% of nearby surfaces. Check the cut on the model.
                  </p>}
                  <label>
                    <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I checked the
                    dimensions and orientation.
                  </label>
                </div>
              )}
            </>
          )}
          {busy && (
            <p role="status" className="setup-busy">
              {busy}
            </p>
          )}
          {error && (
            <p role="alert" className="callout mt-3" data-tone="bad">
              {error}
            </p>
          )}
          {page !== 1 && !busy && manual}
        </section>
        {page === 0 && (
          <button
            className="drop-scan"
            disabled={!!busy}
            onClick={() => input.current?.click()}
          >
            {choice && draft ? <span className="ready-model">{draft.scan.meta.name} is ready. Continue to match your tape.</span> : <SectionDrawing />}
            <span>
              {busy ? 'Analysing locally…' : dragged ? 'Release to open' : (
                <>
                  <span className="desk-only">Drop a scan here</span>
                  <span className="phone-only">Choose a scan on this device</span>
                </>
              )}
            </span>
          </button>
        )}
        {page === 1 && (
          <figure className="setup-roll">
            <TapeDisplay stock={stock} units={units} onChange={select} />
          </figure>
        )}
        {showDrawing && draft && (
          <figure className="setup-plan">
            <Drawing key={which} compact session={job} scan={draft.scan} focus={focus} excluded={omit} onFocus={setFocus} />
            <figcaption>
              <strong>{job.attributes.name}</strong>
              <span className="num">
                {totalLength(choice.contours.reduce((n, p, i) => n + (omit.includes(i) ? 0 : lineLength(p)), 0), units)} total
              </span>
            </figcaption>
            <p>
              {rim
                ? calibration ? 'Known face Ø ' + length(diameter) + ' · ×' + calibration.scale.toFixed(5) : 'Fitted rim Ø ' + length(choice.keyFit!.radius! * 2)
                : 'Wall span ' + length(choice.wallFit!.span)}{' '}
              · {choice.contours.length - omit.length} {choice.contours.length - omit.length === 1 ? 'line' : 'lines'} · Cut at {length(applied.cut)}
            </p>
            {draft.reference && rim && <section className="model-check" role="status">
              <strong>Reference model · Software check</strong>
              {audit && !omit.length ? <>
                <span className="num">{unitValue(audit.width, units)} × {length(audit.depth)} · Centre {length(audit.height)} above floor</span>
                <span>Largest error across 10 corners and the floor height is {audit.worst < .0001 ? '< ' + length(.0001) : length(audit.worst)}.</span>
              </> : <span>Include both lines and use a cut between 0 and {length(8 * INCH)} to check all corners.</span>}
              <span>Phone and tape placement still need a field check.</span>
            </section>}
            {choice.contours.length > 1 && (
              <section className="inspect-runs">
                <select
                  aria-label="Inspect a line"
                  className="field-input"
                  value={focus}
                  onChange={(e) => setFocus(Number(e.target.value))}
                >
                  <option value={-1}>Inspect individual lines</option>
                  {choice.contours.map((pts, i) => (
                    <option key={i} value={i}>
                      Line {i + 1} · {length(lineLength(pts))}{omit.includes(i) ? ' · excluded' : ''}
                    </option>
                  ))}
                </select>
                {focus >= 0 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!omit.includes(focus)}
                      onChange={(e) => {
                        setConfirmed(false)
                        setOmit(e.target.checked ? omit.filter((i) => i !== focus) : [...omit, focus])
                      }}
                    />{' '}
                    Include in plan
                  </label>
                )}
                {focus < 0 && short.length > 1 && short.length + omit.length < choice.contours.length && (
                  <button onClick={() => { setOmit([...omit, ...short]); setConfirmed(false) }}>
                    Exclude {short.length} under {units === 'in' ? '1 ft' : length(.3048)}
                  </button>
                )}
                {omit.length > 0 && (
                  <button
                    onClick={() => {
                      setOmit([])
                      setConfirmed(false)
                    }}
                  >
                    Restore {omit.length}
                  </button>
                )}
              </section>
            )}
            {choice.contours.length > 1 && (
              <p className="setup-meta" role="status">{omit.length === choice.contours.length ? 'Include at least one line before saving.' :
                focus >= 0 && omit.includes(focus) ? 'The orange line is excluded. Check Include in plan to restore it.' :
                'Tap a line to inspect it. Check for furniture and duplicate edges.'}</p>
            )}
          </figure>
        )}
      </m.div>
      {page > 0 && (
        <div className="setup-bottom">
          <Mitre secondary disabled={!!busy} onClick={() => go(page - 1)}>
            <ChevronLeft /> Back
          </Mitre>
          {page === 2 && (pending || !valid || omit.length === choice?.contours.length || (!!choice?.warning && !confirmed)) ? (
            <Mitre disabled={!!busy} onClick={() => {
              const target = pending ? '.cut-options' : !valid ? '.setup-measure' :
                omit.length === choice?.contours.length ? '.inspect-runs' : '.setup-warning'
              const area = title.current?.closest('.setup-body')?.querySelector<HTMLElement>(target)
              area?.scrollIntoView({ block: 'center' })
              area?.querySelector<HTMLElement>('input,select')?.focus({ preventScroll: true })
            }}>
              {pending ? 'Check cut' : !valid ? 'Check sizes' : omit.length === choice?.contours.length ? 'Choose lines' : 'Check sizes'} <ChevronRight className="advance" />
            </Mitre>
          ) : (
            <Mitre disabled={!!busy} onClick={() => page === 1 ? go(2) : void finish()}>
              {page === 1 ? 'Review plan' : 'Save and open'} <ChevronRight className="advance" />
            </Mitre>
          )}
        </div>
      )}
      {sheet && job && <TagSheet units={units} tags={job.features.tagMap.properties.tags} onClose={() => setSheet(false)} />}
    </div>
  )
}
