import { Cut, ReflectHorizontal, Search, Touch1, TrashCan, Upload } from '../icons'
import { useRef, useState } from 'react'
import * as THREE from 'three'
import { chainSegments, lineLength, sectionAtHeight, simplify } from '../../lib/layout'
import { loadScanFiles, meshSamples, trianglesInFrame } from '../../lib/loaders'
import { v3, type Vec3 } from '../../lib/linalg'
import { store, storageErrorMessage, uid, type ScanMeta } from '../../lib/session'
import { datumFromCircle, floorFromTriangles, massSideOf, type CircleFit } from '../../lib/twinfit'
import type { TwinWorkerIn, TwinWorkerOut } from '../../worker/twin.worker'
import { fromM, toM, type AppCtx, type LiveScan, type Proposal } from '../ctx'
import { ScanPicker } from '../ScanPicker'
import { Badge, Button, Field, fmtLen, Lamp, NumberInput, Section } from '../ui'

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

export function TwinPanel({ ctx }: { ctx: AppCtx }) {
  const { session, units, patch, scans, setScans, profile } = ctx
  const fileRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [sectionH, setSectionH] = useState(0.0508) // metres above the floor (2 in)
  const metas = session.features.twin.properties.scans

  const updateScan = (id: string, fn: (s: LiveScan) => LiveScan) => setScans((all) => all.map((s) => (s.meta.id === id ? fn(s) : s)))
  const patchMeta = (id: string, fn: (m: ScanMeta) => void) =>
    patch((d) => {
      const m = d.features.twin.properties.scans.find((x) => x.id === id)
      if (m) fn(m)
    })

  const onFiles = async (list: FileList | null) => {
    if (!list || !list.length) return
    const files = Array.from(list)
    if (!files.some((f) => /\.(obj|glb|gltf)$/i.test(f.name))) {
      setLoading('Choose the .obj (with its .mtl and textures) or a .glb.')
      return
    }
    const total = files.reduce((s, f) => s + f.size, 0)
    const big = total > 40e6
    setLoading(`Wait. The app reads ${files.length} file${files.length > 1 ? 's' : ''} (${(total / 1e6).toFixed(1)} MB).${big ? ' A large scan takes more time on a phone.' : ''}`)
    let loaded: Awaited<ReturnType<typeof loadScanFiles>>
    try {
      loaded = await loadScanFiles(files)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setLoading(`The app cannot load the scan: ${msg}.${big ? ' The scan is too large for a phone. Reduce it to less than 300k triangles. Export it as a .glb. Then load it again.' : ''}`)
      return
    }
    try {
      const id = uid('scan-')
      const blobs: ScanMeta['blobs'] = []
      try {
        for (const f of files) {
          const bid = uid('blob-')
          await store.putBlob(bid, f)
          blobs.push({ id: bid, name: f.name, size: f.size, type: f.type })
        }
      } catch (e) {
        // Leave nothing half-stored.
        for (const b of blobs) await store.deleteBlob(b.id).catch(() => {})
        setLoading(storageErrorMessage(e))
        return
      }
      const meta: ScanMeta = { id, name: loaded.name, blobs, triangles: Math.round(loaded.triangles), visible: true }
      patch((d) => d.features.twin.properties.scans.push(meta))
      setScans((all) => [...all, { meta, object: loaded.object }])
      setLoading(loaded.triangles > 600_000 ? `The scan has ${Math.round(loaded.triangles / 1000)}k triangles. This is large for a phone. If the overlay is slow, reduce the scan and load a .glb.` : null)
      void propose({ meta, object: loaded.object })
    } catch (e) {
      setLoading(`The app cannot load the scan: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const propose = async (scan: LiveScan) => {
    updateScan(scan.meta.id, (s) => ({ ...s, busy: 'Wait. The app examines the scan.', error: undefined }))
    await new Promise((r) => setTimeout(r, 30))
    const samples = meshSamples(scan.object)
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
    w.postMessage({ type: 'propose', id: 1, samples, priors: profile.priors } satisfies TwinWorkerIn, [samples.P.buffer, samples.N.buffer, samples.L.buffer, samples.A.buffer])
  }

  const [picking, setPicking] = useState<LiveScan | null>(null)
  const circlePrior = profile.priors.find((p) => p.kind === 'circle')
  const onManualPick = (scan: LiveScan, circle: CircleFit, points: Vec3[]) => {
    const f: Proposal = {
      id: uid('manual-'),
      prior: circlePrior ?? { id: 'manual', label: 'Selected feature', kind: 'circle', weight: 1, why: 'Selected manually' },
      label: `Selected manually · Ø ${fmtLen(circle.radius * 2, units, 1)} ${units}`,
      score: NaN,
      terms: [],
      circle,
      note: `${points.length} points on the rim, over ${circle.coverageDeg.toFixed(0)}°, residual ${fmtLen(circle.rms, units, units === 'in' ? 2 : 1)} ${units}.`,
      edgePoints: points,
    }
    updateScan(scan.meta.id, (s) => ({ ...s, proposals: [f, ...(s.proposals ?? []).filter((p) => !p.id.startsWith('manual-'))] }))
    keyTo(scan, f)
    setPicking(null)
  }

  const keyTo = (scan: LiveScan, f: Proposal, flip = false) => {
    if (!f.circle) return
    const ms = scan.massSide !== undefined ? { side: scan.massSide, balance: scan.sideBalance ?? 1 } : massSide(scan.object, f.circle.center, f.circle.normal)
    // Default: the viewer stands on the side the scan was taken from. Flip for scans of the far side.
    const toward = v3.scale(f.circle.normal, ms.side * (flip ? -1 : 1))
    const { R, t } = datumFromCircle(f.circle, toward)
    const toKey = datumMatrix(R, t)
    // The scan's own floor, so floor lines are cut from it rather than from the shop floor.
    const floor = floorFromTriangles(trianglesInFrame(scan.object, toThreeMatrix(toKey)))
    updateScan(scan.meta.id, (s) => ({ ...s, massSide: ms.side, sideBalance: ms.balance }))
    patchMeta(scan.meta.id, (m) => {
      m.toKey = toKey
      m.keyFit = { feature: f.id, center: f.circle!.center, normal: v3.normalize(toward), radius: f.circle!.radius, rmsM: f.circle!.rms, coverageDeg: f.circle!.coverageDeg, points: f.circle!.points, floorY: floor ? floor.y : null, sideBalance: ms.balance }
    })
  }

  const flipSide = (scan: LiveScan) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    const f = scan.proposals?.find((p) => p.id === meta?.keyFit?.feature)
    if (!meta?.keyFit || !f?.circle) return
    const notFlipped = v3.dot(meta.keyFit.normal, f.circle.normal) * (scan.massSide ?? 1) > 0
    keyTo(scan, f, notFlipped)
  }

  const removeScan = async (scan: LiveScan) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    if (!meta || !confirm(`Delete ${meta.name} and its files from this browser?`)) return
    for (const b of meta.blobs) await store.deleteBlob(b.id)
    patch((d) => {
      d.features.twin.properties.scans = d.features.twin.properties.scans.filter((m) => m.id !== meta.id)
      d.features.layout.properties.lines = d.features.layout.properties.lines.filter((l) => !(l.source === 'twin-section' && l.label.startsWith(meta.name)))
    })
    setScans((all) => all.filter((s) => s.meta.id !== meta.id))
  }

  const cutSection = (scan: LiveScan) => {
    const meta = metas.find((m) => m.id === scan.meta.id)
    if (!meta?.toKey) return
    const floorY = -session.features.site.properties.floorToCenter
    const h = sectionH
    const pos = trianglesInFrame(scan.object, toThreeMatrix(meta.toKey))
    // Cut from the scan's own floor when it has one: the walls near the cave floor, wherever
    // the shop floor is. Without one, from the shop floor.
    const twinFloor = meta.keyFit?.floorY ?? floorFromTriangles(pos)?.y ?? null
    const polys = chainSegments(sectionAtHeight(pos, (twinFloor ?? floorY) + h))
      .map((p) => simplify(p, 0.005))
      .filter((p) => lineLength(p) > 0.15)
      .sort((a, b) => lineLength(b) - lineLength(a))
      .slice(0, 40)
    if (!polys.length) {
      updateScan(scan.meta.id, (s) => ({ ...s, error: `No part of the twin is at ${fmtLen(h, units, 1)} ${units} above ${twinFloor !== null ? 'the scan floor' : 'the floor. Make sure that the floor-to-centre height is correct'}.` }))
      return
    }
    patch((d) => {
      d.features.layout.properties.lines = d.features.layout.properties.lines.filter((l) => !(l.source === 'twin-section' && l.label.startsWith(meta.name)))
      polys.forEach((p, i) =>
        d.features.layout.properties.lines.push({
          id: uid('s'),
          label: `${meta.name} at ${fmtLen(h, units, units === 'in' ? 1 : 0)} ${units}, part ${i + 1}`,
          plane: 'floor',
          pts: p.map((q) => [q[0], floorY, q[2]] as Vec3),
          source: 'twin-section',
        }),
      )
    })
  }

  const keyedScans = scans.filter((s) => metas.find((m) => m.id === s.meta.id)?.toKey)
  return (
    <>
      <Section title="Twin scans" aside="Kept only in this browser">
        <input ref={fileRef} type="file" multiple accept=".obj,.mtl,.glb,.gltf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => { void onFiles(e.currentTarget.files); e.currentTarget.value = '' }} />
        <Button variant="primary" block onClick={() => fileRef.current?.click()}>
          <Upload /> Load a scan
        </Button>
        <p className="hint mt-2">
          Select the .obj with its .mtl and texture images, or one .glb. The app does not upload files. A large scan loads faster as a reduced .glb.
        </p>
        {loading && <p className="mt-2 text-[12px] text-[var(--text-2)]">{loading}</p>}
      </Section>

      {scans.map((scan) => {
        const meta = metas.find((m) => m.id === scan.meta.id) ?? scan.meta
        const keyed = !!meta.toKey
        return (
          <Section key={scan.meta.id} title={meta.name} aside={keyed ? <Badge tone="ok">Aligned</Badge> : <Badge tone="neutral">Not aligned</Badge>}>
            <div className="text-[12px] text-[var(--text-3)]">
              <span className="num">{meta.triangles.toLocaleString()}</span> triangles · <span className="num">{(meta.blobs.reduce((s, b) => s + b.size, 0) / 1e6).toFixed(1)}</span> MB
            </div>
            {scan.busy && <p className="mt-2 flex items-center gap-2 text-[12px]"><Lamp state="info" /> {scan.busy}</p>}
            {scan.error && <div className="callout mt-2">{scan.error}</div>}
            {!scan.proposals && !scan.busy && (
              <div className="mt-2"><Button size="sm" onClick={() => void propose(scan)}><Search /> Find key features</Button></div>
            )}
            {scan.proposals && (
              <div className="mt-3">
                <div className="lbl mb-1.5">Possible features, best first ({profile.name.split('·')[0].trim()} profile)</div>
                {scan.proposals.length === 0 && <p className="hint">No feature agrees with the profile. Make sure that the scan has a texture and that the feature size is correct. Or select the rim manually.</p>}
                <ul className="space-y-1.5">
                  {scan.proposals.map((f, i) => {
                    const chosen = meta.keyFit?.feature === f.id
                    return (
                      <li key={f.id}>
                        <button type="button" className="option" aria-pressed={chosen} onClick={() => keyTo(scan, f)}>
                          <span className="flex items-center gap-2">
                            <Lamp state={chosen ? 'ok' : 'off'} />
                            <span className="flex-1 truncate text-[13px] font-medium">{f.label}</span>
                            {i === 0 && !chosen && <Badge tone="info">Best</Badge>}
                            <span className="num text-[13px] font-medium">{Number.isFinite(f.score) ? (f.score * 100).toFixed(0) : 'Manual'}</span>
                          </span>
                          {f.terms.length > 0 && <span className="mt-2 grid grid-cols-5 gap-1.5" aria-label="Score parts">
                            {f.terms.map((t) => (
                              <span key={t.name} title={`${t.name}: ${(t.value * 100).toFixed(0)}% at weight ${t.weight}`}>
                                <span className="meter block"><span style={{ width: `${t.value * 100}%` }} /></span>
                                <span className="mt-1 block truncate text-[10.5px] text-[var(--text-3)]">{t.name}</span>
                              </span>
                            ))}
                          </span>}
                          <span className="hint mt-1.5 block">{f.note}</span>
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
                  <div><div className="lbl">Fitted diameter</div><div className="num text-[13px]">{fmtLen((meta.keyFit.radius ?? 0) * 2, units, 2)} {units}</div></div>
                  <div><div className="lbl">Rim residual</div><div className="num text-[13px]">{fmtLen(meta.keyFit.rmsM, units, units === 'in' ? 2 : 1)} {units}</div></div>
                </div>
                {(() => {
                  const fy = meta.keyFit.floorY
                  if (fy === undefined) return null
                  const shop = session.features.site.properties.floorToCenter
                  const diff = fy === null ? 0 : -fy - shop
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <div><div className="lbl">Scan floor below centre</div><div className="num text-[13px]">{fy === null ? 'Not found' : `${fmtLen(-fy, units, 1)} ${units}`}</div></div>
                        <div><div className="lbl">Shop floor below centre</div><div className="num text-[13px]">{fmtLen(shop, units, 1)} {units}</div></div>
                      </div>
                      {fy !== null && Math.abs(diff) > 0.0254 && (
                        <div className="callout" data-tone="info">
                          The scan floor is {fmtLen(Math.abs(diff), units, 1)} {units} {diff > 0 ? 'farther below' : 'nearer to'} the key than your shop floor.
                          The app cuts floor lines from the scan floor. Measure from the key centre to the floor in the installation.
                          If the result is different from the scan value, the scan is distorted.
                        </div>
                      )}
                    </>
                  )
                })()}
                {(meta.keyFit.sideBalance ?? scan.sideBalance ?? 1) < SIDE_UNSURE ? (
                  <div className="callout" data-tone="info">
                    This scan shows mostly the wall face. The app cannot find the side of the wall that the room is on.{' '}
                    {profile.roomSide === 'cave' ? 'You are on the cave side. Look at the twin overlay. If the cave shows behind the wall, select Change side.' : 'Look at the twin overlay. If the room shows behind the wall, select Change side.'}
                  </div>
                ) : (
                  <p className="hint">
                    {profile.roomSide === 'cave'
                      ? 'You are on the cave side. If the scanner was in the gallery, select Change side.'
                      : 'The room that you are in must be on the scanner side of the wall. If it is not, select Change side.'}
                  </p>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!scan.busy && (
                <Button size="sm" variant={scan.proposals && scan.proposals.length === 0 ? 'primary' : 'default'} onClick={() => setPicking(scan)} title="Tap points on the rim in a 3D view of the scan">
                  <Touch1 /> Select manually
                </Button>
              )}
              {keyed && <Button size="sm" onClick={() => flipSide(scan)} title="Use this if the scanner was on the other side of the wall"><ReflectHorizontal /> Change side</Button>}
              {keyed && <Button size="sm" pressed={meta.visible} onClick={() => patchMeta(meta.id, (m) => (m.visible = !m.visible))}>{meta.visible ? 'Shown' : 'Hidden'}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void removeScan(scan)} ariaLabel={`Remove ${meta.name}`}><TrashCan /> Remove</Button>
            </div>
          </Section>
        )
      })}

      {keyedScans.length > 0 && (
        <Section title="Floor section" aside="Makes tape lines">
          <Field label="Cut height above the floor" unit={units} hint="The app cuts the twin walls at this height above the scan floor. It puts the cut on the shop floor as tape lines.">
            <NumberInput ariaLabel="Section height" value={fromM(sectionH, units)} digits={units === 'in' ? 2 : 0} step={units === 'in' ? 0.5 : 10} onChange={(v) => setSectionH(toM(v, units))} />
          </Field>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {keyedScans.map((s) => (
              <Button key={s.meta.id} size="sm" onClick={() => cutSection(s)}><Cut /> Cut {s.meta.name}</Button>
            ))}
          </div>
          <p className="hint mt-2">If a scan has no floor, the app measures the cut height from the shop floor. The shop floor is {fmtLen(session.features.site.properties.floorToCenter, units, 1)} {units} below the key centre (set in step 1, Key).</p>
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
          onPick={(c, pts) => onManualPick(picking, c, pts)}
        />
      )}
    </>
  )
}
