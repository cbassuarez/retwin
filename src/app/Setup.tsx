import { t, locale, formatNumber, displayMeasure } from '../i18n'
import { recordRoom, type RoomOutline } from '../lib/roomDrawing'
import { useFloorPlanTools } from '../lib/proFeatures'
import { canUsePro, openPro } from '../lib/pro'
import { slotAllows, takeSlot } from '../lib/freeSlot'
import { PhoneCode } from './PhoneCode'
import { ScanWarning } from './ScanWarning'
import { exampleRoomFile } from '../lib/exampleRoom'
import { CutSensitivity } from './CutSensitivity'
import { FloorCheck } from './FloorCheck'
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { referenceAudit } from '../lib/reference'
import type { Placement, RimFrame } from '../lib/preparation'
import { lineLength, profileLines } from '../lib/layout'
import { measure, metres, regionalUnits, totalLength, unitValue } from '../lib/units'
import { INCH, profileById } from '../lib/profiles'
import {
  newSession,
  resetStartTags,
  saveLayout,
  store,
  setFloor,
  setStock,
  storageErrorMessage,
  uid,
  type ScanMeta,
  type SessionThing,
} from '../lib/session'
import type { LaneSide, TapeStock } from '../lib/tape'
import { modelOptions, nominalStock } from '../lib/tapeCatalogue'
import { ArrowLeft, ArrowRight, FolderOpen } from 'lucide-react'
import { Printer, SettingsAdjust } from './icons'
import { useBrowserLayoutEffect } from './motion'
import { PageTurn, setupMounted } from './PageTurn'
import { Mitre } from './Mitre'
import { SectionDrawing } from './SectionDrawing'
import { Drawing } from './Drawing'
import { scaleByFace } from '../lib/footprint'
import { floorVariation, recutSource } from '../lib/cutSensitivity'
import { scaleSection } from '../lib/scaleSection'
import { addReading, scaleConflict, scaleDisagreement, scaleNotice } from '../lib/sourceScale'
import { ExtraDistance } from './ExtraDistance'
import { TapeControls, TapeDisplay } from './TapeStock'
import { TagSheet } from './TagSheet'
import type { LiveScan } from './ctx'
import type { StepId } from './StepPage'
import { lastRoll, rememberRoll } from '../lib/label'
import { normalizeSourceFiles } from '../lib/sourceFile'
import { compareSources, comparisonNeedsReview, limit, type SourceComparison } from '../lib/sourceReview'
import { dimensionWarning, retainsCorners, sourceWarning, suggestTriangle, type SourceDimensions } from '../lib/sourceDimensions'
import { ComparisonGaps, ScaleReceipt, SourceCheck } from './SourceCheck'
import { EdgeTools } from './EdgeTools'
import '../styles/setup.css'
import '../styles/spatial.css'
const DirectCamera=lazy(()=>import('./RoomGuide').then(m=>({default:m.DirectCamera})))
const StudioPreview=lazy(()=>import('./CameraPreview').then(m=>({default:m.StudioPreview})))
const CloudPreview = lazy(() => import('./CameraPreview').then(m => ({ default: m.CloudPreview })))
const SpatialTwin=lazy(()=>import('./SpatialTwin'))

type Slice = { cut: number; sourceHeight?: number }
type Edited = { section: Slice; contours: Placement['contours']; frame?: RimFrame }
const standardCut: Slice = { cut: 0.0508 }
type Draft = {
  reference?: boolean; example?: boolean; scan: LiveScan; files: File[]; choices: Placement[]
  triangles: (toKey?: number[]) => Float32Array
}
export type OnLayout = (s: SessionThing, step: StepId | null, scan: LiveScan) => Promise<unknown>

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

const labels = ['Import', 'Tape', 'Camera']
export default function Setup({ onNew, onLayout }: { onNew: (profile: string) => void; onLayout: OnLayout }) {
  const language = locale()
  const [units] = useState(() => regionalUnits())
  const length = (m: number) => displayMeasure(measure(m, units))
  const [page, go] = useState(0)
  useBrowserLayoutEffect(setupMounted, [])
  const [phone,setPhone] = useState(()=>matchMedia('(pointer: coarse), (max-width: 760px)').matches)
  useEffect(()=>{
    const device=matchMedia('(pointer: coarse), (max-width: 760px)')
    const resized=()=>setPhone(device.matches)
    device.addEventListener('change',resized)
    return ()=>device.removeEventListener('change',resized)
  },[])
  const [draft, setDraft] = useState<Draft>()
  const [simulate,setSimulate]=useState(false)
  const [cloud, setCloud] = useState<LiveScan>()
  const [which, choose] = useState(0)
  const [stock, pick] = useState(lastRoll)
  const [custom, setCustom] = useState<TapeStock | undefined>(() => stock.family === 'Measured' ? stock : undefined)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState(false)
  const [height, setHeight] = useState('')
  const [cameraHeight, setCameraHeight] = useState<number>()
  const [tag, setTag] = useState(() => String(unitValue(.15, units)))
  const [focus, setFocus] = useState(-1)
  const [omit, setOmit] = useState<number[]>([])
  const [contact,trace]=useState(false)
  const [adjustments,setSides]=useState<Record<number,LaneSide>>({})
  const [paired,pair]=useState<SourceComparison>()
  const [deliberate,decide]=useState(false)
  const [technical,inspect]=useState(false)
  // The 2D drawing is a Pro floor plan tool. A WebGL failure still falls back to it.
  const floorTools=useFloorPlanTools()
  const [metric,trustUnits]=useState(false)
  const second=useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker>()
  const mounted = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const [edit, revise] = useState<Edited>()
  const [corrected, correct] = useState<ReturnType<typeof scaleSection>>()
  const [failedScale, rejectScale] = useState<SourceDimensions>()
  const [known, setKnown] = useState('')
  const [source, setSource] = useState('')
  const [cut, setCut] = useState(() => String(unitValue(standardCut.cut, units)))
  const [cutError, setCutError] = useState('')
  const [history, remember] = useState<{ edit?: Edited; omit: number[]; focus: number }>()
  const [dragged, dragging] = useState(false)
  const original = draft?.choices[which]
  const review=edit?undefined:original?.source
  const unscaled = useMemo(() => original && edit ? { ...original, source:undefined, ...edit.frame, contours: edit.contours }
    : contact && original?.source?.contact ? {...original,contours:original.source.contact} : original, [original,edit,contact])
  const choice = corrected ?? unscaled
  const alternatives = original?.source?.alternatives
  const unresolved=!!alternatives?.length && !deliberate
  const scaleUnknown=!!original?.source?.unitless && !metric && !choice?.keyFit?.calibration
  const uncertain=Array.from(new Set([...(review?.unstable??[]),...(paired?.different??[])]))
  const missingFloor=!!original?.source?.floorMissing
  const spread = choice ? floorVariation(choice) : 0
  const warn=missingFloor||original?.source?.floorUncertain||spread>limit||!!uncertain.length||comparisonNeedsReview(paired) || !!edit && !!original?.source?.unstable.length
  // A measurement belongs to these exact section vertices. Recutting, changing
  // references or omitting lines must never relabel old measurements.
  // An inferred contact at the base of a wall is at a different height.
  // Keep the measurement drawing on the actual slice even in Trace the base.
  const measuredSection = edit?.contours ?? original?.contours
  const checkedLines = useMemo(() => measuredSection?.filter((_,i) => !omit.includes(i)) ?? [], [measuredSection, omit])
  const suggestedCheck = useMemo<SourceDimensions | undefined>(() => {
    const points = suggestTriangle(checkedLines)
    if (points) return { points, measured: [null,null,null] }
  }, [checkedLines])
  const [reading, setReading] = useState<{section: typeof measuredSection; value: SourceDimensions; invalid: boolean}>()
  const corners = reading?.value.points
  const retained = useMemo(() => corners && retainsCorners(measuredSection, reading?.section, checkedLines, corners),
    [measuredSection, reading?.section, checkedLines, corners])
  const check = retained && reading ? reading.value : suggestedCheck
  const entered = !corrected && reading && (reading.invalid || reading.value.measured.some(m => m != null))
  const evidence = entered && retained ? reading.value : undefined
  // Never assign a distance to replacement points. Keep the warning until
  // the original corners return or the user checks the new section.
  const recheck = !!entered && !retained
  const dimensionNote = recheck ? 'The original floor or edges need a separate check. Preview only.' : dimensionWarning(evidence)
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
  const canScale = !busy && !pending && !unresolved && !scaleUnknown && !missingFloor &&
    !corrected && !calibration && !contact && !paired
  function adjustScale() {
    if (!canScale || !draft || !unscaled || !evidence) return
    // Always intersect the original mesh at the physical height. Neither
    // the transform nor user edits change if the new cut is ambiguous.
    try {
      const next = scaleSection(unscaled, applied.cut, evidence, draft.triangles, applied.sourceHeight)
      if (next) {
        rejectScale(undefined)
        correct(next)
        return
      }
    } catch { /* Keep the original model and show the recovery action below. */ }
    rejectScale(evidence)
  }
  function restore(section?: Edited) {
    correct(undefined)
    rejectScale(undefined)
    revise(section)
    setKnown(fieldValue(section?.frame?.keyFit.calibration?.diameter))
    setSource(fieldValue(section?.section.sourceHeight))
    setCut(fieldValue(section?.section.cut ?? standardCut.cut))
    setCutError('')
  }
  function resetReview() {
    trace(false);setSides({});pair(undefined);decide(false);trustUnits(false)
    restore()
    remember(undefined)
    setFocus(-1)
    setOmit([])
    setCameraHeight(undefined)
    setHeight('')

  }
  const rim = !!choice?.keyFit
  const clearance = rim ? diameter / 2 + stock.width : 18 * INCH
  const suggested = (rim ? Math.max(61, Math.ceil(clearance / INCH + 2)) : 48) * INCH
  const center = height === '' ? cameraHeight ?? suggested : metres(+height, units)
  // Preserve the precise print size when its inch equivalent is rounded in the input.
  const tagSize = [.05, .15, .3].find(m => unitValue(m, units) === +tag) ?? metres(+tag, units)
  const valid = tagSize >= .05 && tagSize <= .3 && center > clearance && center < 500 * INCH
  const job = useMemo(() => {
    if (!draft || !choice) return
    const s = layout(draft, choice, stock, undefined, applied)
    if (valid) {
      setFloor(s, center)
      resetStartTags(s, tagSize)
    }
    const meta=s.features.twin.properties.scans[0]
    if (corrected) {
      meta.sourceScale = corrected.sourceScale
      meta.reviewNote = scaleNotice
    }
    if(contact && meta.section)meta.section={...meta.section,contact:true}
    s.features.layout.properties.lines.forEach((l,i)=>{if(adjustments[i])l.lane={side:adjustments[i]}})
    if(warn || !corrected && (contact || edit || original?.source?.unitless)) {
      meta.reviewNote=missingFloor?'Source floor missing. Preview only.':
        warn?'The original floor or edges need a separate check. Preview only.':
        contact?'Includes inferred floor contacts. Check these edges before taping.':
        'Check the source scale and floor independently before taping.'
    }
    if (corrected && scaleConflict(corrected.sourceScale)) meta.reviewNote = scaleDisagreement
    return s
  }, [draft, choice, stock, center, tagSize, valid, applied,adjustments,contact,missingFloor,warn,edit,original,corrected])
  useEffect(() => {
    mounted.current = true
    // A reader can choose the same local demo as the button below. Consume
    // the flag once, leaving the user's language and normal #start intact.
    const url = new URL(location.href)
    if (url.hash === '#start' && url.searchParams.get('example') === 'room') {
      url.searchParams.delete('example')
      window.history.replaceState(window.history.state, '', url)
      void read([exampleRoomFile()], false, false, true)
    }
    return () => {
      mounted.current = false
      worker.current?.terminate()
    }
  }, [])
  useBrowserLayoutEffect(() => {
    title.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
    document.title = 'retwin · ' + t(labels[page])
  }, [page, language])

  async function tryExhibit() {
    if (busy) return
    setBusy('Preparing camera…')
    setError('')
    try {
      const exhibit = await (await import('../lib/exampleExhibit')).exampleExhibit()
      if (!mounted.current) return
      resetReview()
      setReading(undefined)
      choose(0)
      inspect(false)
      setDraft(exhibit)
      go(phone ? 1 : 2)
      setSimulate(!phone)
    } catch {
      setError('Preview unavailable on this device.')
    } finally { if (mounted.current) setBusy('') }
  }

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

  async function read(selected: File[], reference = false, compare = false, example=false) {
    if (!selected.length || busy) return
    // Without Pro, where Pro is sold: one new scan each 30 days (freeSlot.ts).
    // Examples, the reference room and a floor comparison never count.
    if (!compare && !reference && !example && !canUsePro() && !slotAllows(undefined)) {
      openPro('scan')
      return
    }
    setBusy('Reading the scan on this device…')
    if(!compare){setDraft(undefined);setReading(undefined);choose(0);resetReview();inspect(false)}
    setError('')
    try {
      // Opening the form needs neither Three nor a file parser.
      const { unpackScan, loadScanFiles, meshSamples, trianglesInFrame, oneScan } = await import('../lib/loaders')
      if (!mounted.current) return
      const files = await normalizeSourceFiles(await unpackScan(selected))
      const obj=files.find(f=>/\.obj$/i.test(f.name))
      const header=await obj?.slice(0,8192).text()
      if (!oneScan(files))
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
      // Point-only captures have no floor section. Keep the original data
      // in memory for a visual preview, outside the saved tape workflow.
      if (!loaded.triangles && loaded.points) {
        if (compare) throw Error('A floor comparison requires a mesh. Open this point scan separately to preview it.')
        setCloud(scan)
        return
      }
      const triangles = (toKey?: number[]) => trianglesInFrame(loaded.object, toKey)
      if(!compare)setDraft({ files, scan, triangles, choices: [], reference, example })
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
        w.postMessage({ pos, mesh, header, format:obj&&!example?"obj":undefined }, [pos.buffer, ...(mesh ? [mesh.P.buffer, mesh.N.buffer, mesh.A.buffer, mesh.L.buffer] : [])])
      })
      if(compare && choice){
        const results=choices.map(c=>compareSources(choice,c)).filter(r=>r.aligned).sort((a,b)=>b.agreement-a.agreement)
        pair(results[0]??{aligned:false,agreement:0,different:[],other:[]})
        return
      }
      if (!choices.length)
        throw new Error(
          'No reliable floor outline. Use a room scan that includes the floor and walls, or align this scan manually in Advanced settings.',
        )
      setDraft({ files, scan, triangles, choices, reference, example })
      go(2)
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
    const contours = recutSource({ ...original!, ...meta }, desired, shopY, draft.triangles)
    if (!contours.length) {
      setCutError('No lines cross that height. Try a lower cut or keep the current plan.')
      return
    }
    remember({ edit, omit, focus })
    trace(false);setSides({});pair(undefined)
    revise({ section: desired, contours, frame })
    setFocus(-1)
    setOmit([])

    setCutError('')
  }

  // The camera, transfer and workspace must use exactly the same filtered
  // geometry, including any user exclusions. Never give an edited copy the
  // blob or write identity of a snapshot that may already be saved.
  const prepared=useMemo(()=>{
    if (!job || !draft || pending || unresolved || scaleUnknown || !valid) return
    const s=structuredClone(job)
    const lines=s.features.layout.properties.lines.filter((_,i)=>!omit.includes(i))
    if (!lines.length) return
    lines.forEach((line,i)=>{line.label=draft.scan.meta.name+' · '+(i+1)})
    s.features.layout.properties.lines=lines
    const scan = s.features.twin.properties.scans[0]
    if (recheck && !missingFloor) scan.reviewNote = 'The original floor or edges need a separate check. Preview only.'
    if (evidence) {
      scan.sourceDimensions = structuredClone(evidence)
      scan.reviewNote = sourceWarning(evidence, scan.reviewNote)
    }
    s.thingId=s.policyId=uid('retwin:')
    for (const blob of s.features.twin.properties.scans[0].blobs) blob.id=uid('blob-')
    return s
  },[job,draft,pending,unresolved,scaleUnknown,valid,omit,evidence,recheck,missingFloor])
  const [placed,setPlaced]=useState<{prepared:SessionThing; saved:SessionThing}>()
  const ready = placed && placed.prepared===prepared ? placed.saved : prepared
  const launch=useRef<SessionThing>()
  const captured=useRef<{prepared:SessionThing;saved:SessionThing}>()
  const [sending,setSending]=useState<SessionThing>()
  const saving=useRef(new WeakMap<SessionThing,Promise<void>>())
  function keep(s: SessionThing, files: File[]) {
    const previous=saving.current.get(s)
    if (previous) return previous
    rememberRoll(stock)
    if (!draft?.example && !draft?.reference && !canUsePro()) takeSlot(s.thingId)
    const task=saveLayout(s,files).catch(error=>{
      saving.current.delete(s)
      throw error
    })
    saving.current.set(s,task)
    return task
  }
  function openingCamera(){
    if(!ready||!draft)return
    launch.current=ready
    // Keep user activation for WebXR / Quick Look. Saving must not delay launch.
    void keep(ready,draft.files).catch(e=>{ if(mounted.current)setError(storageErrorMessage(e)) })
  }
  async function saveRoom(room:RoomOutline) {
    const opened=launch.current
    if(!opened||!prepared||!draft)return
    setBusy('Saving the layout…')
    try {
      // Wait for openingCamera's atomic blob write. A live roll change may
      // have prepared a fresh draft, but this is still the same saved job.
      await keep(opened,draft.files)
      const next=structuredClone(opened)
      if(ready!==opened)setStock(next,stock)
      recordRoom(next,room)
      await store.saveSession(next,opened)
      saving.current.set(next,Promise.resolve())
      captured.current={prepared,saved:next}
      if(mounted.current)setPlaced({prepared,saved:next})
    } catch(e) {
      if(mounted.current)setError(storageErrorMessage(e))
      throw e
    }
    finally {if(mounted.current)setBusy('')}
  }
  async function beforeModels() {
    // A simulation can be opened before openingCamera saves its draft. A
    // tracked exit can also have just saved a newer room/roll snapshot, before
    // React has rendered that state. Never replace it with stale prepared data.
    const saved=captured.current
    const current=saved && saved.prepared===prepared?saved.saved:ready
    if(!current||!draft)throw Error(t('Wait for the current save to finish.'))
    await keep(current,draft.files)
  }
  async function finish(manual?: string, send=false) {
    if (!draft || busy) return
    const s=manual?layout(draft,undefined,stock,manual):ready
    if (!s) return
    setBusy('Saving the layout…')
    setError('')
    try {
      await keep(s,draft.files)
      if (!mounted.current) return
      if (send) {
        setSending(s)
        return
      }
      await onLayout(s,manual?'twin':null,{...draft.scan,meta:s.features.twin.properties.scans[0]})
    } catch(e) { setError(storageErrorMessage(e)) }
    finally { setBusy('') }
  }
  function select(s: TapeStock) {
    setCameraHeight(undefined)
    if (s.family === 'Measured') setCustom(s)
    pick(s)
  }
  function cameraRoll(s: TapeStock) {
    // A rim's suggested height normally follows the tape width. Keep the
    // exact reference height for a model already in the camera.
    if (rim && !height) setCameraHeight(center)
    if (s.family === 'Measured') setCustom(s)
    pick(s)
    rememberRoll(s)
  }

  function chooseReference(index:number) {
    if(busy||pending)return
    if(which!==index){choose(index);resetReview()}
    decide(true)
  }
  function changeContact() { trace(!contact);pair(undefined);setFocus(review?.contactRuns[0]??-1) }
  function nextConcern(){
    const candidates=uncertain.length?uncertain:review?.secondary??[]
    setFocus(candidates[(candidates.indexOf(focus)+1)%candidates.length]??-1)
    const scene = title.current?.closest('.setup-body')?.querySelector('.sp-scene')
    if (scene && scene.getBoundingClientRect().top < 0) scene.scrollIntoView({block:'nearest'})
  }
  const manual = (
    <details className="setup-advanced">
      <summary>
        <SettingsAdjust /> {t('Advanced settings')}
      </summary>
      {page === 0 && <>
        <p>{t('Test the importer with a dimensioned 3D model. The rim is {rim} across and the room is {width} × {depth}.', {rim: length(84 * INCH), width: formatNumber(unitValue(120 * INCH, units)), depth: length(96 * INCH)})}</p>
        <div><button disabled={!!busy} onClick={() => void openReference()}>{t('Check a reference model')}</button>
          <a href="./reference-room.glb" download>{t('Download GLB')}</a></div>
      </>}
      {page===2&&<div>{(floorTools||technical)&&<button onClick={()=>inspect(!technical)}>{technical?t('Show twin'):t('Floor plan')}</button>}
        {original?.source?.unitless&&<label><input type="checkbox" checked={metric} onChange={e=>trustUnits(e.target.checked)}/> {t('I know this OBJ was exported in meters')}</label>}
      </div>}
      {page === 2 && draft && draft.choices.length > 1 && (
        <label>
          {t('Reference in the scan')}
          <select
            className="field-input"
            value={which}
            onChange={(e) => {
              chooseReference(+e.target.value)
            }}
          >
            {draft.choices.map((item, i) => (
              <option key={i} value={i}>
                {i + 1} · {item.wallFit ? t('Wall') + ' · ' + length(item.wallFit.span) : t('Circular rim') + ' · ' + length(2 * (item.keyFit?.radius ?? 0))}
              </option>
            ))}
          </select>
        </label>
      )}
      <p>
        {draft ? t('Open this scan for manual alignment. This starts a new plan.') : t('Choose a key manually, or practice without a scan.')}
      </p>
      <div>
        {['wall', 'rim', 'mba-bezel', ...(draft ? [] : ['tutorial'])].map((id, i) => (
          <button key={id} disabled={!!busy} onClick={() => (draft ? void finish(id) : onNew(id))}>
            {[t('Straight wall'), t('Circular rim'), t('MBA preset'), t('Practice square')][i]}
          </button>
        ))}
      </div>
    </details>
  )

  // Only built-in files have localized display names. Leave imported names and project identifiers intact.
  const scanName = draft?.example && draft.scan.meta.name === 'Example exhibit' ? t('Example exhibit') : draft?.example ? t('Example room') : draft?.reference ? t('Reference room') : draft?.scan.meta.name ?? ''
  const showDrawing = page === 2 && !!job && !!choice
  // Leave every contour visible initially. A short return may be intentional.
  const short = choice?.contours.flatMap((p, i) => lineLength(p) < .3048 && !omit.includes(i) ? [i] : []) ?? []
  return (
    <PageTurn scope="setup" scene={page === 0 ? 'import' : page === 1 ? 'tape' : technical ? 'drawing' : 'twin'}>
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
      <div className="setup-track sp-file" aria-live="polite">
        {page>0&&draft?<><span>{scanName}</span>
          <button disabled={!!busy} onClick={()=>go(0)}>{t('Change scan')}</button></>:<span>{t('Import')}</span>}
      </div>
      <div key={page} className={'setup-body page-' + page}>
        <section className="setup-copy">
          <h1 tabIndex={-1} ref={title}>
            {[t('Bring in a scan.'), t('Match your tape.'), unresolved?t('Which edge?'):phone?t('See it at full scale.'):t('Take it to the room.')][page]}
          </h1>
          {page === 0 && (
            <>
              <p className="lead">
                {t('Retwin finds the floor and traces the edges you can tape. Your files stay on this device.')}
              </p>
              <input
                hidden
                type="file"
                ref={input}
                multiple
                accept=".obj,.glb,.gltf,.zip,.mtl,.bin,.png,.jpg,.jpeg,.ply,.splat"
                onChange={(e) => {
                  void read(Array.from(e.currentTarget.files ?? []))
                  e.currentTarget.value = ''
                }}
              />
              <div className="launch-actions">
                <Mitre endIcon={<FolderOpen aria-hidden />} disabled={!!busy} onClick={() => { if (canUsePro() || slotAllows(undefined)) input.current?.click(); else openPro('scan') }}>
                  {draft ? t('Change scan') : t('Open scan')}
                </Mitre>
                <Mitre secondary disabled={!!busy} onClick={() => (choice ? go(2) : void tryExhibit())}>
                  {choice ? t('Show twin') : t('Try an example')} <ArrowRight aria-hidden />
                </Mitre>
              </div>
              <p className="setup-meta">{t('GLB, glTF, OBJ or a ZIP with one GLB')}<br />{t('Preview point clouds and splats in PLY or SPLAT files.')}</p>
              {draft && (
                <p className="setup-name">
                  {scanName}
                </p>
              )}
            </>
          )}
          {page === 1 && (
            <>
              <p className="lead">{t('Choose the model on your roll, then match its width and color.')}</p>
              {!valid && <p role="alert">{t('Check sizes')}</p>}
              <TapeControls scan stock={stock} custom={custom} units={units} onChange={select} />
              {modelOptions(stock).some(c => c.colorName === 'Transparent' && c.width === nominalStock(stock)?.width) ? (
                <p className="callout" data-tone={stock.colorName === 'Transparent' ? undefined : 'info'}>
                  {t('Clear vinyl works for floor layouts. Choose an opaque color for wall alignment.')}
                </p>
              ) : !stock.uses.includes('key') && (
                <p className="callout">
                  {t('One roll sets both the wall and floor tape. For reliable alignment, select wide tape that contrasts with the wall.')}
                </p>
              )}
            </>
          )}
          {page === 2 && job && choice && (
            <>
              <div className="sp-review">
                <p className="lead">{unresolved?t('Tap the edge to follow. Blue shows the current choice.'):t('Tap a line to adjust the tape.')}</p>
                {!!alternatives?.length && <div className="sp-choices">
                  {[which,...alternatives].sort((a,b)=>a-b).map((i)=>{
                    const item=draft!.choices[i]
                    const name=item.wallFit?t('Wall'):item.edge==='face'?t('Outer face'):t('Rim')
                    return <button key={i} aria-pressed={i===which} disabled={!!busy} onClick={()=>chooseReference(i)}>
                      {name} {i===which?(unresolved?t('· Use this'):t('· Selected')):''}</button>
                  })}
                </div>}
                {scaleUnknown&&<p className="sp-notice" role="alert">{t('This OBJ has no scale. Use a model with units or confirm meters in Advanced settings.')}</p>}
                {(warn||paired)&&<ScanWarning warning={warn} edges={uncertain} focus={focus}
                  inspect={uncertain.length===1 && focus===uncertain[0] ? ()=>setFocus(-1) : nextConcern}
                  spread={spread > limit ? length(spread) : undefined}
                  message={missingFloor?t('The source floor is missing. Include the wall and floor in another scan.'):
                    paired&&!paired.aligned?t('No common reference found. Try another view of this same space.'):
                    paired&&(paired.floorDifference??0)>limit?t('These scans disagree on the floor. Capture the base from another angle.'):
                    paired?.different.length?t('The two scans differ. Check the highlighted edges against the original room.'):
                    uncertain.length===1?t('The amber line moves as the floor height changes.'):
                    uncertain.length?t('The amber lines move as the floor height changes.'):
                    paired?.other.length?t('The other scan includes different edges. Check the original twin.'):
                    warn?t('The original floor or edges need a separate check. Preview only.'):t('The visible edges agree across the scans. This does not verify scale.')}>
                  {paired?.aligned && <ComparisonGaps comparison={paired} units={units} />}
                </ScanWarning>}
                {draft && !scaleUnknown && !unresolved && !missingFloor && !pending && !contact &&
                  (spread > limit || original?.source?.floorUncertain) &&
                  <FloorCheck choice={choice} triangles={draft.triangles} section={applied} units={units} />}
                {focus>=0&&<EdgeTools side={adjustments[focus]} excluded={omit.includes(focus)}
                  onClose={()=>setFocus(-1)} onEdge={side=>setSides({...adjustments,[focus]:side})}
                  toggle={()=>setOmit(omit.includes(focus)?omit.filter(i=>i!==focus):[...omit,focus])}/>}
                <div className="sp-links">
                  {!phone&&ready&&draft&&<button type="button" onClick={()=>setSimulate(true)} disabled={!!busy}>{t('Preview placement')}</button>}
                  {!corrected && !!review?.contactRuns.length&&<button aria-pressed={contact} onClick={changeContact} disabled={!!busy}>{contact?t('Restore section'):t('Trace the base')}</button>}
                  {!!review?.secondary.length&&!uncertain.length&&<button onClick={nextConcern}>{t('Inspect loose objects')}</button>}
                  {!!omit.length&&<button onClick={()=>setOmit([])}>{t('Restore hidden tape')}</button>}
                  {!edit&&!corrected&&<button disabled={!!busy} onClick={()=>second.current?.click()}>{t('Compare another scan')}</button>}
                  {paired&&<button onClick={()=>pair(undefined)}>{t('Clear comparison')}</button>}
                  <input type="file" accept=".glb,.gltf,.obj,.zip,.bin,.jpg,.png,.mtl" multiple hidden ref={second}
                    onChange={e=>{void read(Array.from(e.target.files??[]),false,true);e.target.value=''}}/>
                </div>
                {corrected ? <div className="source-scale">
                  <p role="status" className="sp-notice">{t(scaleConflict(corrected.sourceScale) ? scaleDisagreement : scaleNotice)}</p>
                  <ScaleReceipt scale={corrected.sourceScale} units={units} />
                  {unscaled && <ExtraDistance key={omit.join(',')} before={unscaled.contours} lines={corrected.contours}
                    omit={omit} scale={corrected.sourceScale} units={units}
                    onCompare={extra => correct({ ...corrected, sourceScale: addReading(corrected.sourceScale, extra) })} />}
                  <button type="button" className="sp-link" onClick={() => correct(undefined)}>{t('Restore file scale')}</button>
                </div> : check && <SourceCheck lines={checkedLines} units={units} data={check} cut={applied.cut}
                  adjust={canScale ? adjustScale : undefined} rejected={failedScale === check}
                  onChange={(value,invalid) => setReading({section:measuredSection,value,invalid})} />}
                {dimensionNote && <p role="status" className="sp-notice source-caution">{t(dimensionNote)}</p>}
                {contact&&<p role="status">{t('Showing inferred base edges where nearby surfaces support them. Check before taping.')}</p>}
                {draft?.reference && !technical && <p className="sp-check">{t('Reference room')} · {audit&&!omit.length&&!contact&&audit.worst<.0001?t('Matches the drawing at the sampled corners.'):t('Open the drawing to inspect changes.')}</p>}
              </div>
              <details className="sp-detail" open={pending || !valid || undefined}>
              <summary>{t('Measurements and printed references')}</summary>
              <details className="section-options" open={!valid || undefined}>
              <summary>{t('Advanced · Printed wall reference')}</summary>
              <p className="setup-guide">{rim
                  ? t('In the new room, tape a circle measuring {size} across its inside edges.', {size: length(diameter)})
                  : t('In the new room, tape a level square measuring {size} across its outside edges. Center it above the blue wall mark.', {size: length(36 * INCH)})}</p>
              <p className="setup-guide">{t('Place tag 0 above the tape and tag 1 to the right. Leave a {gap} gap at each edge.', {gap: length(.05)})}</p>
              <div className="setup-measure">
                <label>
                  {t('Shop floor to center')} · {units}
                  <input
                    type="number"
                    step="any"
                    className="field-input num"
                    value={height}
                    placeholder={String(unitValue(suggested, units))}
                    onChange={(e) => {
                      setCameraHeight(undefined)
                      setHeight(e.target.value)

                    }}
                  />
                </label>
                <label>
                  {t('Tag square')} · {units}
                  <input
                    type="number"
                    step="any"
                    className="field-input num"
                    value={tag}
                    onChange={(e) => {
                      setTag(e.target.value)

                    }}
                  />
                </label>
              </div>
              <p className="setup-meta">{height === '' ? t('Default height {height}.', {height: length(center)}) + ' ' : ''}{t('Measure the printed black square.')}</p>
              <Mitre secondary disabled={!!busy || !valid} onClick={() => setSheet(true)}>
                <Printer /> {t('Print tags')}
              </Mitre>
              </details>
              <details className="section-options cut-options" open={pending || undefined} onToggle={e => {
                if (pending && !e.currentTarget.open) e.currentTarget.open = true
              }}>
                <summary>{rim ? t('Scale, floor and cut') : t('Section height')} <span className="num">
                  {rim && (applied.sourceHeight != null ? t('{length} measured', {length: length(applied.sourceHeight)}) :
                    t('{length} est.', {length: length(-choice.keyFit!.floorY!)}))}
                  {!rim && length(applied.cut)}
                </span></summary>
                {corrected ? <p className="setup-meta">{t('Restore file scale before changing the section.')}</p> : <>
                {face && <div className="face-size">
                  <label>{t('Known face diameter')} · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={known} placeholder={t('Use file scale')}
                      onChange={e => { setKnown(e.target.value); setCutError('') }} />
                  </label>
                  <p className="setup-meta">{t('Face edge Ø {diameter} · Fit residual {residual}.', {diameter: length(2 * face.keyFit.radius!), residual: length(face.keyFit.rmsM)})}
                    {' '}{t('Only enter a dimension for this exact circular face from a drawing or measurement. This scales the whole model and sets the shop circle.')}</p>
                </div>}
                <p className="setup-meta">{rim && t('Measure straight down from the original rim center to its floor. Leave blank to use the scan estimate.') + ' '}{t('The cut traces the walls at this height above the source floor.')}</p>
                <div className="setup-measure">
                  {rim && <label>{t('Source height')} · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={source}
                      placeholder={String(unitValue(-choice.keyFit!.floorY!, units))} onChange={e => { setSource(e.target.value); setCutError('') }} />
                  </label>}
                  <label>{t('Cut height')} · {units}
                    <input type="number" min="0" step="any" className="field-input num" value={cut}
                      onChange={e => { setCut(e.target.value); setCutError('') }} />
                  </label>
                </div>
                </>}
                {pending && <div className="section-apply">
                  <button className="crepe crepe-primary" disabled={!!busy} onClick={recut}>{t('Update outline')}</button>
                  <button onClick={() => restore(edit)}>{t('Keep current')}</button>
                </div>}
                {pending && !!omit.length && <p className="setup-meta">{t('Updating the outline starts with all new lines included.')}</p>}
                {!pending && draft && <CutSensitivity units={units} triangles={draft.triangles} choice={choice} section={applied} omit={omit} />}
                {cutError && <p role="alert">{t(cutError)}</p>}
              </details>
              {history && !pending && !corrected && <div className="section-revert" role="status">{t('Outline updated.')}
                <button onClick={() => {
                  restore(history.edit); setOmit(history.omit); setFocus(history.focus)
              ; remember(undefined)
                }}>{t('Undo cut')}</button>
              </div>}
              {!valid && <p role="alert">{t('Keep the full shape above the floor. Use tag sizes from {min} to {max}.', {min: formatNumber(unitValue(.05, units)), max: length(.3)})}</p>}
              {choice.warning && (
                <div className="setup-warning">
                  <p>{calibration
                    ? t('Face scaled from {raw} to {size}. Check another span before taping.', {raw: length(calibration.rawDiameter), size: length(diameter)})
                    : choice.warning.match(/.*?\.(?=\s|$)|.+$/g)?.map(sentence => t(sentence.trim())).join(' ')}</p>
                </div>
              )}
              </details>
            </>
          )}
          {busy && (
            <p role="status" className="setup-busy">
              {t(busy)}
            </p>
          )}
          {error && (
            <p role="alert" className="callout mt-3" data-tone="bad">
              {t(error)}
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
            {choice && draft ? <span className="ready-model">{t('{name} is ready.',{name:scanName})}</span> : <SectionDrawing />}
            <span>
              {busy ? t('Analyzing locally…') : dragged ? t('Release to open') : (
                <>
                  <span className="desk-only">{t('Drop a scan here')}</span>
                  <span className="phone-only">{t('Choose a scan on this device')}</span>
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
        {showDrawing && draft && !technical && (
          <div className="sp-scene">
            <Suspense fallback={<p className="sp-fallback">{t('Opening twin…')}</p>}>
              <SpatialTwin session={job} scan={draft.scan} choices={draft.choices} selected={which}
                onChoose={chooseReference} focus={focus} onFocus={setFocus} excluded={omit} watch={uncertain}
                onEdge={focus>=0&&!omit.includes(focus)?side=>setSides({...adjustments,[focus]:side}):undefined}
                onFallback={()=>inspect(true)}/>
            </Suspense>
          </div>
        )}
        {showDrawing && draft && technical && (
          <figure className="setup-plan">
            <Drawing key={which} compact session={job} scan={draft.scan} focus={focus} excluded={omit} onFocus={setFocus} />
            <figcaption>
              <strong>{job.attributes.name}</strong>
              <span className="num">
                {t('{length} total', {length: displayMeasure(totalLength(choice.contours.reduce((n, p, i) => n + (omit.includes(i) ? 0 : lineLength(p)), 0), units))})}
              </span>
            </figcaption>
            <p>
              {rim
                ? calibration ? t('Known face Ø') + ' ' + length(diameter) + ' · ×' + formatNumber(calibration.scale, 5) : t('Fitted rim Ø') + ' ' + length(choice.keyFit!.radius! * 2)
                : t('Wall span') + ' ' + length(choice.wallFit!.span * (corrected?.sourceScale.factor ?? 1))}{' '}
              · {choice.contours.length - omit.length} {t(choice.contours.length - omit.length === 1 ? 'line' : 'lines')} · {t('Cut at {height}', {height: length(applied.cut)})}
            </p>
            {draft.reference && rim && <section className="model-check" role="status">
              <strong>{t('Reference model · Software check')}</strong>
              {audit && !omit.length ? <>
                <span className="num">{formatNumber(unitValue(audit.width, units))} × {length(audit.depth)} · {t('Center {height} above floor', {height: length(audit.height)})}</span>
                <span>{t('Largest error across 10 corners and the floor height is {error}.', {error: audit.worst < .0001 ? '< ' + length(.0001) : length(audit.worst)})}</span>
              </> : <span>{t('Include both lines and use a cut between 0 and {height} to check all corners.', {height: length(8 * INCH)})}</span>}
              <span>{t('Phone and tape placement still need a field check.')}</span>
            </section>}
            {choice.contours.length > 1 && (
              <section className="inspect-runs">
                <select
                  aria-label={t('Inspect a line')}
                  className="field-input"
                  value={focus}
                  onChange={(e) => setFocus(Number(e.target.value))}
                >
                  <option value={-1}>{t('Inspect individual lines')}</option>
                  {choice.contours.map((pts, i) => (
                    <option key={i} value={i}>
                      {t('Line {number}', {number: i + 1})} · {length(lineLength(pts))}{omit.includes(i) ? ' · ' + t('excluded') : ''}
                    </option>
                  ))}
                </select>
                {focus >= 0 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!omit.includes(focus)}
                      onChange={(e) => {

                        setOmit(e.target.checked ? omit.filter((i) => i !== focus) : [...omit, focus])
                      }}
                    />{' '}
                    {t('Include in plan')}
                  </label>
                )}
                {focus < 0 && short.length > 1 && short.length + omit.length < choice.contours.length && (
                  <button onClick={() => { setOmit([...omit, ...short]) }}>
                    {t('Exclude {count} under {length}', {count: short.length, length: units === 'in' ? '1 ft' : length(.3048)})}
                  </button>
                )}
                {omit.length > 0 && (
                  <button
                    onClick={() => {
                      setOmit([])

                    }}
                  >
                    {t('Restore {count}', {count: omit.length})}
                  </button>
                )}
              </section>
            )}
            {choice.contours.length > 1 && (
              <p className="setup-meta" role="status">{omit.length === choice.contours.length ? t('Include at least one line before saving.') :
                focus >= 0 && omit.includes(focus) ? t('The orange line is excluded. Check Include in plan to restore it.') :
                t('Tap a line to inspect it. Check for furniture and duplicate edges.')}</p>
            )}
          </figure>
        )}
      </div>
      {page > 0 && (
        <div className="setup-bottom">
          {page===1?<Mitre secondary disabled={!!busy} onClick={()=>go(2)}><ArrowLeft aria-hidden /> {t('Back')}</Mitre>:
            <button className="sp-workspace" disabled={!ready||!!busy} onClick={()=>void finish()}>{t('Open workspace')}</button>}
          {ready?.features.twin.properties.scans[0]?.reviewNote?.endsWith('Preview only.') &&
            <span role="status" className="setup-preview-only">{t('Preview only')}</span>}
          {page === 2 && (pending || !valid || omit.length === choice?.contours.length || scaleUnknown || unresolved) ? (
            <Mitre disabled={!!busy} onClick={() => {
              const target = pending ? '.cut-options' : !valid ? '.setup-measure' :
                omit.length === choice?.contours.length ? '.sp-links' : scaleUnknown ? '.setup-advanced' : '.sp-choices'
              const area = title.current?.closest('.setup-body')?.querySelector<HTMLElement>(target)
              if (area instanceof HTMLDetailsElement) area.open=true
              area?.scrollIntoView({ block: 'center' })
              area?.querySelector<HTMLElement>('input,select,button')?.focus({ preventScroll: true })
            }}>
              {pending ? t('Check cut') : !valid ? t('Check sizes') : omit.length === choice?.contours.length ? t('Restore tape') : scaleUnknown?t('Check scale'):t('Choose edge')}
            </Mitre>
          ) : (
            page===2 ? <Mitre disabled={!!busy||!ready} onClick={()=>phone?go(1):void finish(undefined,true)}>{phone?t('Choose tape'):t('Send to phone')}</Mitre> :
            phone && ready && draft ? <Suspense fallback={<span role="status">{t('Preparing camera…')}</span>}>
              <DirectCamera session={ready} scan={draft.scan} onLaunch={openingCamera} onRoom={saveRoom} beforeModels={beforeModels} disabled={!!busy} tapeReady onStock={cameraRoll}/>
            </Suspense> :
            <Mitre disabled={!!busy||!ready} onClick={()=>void finish(undefined,true)}>{phone?t('Open camera'):t('Send to phone')}</Mitre>
          )}
        </div>
      )}
      {sending && <PhoneCode session={sending} onClose={()=>setSending(undefined)} />}
      {cloud && <Suspense fallback={<span role="status">{t('Preparing camera…')}</span>}>
        <CloudPreview scan={cloud} onClose={() => setCloud(undefined)} />
      </Suspense>}
      {simulate && draft && ready && <Suspense fallback={<p role="status">{t('Preparing camera…')}</p>}>
        <StudioPreview onLaunch={openingCamera} onRoom={saveRoom} beforeModels={beforeModels} session={ready} scan={draft.scan} onStock={cameraRoll} onClose={()=>setSimulate(false)} />
      </Suspense>}
      {sheet && job && <TagSheet units={units} tags={job.features.tagMap.properties.tags} onClose={() => setSheet(false)} />}
    </div>
    </PageTurn>
  )
}
