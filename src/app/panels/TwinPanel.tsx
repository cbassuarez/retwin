import { displayMeasure, formatNumber, locale, t } from '../../i18n'
import { Cut, FolderOpen, ReflectHorizontal, Search, Touch1, TrashCan } from '../icons'
import { lazy, Suspense, useRef, useState } from 'react'
import * as THREE from 'three'
import { belongsTo, canPrepare, floorContours, sourceLevel, wallDatum } from '../../lib/footprint'
import { loadScanFiles, unpackScan, meshSamples, trianglesInFrame, oneScan } from '../../lib/loaders'
import { v3, type Vec3 } from '../../lib/linalg'
import { storageErrorMessage, uid, type ScanMeta } from '../../lib/session'
import { datumFromCircle, floorFromTriangles, massSideOf, type CircleFit } from '../../lib/twinfit'
import { measure } from '../../lib/units'
import type { TwinWorkerIn, TwinWorkerOut } from '../../worker/twin.worker'
import { fromM, toM, type AppCtx, type LiveScan, type Proposal } from '../ctx'
import { ScanPicker } from '../ScanPicker'
import { Badge, Button, Field, fmtLen, Lamp, NumberInput, Section } from '../ui'
import { alignmentFloorNote } from './alignmentFloor'

const CloudPreview = lazy(() => import('../CameraPreview').then(m => ({ default: m.CloudPreview })))

/** Row-major 4x4 from a datum (key = R * native + t). */
export function datumMatrix(R: number[], t: Vec3): number[] {
  return [R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1]
}

export function toThreeMatrix(rowMajor: number[]) {
  return new THREE.Matrix4().set(...(rowMajor as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]))
}

/** Which side of the feature plane holds more of the scan (the side it was scanned from). */
function massSide(object: THREE.Object3D, center: Vec3, normal: Vec3) {
  return massSideOf(meshSamples(object, 60_000), center, normal)
}

/** Below this, the scan is about as much on one side of the wall as the other (a scan of the wall face). */
const SIDE_UNSURE = 0.3

// Readings refer to the old section. A new cut, scale or alignment can
// change the endpoints even if the same scan and labels are retained.
function invalidateSectionMeasurements(scan: ScanMeta) {
  if (!scan.sourceDimensions) return
  delete scan.sourceDimensions
  scan.reviewNote ??= 'The original floor or edges need a separate check. Preview only.'
}

function clearAlignmentChecks(scan: ScanMeta) {
  invalidateSectionMeasurements(scan)
  if (!scan.sourceScale) return
  delete scan.sourceScale
  scan.reviewNote = 'The original floor or edges need a separate check. Preview only.'
}

function confirmRealignment(scan: ScanMeta, existing: boolean, message: string) {
  if (scan.sourceScale) return confirm(t('Aligning again will remove the A–B scale correction and the current outline. Continue?'))
  return !existing || confirm(message)
}

function displayLength(...args: Parameters<typeof fmtLen>) {
  return displayMeasure(fmtLen(...args))
}

function proposalNote(feature: Proposal) {
  if (feature.id.startsWith('manual-') && feature.circle) {
    return t('{count} points on the rim, over {degrees}°', { count: feature.edgePoints.length, degrees: feature.circle.coverageDeg.toFixed(0) })
  }
  const match = /^([\d.]+)% from expected size, (\d+)% of the rim found$/.exec(feature.note)
  return match ? t('{error}% from expected size, {support}% of the rim found', { error: displayMeasure(match[1]), support: match[2] }) : feature.note
}

export function TwinPanel({ ctx }: { ctx: AppCtx }) {
  const { session, units, patch, scans, setScans, profile } = ctx
  const fileRef = useRef<HTMLInputElement>(null)
  const [cloud, setCloud] = useState<LiveScan>()
  const [loading, setLoading] = useState<string | null>(null)
  const [sectionH, setSectionH] = useState(session.features.twin.properties.scans[0]?.section?.cut ?? 0.0508) // metres above the floor (2 in)
  const [result, setResult] = useState('')
  const metas = session.features.twin.properties.scans

  const useWall = profile.id === 'wall'
  const diameter = ctx.scene.shapes.find((sh) => sh.key && sh.kind === 'circle')?.size
  const priors = profile.priors.map((p) => p.kind === 'circle' ? { ...p, expected: diameter } : p)
  const updateScan = (id: string, fn: (s: LiveScan) => LiveScan) => setScans((all) => all.map((s) => (s.meta.id === id ? fn(s) : s)))
  const patchMeta = (id: string, fn: (m: ScanMeta) => void) =>
    patch((d) => {
      const m = d.features.twin.properties.scans.find((x) => x.id === id)
      if (m) fn(m)
    })

  const onFiles = async (list: FileList | null) => {
    if (!list || !list.length) return
    setResult('')
    let files: File[]
    try { files=await unpackScan(Array.from(list)) }
    catch(e){setLoading(e instanceof Error?e.message:t('Cannot open this archive.'));return}
    if (!oneScan(files)) {
      setLoading(t('Choose one scan with all of its files. To add another scan, select Load a scan again.'))
      return
    }
    const total = files.reduce((s, f) => s + f.size, 0)
    const big = total > 40e6
    const progress = t(files.length === 1 ? 'Wait. The app reads {count} file ({size} MB).' : 'Wait. The app reads {count} files ({size} MB).',
      { count: files.length, size: formatNumber(total / 1e6, 1) })
    setLoading(big ? progress + ' ' + t('A large scan takes more time on a phone.') : progress)
    let loaded: Awaited<ReturnType<typeof loadScanFiles>>
    try {
      loaded = await loadScanFiles(files)
    } catch (e) {
      const msg = e instanceof Error ? t(e.message) : String(e)
      const problem = t('The app cannot load the scan: {error}', { error: msg }) + '.'
      setLoading(big && !files.some(f => /\.(ply|splat)$/i.test(f.name)) ? problem + ' ' + t('The scan is too large for a phone. Reduce it to less than 300k triangles. Export it as a .glb. Then load it again.') : problem)
      return
    }
    try {
      const id = uid('scan-')
      const blobs = files.map(f => ({id:uid('blob-'), name:f.name, size:f.size, type:f.type}))
      const meta: ScanMeta = { id, name: loaded.name, blobs, triangles: Math.round(loaded.triangles), visible: true }
      if (!loaded.triangles && loaded.points) {
        setLoading(null)
        setCloud({ meta, object: loaded.object })
        return
      }
      await ctx.commit(d => {
        if (d.thingId !== session.thingId) throw Error(t('Open the original project to add this scan.'))
        d.features.twin.properties.scans.push(meta)
      }, files.map((file,i)=>({id:blobs[i].id,file})))
      setScans((all) => [...all, { meta, object: loaded.object }])
      setLoading(loaded.triangles > 600_000 ? t('The scan has {count}k triangles. This is large for a phone. If the overlay is slow, reduce the scan and load a .glb.', { count: Math.round(loaded.triangles / 1000) }) : null)
      if (useWall) setPicking({ meta, object: loaded.object })
      else void propose({ meta, object: loaded.object })
    } catch (e) {
      setLoading(t('The app cannot load the scan: {error}', { error: e instanceof Error ? e.message : String(e) }))
    }
  }

  const propose = async (scan: LiveScan) => {
    updateScan(scan.meta.id, (s) => ({ ...s, busy: 'Wait. The app examines the scan.', error: undefined }))
    await new Promise((r) => setTimeout(r, 30))
    const samples = meshSamples(scan.object)
    const vertices = trianglesInFrame(scan.object, new THREE.Matrix4())
    const w = new Worker(new URL('../../worker/twin.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (ev: MessageEvent<TwinWorkerOut>) => {
      const m = ev.data
      if (m.type === 'progress') updateScan(scan.meta.id, (s) => ({ ...s, busy: m.message }))
      if (m.type === 'error') { updateScan(scan.meta.id, (s) => ({ ...s, busy: undefined, error: m.message })); w.terminate() }
      if (m.type === 'proposals') {
        updateScan(scan.meta.id, (s) => ({ ...s, busy: undefined, proposals: m.features as Proposal[] }))
        w.terminate()
      }
    }
    w.onerror = (e) => { updateScan(scan.meta.id, (s) => ({ ...s, busy: undefined, error: e.message })); w.terminate() }
    w.postMessage({ type: 'propose', id: 1, samples, priors, vertices } satisfies TwinWorkerIn, [vertices.buffer, samples.P.buffer, samples.N.buffer, samples.L.buffer, samples.A.buffer])
  }

  const [picking, setPicking] = useState<LiveScan | null>(null)
  const circlePrior = priors.find((p) => p.kind === 'circle')
  const onManualPick = (scan: LiveScan, circle: CircleFit, points: Vec3[]) => {
    const f: Proposal = {
      id: uid('manual-'),
      prior: circlePrior ?? { id: 'manual', label: 'Selected feature', kind: 'circle', weight: 1, why: 'Selected manually' },
      label: 'Selected manually',
      score: NaN,
      terms: [],
      circle,
      note: `${points.length} points on the rim, over ${circle.coverageDeg.toFixed(0)}°`,
      edgePoints: points,
    }
    updateScan(scan.meta.id, (s) => ({ ...s, proposals: [f, ...(s.proposals ?? []).filter((p) => !p.id.startsWith('manual-'))] }))
    keyTo(scan, f)
    setPicking(null)
  }

  const keyTo = (scan: LiveScan, f: Proposal, flip = false, keepFrame = false) => {
    if (!f.circle) return
    if (Math.abs(f.circle.normal[1]) > 0.9) {
      updateScan(scan.meta.id, (s) => ({ ...s, error: 'Select a vertical rim. This rim faces up or down.' }))
      return
    }
    const original = metas.find((m) => m.id === scan.meta.id)
    if (!original) return
    const existing = session.features.layout.properties.lines.some((line) => belongsTo(line, original))
    if (!confirmRealignment(original, existing, t('This changes the alignment. Remove the old section for this scan and cut it again?'))) return
    const ms = massSide(scan.object, f.circle.center, f.circle.normal)
    // Default: the viewer stands on the side the scan was taken from. Flip for scans of the far side.
    const toward = v3.scale(f.circle.normal, ms.side * (flip ? -1 : 1))
    const { R, t: translation } = datumFromCircle(f.circle, toward)
    const calibration = keepFrame ? original.keyFit?.calibration : undefined
    const scale = calibration?.scale ?? 1
    const toKey = datumMatrix(R, translation).map((x,i) => i < 12 ? x*scale : x)
    // The scan's own floor, so floor lines are cut from it rather than from the shop floor.
    const pos = trianglesInFrame(scan.object, toThreeMatrix(toKey))
    const floor = floorFromTriangles(pos)
    const keyFit = { feature: f.id, center: f.circle.center, normal: v3.normalize(toward), radius: f.circle.radius, rmsM: f.circle.rms, coverageDeg: f.circle.coverageDeg, points: f.circle.points, floorY: floor?.y ?? null, floorSpread: floor?.spread, calibration, sideBalance: ms.balance }
    const section = keepFrame ? original.section : undefined
    const meta = { ...original, toKey, keyFit, section, wallFit: undefined, sourceScale: undefined }
    updateScan(meta.id, (s) => ({ ...s, massSide: ms.side, sideBalance: ms.balance, error: undefined }))
    patch((d) => {
      const target = d.features.twin.properties.scans.find((m) => m.id === meta.id)
      if (target) {
        clearAlignmentChecks(target)
        target.reviewNote = alignmentFloorNote(floor, target.reviewNote)
        Object.assign(target, { toKey, keyFit, section, wallFit: undefined })
      }
      const layout = d.features.layout.properties
      layout.lines = layout.lines.filter((l) => !belongsTo(l, meta))
    })
    if (keepFrame || canPrepare(keyFit, diameter)) cutSection(meta, pos)
    else setResult(t('Check the diameter, room side and floor. Then cut the section below.'))
  }

  const alignWall = (scan: LiveScan, start: Vec3, end: Vec3) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    if (!meta) return
    const { R, t: translation, span } = wallDatum(start, end, session.features.site.properties.floorToCenter, units)
    const toKey = datumMatrix(R, translation)
    const pos = trianglesInFrame(scan.object, toThreeMatrix(toKey))
    const existing = session.features.layout.properties.lines.some(l => belongsTo(l, meta))
    if (!confirmRealignment(meta, existing, t('Replace the old wall section for this scan?'))) return
    // wallDatum puts the selected seam at this height. Look for floor
    // support without treating a shelf higher up the wall as the floor.
    const seamY = -session.features.site.properties.floorToCenter
    const floor = floorFromTriangles(pos, { below: seamY + .1 })
    patch((d) => {
      const m = d.features.twin.properties.scans.find((x) => x.id === meta.id)
      if (!m) return
      m.toKey = toKey
      clearAlignmentChecks(m)
      m.reviewNote = alignmentFloorNote(floor, m.reviewNote, seamY)
      m.wallFit = { start, end, span }
      delete m.keyFit
      delete m.section
      const layout = d.features.layout.properties
      layout.lines = layout.lines.filter((l) => !belongsTo(l, meta))
    })
    cutSection({ ...meta, section: undefined, keyFit: undefined, sourceScale: undefined, wallFit: { start, end, span }, toKey }, pos)
    setPicking(null)
  }

  const flipSide = (scan: LiveScan) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    if (meta?.wallFit) return alignWall(scan, meta.wallFit.end, meta.wallFit.start)
    if (!meta?.keyFit?.radius) return
    const k = meta.keyFit
    // The center is stored in file coordinates, but radius and RMS include the adjustment.
    const factor = meta.sourceScale?.factor ?? 1
    const circle: CircleFit = { center: k.center, normal: k.normal, radius: meta.keyFit.radius / factor, rms: k.rmsM / factor, points: k.points, coverageDeg: k.coverageDeg, maxGapDeg: 360 - k.coverageDeg }
    // The stored normal already points toward the current side. This also works after reload.
    const side = massSide(scan.object, k.center, k.normal).side
    keyTo(scan, { id: k.feature, label: k.feature, circle, terms: [], edgePoints: [], score: NaN, prior: circlePrior ?? profile.priors[0], note: '' }, side === 1, true)
  }

  const removeScan = async (scan: LiveScan) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    if (!meta || !confirm(t('Delete {name} and its files from this browser?', { name: meta.name }))) return
    try {
      await ctx.commit((d) => {
        d.features.twin.properties.scans = d.features.twin.properties.scans.filter((m) => m.id !== meta.id)
        d.features.layout.properties.lines = d.features.layout.properties.lines.filter((l) => !belongsTo(l, meta))
      })
    } catch (e) {
      updateScan(meta.id, s => ({ ...s, error: storageErrorMessage(e) }))
      return
    }
    setScans((all) => all.filter((s) => s.meta.id !== meta.id))
  }

  function cutSection(meta: ScanMeta, pos: Float32Array) {
    const floorY = -session.features.site.properties.floorToCenter
    const h = sectionH
    const twinFloor = sourceLevel(meta, floorY) ?? floorFromTriangles(pos)?.y ?? null
    const polys = floorContours(pos, twinFloor ?? floorY, floorY, h)
    if (!polys.length) {
      setResult(t('No part of this scan crosses the cut. Check the floor and cut height.'))
      return
    }
    setResult(t(polys.length === 1 ? '{count} tape line at {height}. Review the footprint in Plan.' : '{count} tape lines at {height}. Review the footprint in Plan.',
      { count: polys.length, height: `${displayLength(h, units, 1)} ${units}` }))
    patch((d) => {
      const target = d.features.twin.properties.scans.find((m) => m.id === meta.id)
      if (target) {
        invalidateSectionMeasurements(target)
        target.section = { ...meta.section, cut: h }
      }
      d.features.layout.properties.lines = d.features.layout.properties.lines.filter((l) => !belongsTo(l, meta))
      polys.forEach((p, i) =>
        d.features.layout.properties.lines.push({
          id: uid('s'),
          label: `${meta.name} at ${fmtLen(h, units, units === 'in' ? 1 : 0)} ${units}, part ${i + 1}`,
          plane: 'floor',
          pts: p,
          source: 'twin-section', scanId: meta.id,
        }),
      )
    })
  }

  const keyedScans = scans.filter((s) => metas.find((m) => m.id === s.meta.id)?.toKey)
  return (
    <>
      <Section title={t('Twin scans')} aside={t('Kept only in this browser')}>
        <input ref={fileRef} type="file" multiple accept=".zip,.obj,.mtl,.glb,.gltf,.bin,.jpg,.jpeg,.png,.ply,.splat" className="hidden" onChange={(e) => { void onFiles(e.currentTarget.files); e.currentTarget.value = '' }} />
        <Button variant="primary" block onClick={() => fileRef.current?.click()}>
          <FolderOpen /> {t('Load a scan')}
        </Button>
        <p className="hint mt-2">
          {t('Select a GLB or all files for one OBJ or glTF scan. Use meters with Y up. The scan stays on this device.')} {t('Preview point clouds and splats in PLY or SPLAT files.')}
        </p>
        {loading && <p className="mt-2 text-[12px] text-[var(--text-2)]">{loading}</p>}
      </Section>

      {cloud && <Suspense fallback={<span role="status">{t('Preparing camera…')}</span>}>
        <CloudPreview scan={cloud} onClose={() => setCloud(undefined)} />
      </Suspense>}
      {result && <p role="status" className="callout mx-4 mt-3" data-tone="info">{result}</p>}
      {metas.some((m) => !m.blobs.length) && <p className="callout mx-4 mt-3" data-tone="info">{t('This session has no scan files for some twins. You can tape the saved lines. To use the 3D view, load the original scan and align it again.')}</p>}
      {scans.map((scan) => {
        const meta = metas.find((m) => m.id === scan.meta.id) ?? scan.meta
        const keyed = !!meta.toKey
        return (
          <Section key={scan.meta.id} title={meta.name} aside={keyed ? <Badge tone={meta.reviewNote ? 'warn' : 'ok'}>{t('Aligned')}</Badge> : <Badge tone="neutral">{t('Not aligned')}</Badge>}>
            <div className="text-[12px] text-[var(--text-3)]">
              <span className="num">{meta.triangles.toLocaleString(locale())}</span> {t('triangles')} · <span className="num">{formatNumber(meta.blobs.reduce((s, b) => s + b.size, 0) / 1e6, 1)}</span> MB
            </div>
            {scan.busy && <p className="mt-2 flex items-center gap-2 text-[12px]"><Lamp state="info" /> {scan.busy.startsWith('Task: find ') && scan.busy !== 'Task: find planes' ? t('Task: find {feature}', { feature: t(scan.busy.slice(11)) }) : t(scan.busy)}</p>}
            {scan.error && <div className="callout mt-2">{t(scan.error)}</div>}
            {meta.reviewNote && <p className="callout mt-2" role="status">{t(meta.reviewNote)}</p>}
            {meta.wallFit && <p className="hint mt-2">{t('Wall span {width}. The wall midpoint is below the key. Check the side in Plan.', { width: `${displayLength(meta.wallFit.span * (meta.sourceScale?.factor ?? 1), units)} ${units}` })}</p>}
            {!useWall && !scan.proposals && !scan.busy && (
              <div className="mt-2"><Button size="sm" onClick={() => void propose(scan)}><Search /> {t('Find key features')}</Button></div>
            )}
            {scan.proposals && (
              <div className="mt-3">
                <div className="lbl mb-1.5">{t('Possible features, best first ({profile} profile)', { profile: t(profile.name.split('·')[0].trim()) })}</div>
                {scan.proposals.length === 0 && <p className="hint">{t('No feature agrees with the profile. Make sure that the scan has a texture and that the feature size is correct. Or select the rim manually.')}</p>}
                <ul className="space-y-1.5">
                  {scan.proposals.length > 0 && <li className="hint">{t('Select the matching rim. If the size, fit, side and floor agree, the app also cuts the floor section.')}</li>}
                  {scan.proposals.map((f, i) => {
                    const chosen = meta.keyFit?.feature === f.id
                    return (
                      <li key={f.id}>
                        <button type="button" className="option" aria-pressed={chosen} onClick={() => keyTo(scan, f)}>
                          <span className="flex items-center gap-2">
                            <Lamp state={chosen ? 'ok' : 'off'} />
                            <span className="flex-1 truncate text-[13px] font-medium">{t(f.label)}{f.circle && ` · Ø ${displayMeasure(measure(f.circle.radius * 2, units))}`}</span>
                            {i === 0 && !chosen && <Badge tone="info">{t('Best')}</Badge>}
                            <span className="num text-[13px] font-medium">{Number.isFinite(f.score) ? (f.score * 100).toFixed(0) : t('Manual')}</span>
                          </span>
                          {f.terms.length > 0 && <span className="mt-2 grid grid-cols-5 gap-1.5" aria-label={t('Score parts')}>
                            {f.terms.map((term) => (
                              <span key={term.name} title={t('{name}: {value}% at weight {weight}', { name: t(term.name), value: (term.value * 100).toFixed(0), weight: formatNumber(term.weight) })}>
                                <span className="meter block"><span style={{ width: `${term.value * 100}%` }} /></span>
                                <span className="mt-1 block truncate text-[10.5px] text-[var(--text-3)]">{t(term.name)}</span>
                              </span>
                            ))}
                          </span>}
                          <span className="hint mt-1.5 block">{proposalNote(f)}{f.circle && t(', residual {error}', { error: displayMeasure(measure(f.circle.rms, units)) })}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {keyed && meta.keyFit && (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div><div className="lbl">{meta.keyFit.calibration ? t('Known diameter') : t('Fitted diameter')}</div><div className="num text-[13px]">{displayLength((meta.keyFit.radius ?? 0) * 2, units, 2)} {units}</div></div>
                  <div><div className="lbl">{t('Rim residual')}</div><div className="num text-[13px]">{displayLength(meta.keyFit.rmsM, units, units === 'in' ? 2 : 1)} {units}</div></div>
                </div>
                {meta.keyFit.calibration && <p className="hint">{t('File face Ø {diameter} · Scale ×{scale}. A new alignment replaces this correction.', { diameter: `${displayLength(meta.keyFit.calibration.rawDiameter, units, 2)} ${units}`, scale: formatNumber(meta.keyFit.calibration.scale, 5) })}</p>}
                {(() => {
                  const fy = sourceLevel(meta, -session.features.site.properties.floorToCenter)
                  if (fy === undefined) return null
                  const shop = session.features.site.properties.floorToCenter
                  const diff = fy === null ? 0 : -fy - shop
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <div><div className="lbl">{meta.section?.sourceHeight ? t('Measured source height') : t('Scan floor below center')}</div><div className="num text-[13px]">{fy === null ? t('Not found') : `${displayLength(-fy, units, 1)} ${units}`}</div></div>
                        <div><div className="lbl">{t('Shop floor below center')}</div><div className="num text-[13px]">{displayLength(shop, units, 1)} {units}</div></div>
                      </div>
                      {fy !== null && Math.abs(diff) > 0.0254 && (
                        <div className="callout" data-tone="info">
                          {t(diff > 0 ? 'The scan floor is {distance} farther below the key than your shop floor.' : 'The scan floor is {distance} nearer to the key than your shop floor.',
                            { distance: `${displayLength(Math.abs(diff), units, 1)} ${units}` })}{' '}
                          {t('The app cuts floor lines from the scan floor. Measure from the key center to the floor in the installation. A difference can come from scan distortion, the floor estimate or the selected rim.')}
                        </div>
                      )}
                    </>
                  )
                })()}
                {(meta.keyFit.sideBalance ?? scan.sideBalance ?? 1) < SIDE_UNSURE ? (
                  <div className="callout" data-tone="info">
                    {t('This scan shows mostly the wall face. The app cannot find the side of the wall that the room is on.')}{' '}
                    {profile.roomSide === 'cave' ? t('You are on the cave side. Look at the twin overlay. If the cave shows behind the wall, select Change side.') : t('Look at the twin overlay. If the room shows behind the wall, select Change side.')}
                  </div>
                ) : (
                  <p className="hint">
                    {profile.roomSide === 'cave'
                      ? t('You are on the cave side. If the scanner was in the gallery, select Change side.')
                      : t('The room that you are in must be on the scanner side of the wall. If it is not, select Change side.')}
                  </p>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!scan.busy && (
                <Button size="sm" variant={scan.proposals && scan.proposals.length === 0 ? 'primary' : 'default'} onClick={() => setPicking(scan)} title={useWall ? t('Select two floor points') : t('Tap points on the rim in a 3D view of the scan')}>
                  <Touch1 /> {useWall ? t('Select wall') : t('Select manually')}
                </Button>
              )}
              {keyed && <Button size="sm" onClick={() => flipSide(scan)} title={t('Use this if the scanner was on the other side of the wall')}><ReflectHorizontal /> {t('Change side')}</Button>}
              {keyed && <Button size="sm" pressed={meta.visible} onClick={() => patchMeta(meta.id, (m) => (m.visible = !m.visible))}>{meta.visible ? t('Shown') : t('Hidden')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void removeScan(scan)} ariaLabel={t('Remove {name}', { name: meta.name })}><TrashCan /> {t('Remove')}</Button>
            </div>
          </Section>
        )
      })}

      {keyedScans.length > 0 && (
        <Section title={t('Floor section')} aside={t('Makes tape lines')}>
          <Field label={t('Cut height above the floor')} unit={units} hint={t('The app cuts the twin walls at this height above the scan floor. It puts the cut on the shop floor as tape lines.')}>
            <NumberInput min={0} ariaLabel={t('Section height')} value={fromM(sectionH, units)} digits={units === 'in' ? 2 : 0} step={units === 'in' ? 0.5 : 10} onChange={(v) => setSectionH(Math.max(0, toM(v, units)))} />
          </Field>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {keyedScans.map((s) => (
              <Button key={s.meta.id} size="sm" onClick={() => {
                const meta = metas.find((m) => m.id === s.meta.id)!
                if (session.features.layout.properties.lines.some((l) => belongsTo(l, meta)) &&
                    !confirm(t('Replace the selected runs and their tape settings with a new section? Previous checks will remain in history.'))) return
                cutSection(meta, trianglesInFrame(s.object, toThreeMatrix(meta.toKey!)))
              }}><Cut /> {t('Cut {name}', { name: s.meta.name })}</Button>
            ))}
          </div>
          <p className="hint mt-2">{useWall ? t('The cut starts at the wall edge you selected.') : t('If a scan has no floor, the app measures the cut height from the shop floor. The shop floor is {height} below the key center (set in Advanced settings).', { height: `${displayLength(session.features.site.properties.floorToCenter, units, 1)} ${units}` })}</p>
        </Section>
      )}
      {picking && (
        <ScanPicker
          object={picking.object}
          name={picking.meta.name}
          expectedDiameter={circlePrior?.expected}
          viewDir={metas.find((m) => m.id === picking.meta.id)?.keyFit?.normal ?? picking.proposals?.find((p) => p.circle)?.circle?.normal}
          units={units}
          onClose={() => setPicking(null)}
          onWall={useWall ? (start, end) => alignWall(picking, start, end) : undefined}
          onPick={(c, pts) => onManualPick(picking, c, pts)}
        />
      )}
    </>
  )
}
