import { Book, Connect, Printer, SettingsAdjust, View, ViewOff } from './icons'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { grade, profileLines } from '../lib/layout'
import { profileById } from '../lib/profiles'
import { stockById } from '../lib/tape'
import type { KeyScene, TagPlacement } from '../lib/scene'
import { calibrationUpdate } from '../lib/intrinsics'
import { screenAngle } from '../lib/gravity'
import { DEFAULT_CONFIG } from '../lib/keying'
import { attachImported, needsExport, newSession, requestPersistence, storageErrorMessage, store, twinOverlay, type SessionThing, type TwinOverlaySetting } from '../lib/session'
import type { AppCtx, LiveScan } from './ctx'
import FieldStage, { type FieldStatus, type Source } from './FieldStage'
import { FlowStepper, StepDialog, type StepId } from './StepDialog'
import { GuideModal } from './GuideModal'
import { DepthDialog, useDepthLink, type DepthKind } from './DepthDialog'
import { DEPTH_NOISE } from '../lib/depth/sampler'
import { LockDetails } from './LockDetails'
import { CheckPanel } from './panels/CheckPanel'
import { KeyPanel } from './panels/KeyPanel'
import { LinesPanel } from './panels/LinesPanel'
import { SessionPanel } from './panels/SessionPanel'
import { PlanView } from './PlanView'
import { TagSheet } from './TagSheet'
import type { OverlayMesh } from './TwinOverlay'
import { Button, fmtLen, Section, Segmented, StatusCard, type LampState, type LockState } from './ui'

// three.js and the scan loaders load only when a twin is used.
const TwinPanel = lazy(() => import('./panels/TwinPanel').then((m) => ({ default: m.TwinPanel })))

const LOCK_TITLE: Record<LockState, string> = { idle: 'Not started', searching: 'Not aligned', settling: 'Almost aligned', holding: 'Alignment held', locked: 'Aligned', room: 'Aligned by the room', lost: 'Alignment lost' }

function freshSession(profileId: string) {
  const s = newSession(profileId)
  s.features.layout.properties.lines = profileLines(profileById(profileId))
  return s
}

function Mark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 0.5v5M9 12.5v5M0.5 9h5M12.5 9h5" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

export default function App() {
  const [session, setSession] = useState<SessionThing | null>(null)
  const [sessions, setSessions] = useState<SessionThing[]>([])
  const [persistent, setPersistent] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [resurvey, setResurvey] = useState<{ id: number; n: number } | null>(null)
  // The open flow step, or null when the stage has the whole window.
  const [flow, setFlow] = useState<StepId | null>(null)
  const [details, setDetails] = useState(false)
  const [source, setSource] = useState<Source>('camera')
  const [photo, setPhoto] = useState<File | null>(null)
  const [status, setStatus] = useState<FieldStatus | null>(null)
  const [stageMode, setStageMode] = useState<'field' | 'plan'>('field')
  const [scans, setScansState] = useState<LiveScan[]>([])
  const [sheet, setSheet] = useState(false)
  // The step to go back to when the tag sheet closes (the sheet is a full page, so the step dialog closes under it).
  const sheetReturn = useRef<StepId | null>(null)
  const [guide, setGuide] = useState(false)
  // Free mode: an optional depth camera or LiDAR (through a Foxglove bridge).
  const [depthOpen, setDepthOpen] = useState(false)
  const [camFailed, setCamFailed] = useState(false)
  const [depthKind, setDepthKindState] = useState<DepthKind>(() => (localStorage.getItem('retwin.depthKind') === 'tof' ? 'tof' : 'stereo'))
  const setDepthKind = (k: DepthKind) => { localStorage.setItem('retwin.depthKind', k); setDepthKindState(k) }
  const depthState = useDepthLink()
  const depthNoise = depthState.status === 'open' ? DEPTH_NOISE[depthKind] : null
  const focalApplied = useRef(0)
  const sourceRef = useRef<Source>('camera')
  sourceRef.current = source
  const sessionRef = useRef(session)
  sessionRef.current = session
  const photoRef = useRef<HTMLInputElement>(null)

  const patch = useCallback((fn: (d: SessionThing) => void) => {
    setSession((s) => {
      if (!s) return s
      const d = structuredClone(s)
      fn(d)
      return d
    })
  }, [])
  const setScans = useCallback((fn: (s: LiveScan[]) => LiveScan[]) => setScansState(fn), [])

  // ---- sessions -----------------------------------------------------------------------------------
  const refreshList = useCallback(async () => setSessions(await store.listSessions()), [])

  const openSession = useCallback(async (s: SessionThing) => {
    setStatus(null)
    setScansState([])
    setSession(structuredClone(s))
    // Re-load stored scans from IndexedDB (local files only).
    for (const meta of s.features.twin.properties.scans) {
      try {
        const files: File[] = []
        for (const b of meta.blobs) {
          const blob = await store.getBlob(b.id)
          if (blob) files.push(new File([blob], b.name, { type: b.type }))
        }
        if (!files.length) continue
        const { loadScanFiles } = await import('../lib/loaders')
        const loaded = await loadScanFiles(files)
        setScansState((all) => (all.some((x) => x.meta.id === meta.id) ? all : [...all, { meta, object: loaded.object }]))
      } catch (e) {
        console.warn('scan reload failed', meta.name, e)
      }
    }
  }, [])

  const createSession = useCallback(async (profileId: string) => {
    const s = freshSession(profileId)
    setStatus(null)
    setScansState([])
    setSession(s)
    // A new session starts in the flow: the key has to be described before anything else.
    setFlow('key')
    await store.saveSession(structuredClone(s))
    await refreshList()
  }, [refreshList])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const p = await requestPersistence()
      const list = await store.listSessions().catch(() => [] as SessionThing[])
      if (cancelled) return
      setPersistent(p)
      setSessions(list)
      if (list[0]) await openSession(list[0])
      else await createSession('tutorial')
    })()
    return () => { cancelled = true }
  }, [openSession, createSession])

  // Autosave.
  useEffect(() => {
    if (!session) return
    const t = setTimeout(async () => {
      try {
        await store.saveSession(structuredClone(session))
        setSaveError(null)
        await refreshList()
      } catch (e) {
        setSaveError(storageErrorMessage(e))
      }
    }, 600)
    return () => clearTimeout(t)
  }, [session, refreshList])

  // ---- derived ------------------------------------------------------------------------------------
  const sceneJson = session
    ? JSON.stringify([session.features.key.properties.scene.shapes, session.features.tagMap.properties.tags, session.features.site.properties.floorToCenter])
    : ''
  const scene = useMemo<KeyScene | null>(() => {
    if (!sceneJson) return null
    const [shapes, tags, floorToCenter] = JSON.parse(sceneJson)
    return { shapes, tags, floorToCenter }
  }, [sceneJson])

  const scanMetaJson = session ? JSON.stringify(session.features.twin.properties.scans.map((m) => [m.id, m.toKey, m.visible])) : ''
  const overlayMeshes = useMemo<OverlayMesh[]>(() => {
    if (!session) return []
    const out: OverlayMesh[] = []
    for (const sc of scans) {
      const m = session.features.twin.properties.scans.find((x) => x.id === sc.meta.id)
      if (!m?.toKey || !m.visible) continue
      out.push({ id: m.id, object: sc.object, toKey: m.toKey, color: '#7aa7e8' })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scans, scanMetaJson])

  // ---- field callbacks -------------------------------------------------------------------------------
  const onSurveyed = useCallback((ready: TagPlacement[]) => {
    const s = sessionRef.current
    if (!s) return
    const cur = s.features.tagMap.properties.tags
    const changes = ready.filter((r) => {
      const c = cur.find((t) => t.id === r.id)
      return !c || c.status !== 'surveyed'
    })
    if (!changes.length) return
    patch((d) => {
      const tags = d.features.tagMap.properties.tags
      for (const r of changes) {
        const i = tags.findIndex((t) => t.id === r.id)
        if (i >= 0) tags[i] = { ...r, size: tags[i].size }
        else tags.push(r)
      }
      d.features.tagMap.properties.surveyedAt = new Date().toISOString()
    })
  }, [patch])

  const onStatus = useCallback((st: FieldStatus) => {
    setStatus(st)
    const s = sessionRef.current
    if (!s) return
    const f = st.focal
    const cam = s.features.camera.properties
    // Intrinsics self-calibration (focal length, optical centre), applied round by round with an
    // honest claim: see calibrationUpdate. The optical centre is calibrated on the live camera
    // only; a significant step clears "calibrated" until it settles.
    const src = sourceRef.current
    if (!f || src === 'photo' || performance.now() - focalApplied.current < 3000) return
    const angle = screenAngle()
    const pr = cam.principal && cam.principal.angle === angle ? cam.principal : null
    const up = calibrationUpdate(f, { focalSigma: cam.focalSigma, principalSigma: pr?.sigma ?? DEFAULT_CONFIG.principalSigma })
    if (!up) return
    focalApplied.current = performance.now()
    patch((d) => {
      const c = d.features.camera.properties
      if (up.scale !== undefined) {
        const half = (c.hfovDeg * Math.PI) / 360
        c.hfovDeg = Number(((2 * Math.atan(Math.tan(half) / up.scale) * 180) / Math.PI).toFixed(3))
        c.focalSigma = up.focalSigma!
        c.calibrated = !!up.focalDone
      }
      if (up.dx !== undefined) {
        c.principal = {
          dx: (pr?.dx ?? 0) + up.dx, dy: (pr?.dy ?? 0) + up.dy!,
          sigma: up.principalSigma!, angle, calibrated: !!up.principalDone,
        }
      }
    })
  }, [patch])

  if (!session || !scene) {
    return <div className="grid min-h-[100dvh] place-items-center text-[13px] text-[var(--text-3)]">Wait for the session.</div>
  }

  const profile = profileById(session.attributes.profileId)
  const units = session.attributes.units
  const tol = session.features.key.properties.tolerance
  const lines = session.features.layout.properties.lines
  const cam = session.features.camera.properties
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  // The twin overlay setting is part of the session, so it stays as the user left it.
  const overlay = twinOverlay(session)
  const setOverlay = (o: Partial<TwinOverlaySetting>) => patch((d) => { d.features.twin.properties.overlay = { ...twinOverlay(d), ...o } })
  const resurveyTag = (id: number) => {
    const seed = profile.scene.tags.find((t) => t.id === id)
    patch((d) => {
      const tags = d.features.tagMap.properties.tags
      const i = tags.findIndex((t) => t.id === id)
      if (i < 0) return
      // A profile tag goes back to its seed placement; a tag found on site leaves the map and is re-found.
      if (seed) tags[i] = structuredClone(seed)
      else tags.splice(i, 1)
    })
    setResurvey((r) => ({ id, n: (r?.n ?? 0) + 1 }))
  }
  const ctx: AppCtx = { session, profile, scene, status, source, units, patch, scans, setScans, openTagSheet: () => { sheetReturn.current = flow; setFlow(null); setSheet(true) }, resurveyTag }

  const lineStats = status?.lines ?? {}
  const visible = Object.values(lineStats).filter((x) => x.visible && Number.isFinite(x.max))
  const worst = visible.length ? Math.max(...visible.map((x) => x.max)) : NaN
  const counts = { ok: 0, warn: 0, bad: 0 }
  for (const v of visible) counts[grade(v.max, tol)]++
  const lockState: LockState = stageMode === 'plan' ? 'idle' : status?.state ?? 'idle'
  const nChecks = session.features.checks.properties.entries.length
  const twinKeyed = session.features.twin.properties.scans.some((m) => m.toKey)
  const exportDue = needsExport(session, persistent)
  const lamps: Record<StepId, LampState> = {
    key: status?.state === 'locked' ? 'ok' : status?.state === 'room' ? 'info' : status?.state === 'lost' ? 'bad' : status?.state === 'settling' ? 'info' : 'off',
    twin: twinKeyed ? 'ok' : 'off',
    lines: visible.length ? (counts.bad ? 'bad' : counts.warn ? 'warn' : 'ok') : 'off',
    check: nChecks >= 5 ? 'ok' : nChecks ? 'warn' : 'off',
    save: saveError ? 'bad' : exportDue ? 'warn' : 'off',
  }

  const tags = session.features.tagMap.properties.tags
  // What to do now, in one sentence, and the step that does it.
  const nextStep = (): { text: string; step?: StepId; label?: string } | null => {
    if (stageMode === 'plan') return null
    if (camFailed && source !== 'photo') return { text: 'The camera did not start. To align without a camera, select Photo.' }
    if (!status || status.state === 'idle') return { text: 'Wait for the camera.' }
    if (status.state === 'searching') return { text: status.tagsSeen ? 'Move back until all of the key is in view.' : 'Point the camera at the key and a start tag.' }
    if (status.state === 'holding') return { text: 'Something blocks the view. Hold the phone still.' }
    if (status.state === 'room') return { text: 'The key is out of view. The room holds the alignment, and the error grows as you move away. Point at the key again to make it smaller.' }
    if (status.state === 'lost') return { text: status.reason ? `${status.reason}. Keep a tag and the key in view.` : 'Keep a tag and the key in view.' }
    if (status.state === 'settling') return { text: 'Hold the phone still.' }
    if (status.moving) return { text: 'Hold the phone still. The line colours show only when the phone does not move.' }
    if (status.rejectedTags.length) return { text: `Tag ${status.rejectedTags[0]} does not agree with the key. The app does not use it.`, step: 'key', label: 'Tag map' }
    if (status.imu === 'mismatch') return { text: 'The motion sensors do not agree with the camera, so the app does not use gravity. The 95% error is larger but correct.' }
    if (tags.some((t) => t.status !== 'surveyed')) return { text: 'Walk slowly around the key. Stop at each step. This adds the start tags to the tag map.' }
    if (!cam.calibrated || (source !== 'photo' && !(cam.principal?.calibrated && cam.principal.angle === screenAngle()))) return { text: 'Continue to walk around the key. Stop at each step. This calibrates the camera.' }
    if (counts.bad) return { text: 'Red lines are outside tolerance. Move closer, or put floor tags near them.' }
    if (!twinKeyed) return { text: 'Aligned. Next, align the twin.', step: 'twin', label: 'Align the twin' }
    if (nChecks < 5) return { text: `Tape a line. Then measure it. ${nChecks} of 5 tape checks done.`, step: 'check', label: 'Record a check' }
    if (exportDue) return { text: 'Export this session before you stop.', step: 'save', label: 'Export' }
    return { text: 'Ready. Tape the lines.' }
  }
  const next = nextStep()

  const panel = (
    <>
      {flow === 'key' && <KeyPanel ctx={ctx} />}
      {flow === 'twin' && (
        <>
          <Suspense fallback={<p className="text-[13px] text-muted">Loading…</p>}>
            <TwinPanel ctx={ctx} />
          </Suspense>
          {scans.length > 0 && (
            <Section title="Twin overlay">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={overlay.show} onChange={() => setOverlay({ show: !overlay.show })} />
                  Show
                </label>
                <input aria-label="Twin opacity" type="range" min={0.05} max={0.9} step={0.05} value={overlay.opacity} onChange={(e) => setOverlay({ opacity: Number(e.currentTarget.value) })} className="flex-1 accent-[var(--accent)]" />
                <span className="num w-10 text-right text-[12px]">{Math.round(overlay.opacity * 100)}%</span>
              </div>
            </Section>
          )}
        </>
      )}
      {flow === 'lines' && <LinesPanel ctx={ctx} />}
      {flow === 'check' && <CheckPanel ctx={ctx} />}
      {flow === 'save' && (
        <SessionPanel
          ctx={ctx}
          sessions={sessions}
          persistent={persistent}
          saveError={saveError}
          onOpen={(s) => void openSession(s)}
          onNew={(id) => void createSession(id)}
          onDelete={async (s) => {
            for (const m of s.features.twin.properties.scans) for (const b of m.blobs) await store.deleteBlob(b.id)
            await store.deleteSession(s.thingId)
            await refreshList()
          }}
          onImport={async (t) => {
            const copy = await attachImported(t, async (id) => !!(await store.getBlob(id)))
            await store.saveSession(copy)
            await refreshList()
            await openSession(copy)
          }}
        />
      )}
    </>
  )

  return (
    <div className="app-shell">
      <header className="app-header">
        <span className="app-brand"><Mark /> retwin</span>
        <span className="app-header-sep" aria-hidden />
        <button type="button" className="app-desc app-session" onClick={() => setFlow('save')} title="Session">{session.attributes.name}</button>
        <FlowStepper variant="header" current={flow} lamps={lamps} onOpen={setFlow} />
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setGuide(true)} ariaLabel="Guide"><Book /> <span className="hide-sm">Guide</span></Button>
        <Button size="sm" variant="ghost" onClick={() => setSheet(true)} ariaLabel="Print tags"><Printer /> <span className="hide-sm">Print tags</span></Button>
      </header>
      {saveError && (
        <div className="app-alert" role="alert">
          <span>{saveError}</span>
          <Button size="sm" onClick={() => setFlow('save')}>Open session</Button>
        </div>
      )}

      <div className="app-body">
        <main className="stage" aria-label="Work view">
          {stageMode === 'field' ? (
            <FieldStage
              stock={stock}
              customStock={site.customStock}
              tapeWidth={site.measuredTapeWidth ?? site.tapeWidth}
              resurvey={resurvey}
              source={source}
              scene={scene}
              tolerance={tol}
              hfovDeg={cam.hfovDeg}
              focalSigma={cam.focalSigma}
              principal={cam.principal}
              keySigma={0.0015}
              trust={session.features.checks.properties.trust}
              units={units}
              lines={lines}
              overlayMeshes={overlayMeshes}
              showTwin={overlay.show}
              depthNoise={depthNoise}
              twinOpacity={overlay.opacity}
              photo={photo}
              onStatus={onStatus}
              onCameraError={(m) => setCamFailed(!!m)}
              onSurveyed={onSurveyed}
            />
          ) : (
            <PlanView scene={scene} lines={lines} stats={lineStats} tolerance={tol} units={units} />
          )}

          <div className="stage-status" data-expanded={details || undefined}>
            <StatusCard
              state={lockState}
              title={stageMode === 'plan' ? 'Plan view' : LOCK_TITLE[lockState]}
              aside={stageMode === 'field' && Number.isFinite(worst) ? <span className="num">largest ±{fmtLen(worst, units)} {units}</span> : undefined}
              hint={next?.text}
              action={next?.step && flow !== next.step ? <Button size="sm" onClick={() => setFlow(next.step!)}>{next.label}</Button> : undefined}
              rows={[
                ['Key', scene.shapes.find((x) => x.key)?.label ?? '—'],
                ['Tags', status ? `${status.tagsKnown} measured, ${status.tagsSeen} in view` : '—'],
                ['Line colours', visible.length ? <span className="num">{counts.ok} green · {counts.warn} yellow · {counts.bad} red</span> : '—'],
                ['Camera', <span className="num">Focal length ±{(cam.focalSigma * 100).toFixed(cam.calibrated ? 1 : 0)}% {cam.calibrated ? 'calibrated' : 'estimated'}{source !== 'photo' ? <>, centre {cam.principal?.angle === screenAngle() ? `±${(cam.principal.sigma * 960).toFixed(1)}` : `±${(DEFAULT_CONFIG.principalSigma * 960).toFixed(0)} estimated`} px</> : null}</span>],
              ]}
              expanded={details}
              onToggle={stageMode === 'field' ? () => setDetails((d) => !d) : undefined}
              details={<LockDetails status={status} focal={status?.focal} onResurvey={resurveyTag} />}
            />
          </div>

          <div className="stage-controls">
            <span className="stage-setup">
              <Button size="sm" onClick={() => setFlow('key')} title="Key, twin, lines, checks and session">
                <SettingsAdjust /> Setup
              </Button>
            </span>
            <Segmented<'field' | 'plan'>
              ariaLabel="View"
              value={stageMode}
              onChange={setStageMode}
              options={[{ value: 'field', label: 'Field', title: 'Live aligned view' }, { value: 'plan', label: 'Plan', title: 'Plan with dimensions' }]}
            />
            {stageMode === 'field' && (
              <Segmented<Source>
                ariaLabel="Mode"
                value={source}
                onChange={(v) => { setSource(v); if (v === 'photo' && !photo) photoRef.current?.click() }}
                options={[
                  { value: 'camera', label: 'Key', title: 'Live camera, aligned on the key' },
                  { value: 'free', label: 'Free', title: 'Live camera that follows the room after it aligns on the key' },
                  { value: 'photo', label: 'Photo', title: 'Align to a photo' },
                ]}
              />
            )}
            {stageMode === 'field' && (
              <Button
                size="sm"
                pressed={overlay.show && overlayMeshes.length > 0}
                disabled={!overlayMeshes.length}
                onClick={() => setOverlay({ show: !overlay.show })}
                title={overlayMeshes.length ? 'Show or hide the 3D twin on the view' : 'Align a twin in step 2 to show it on the view'}
              >
                {overlay.show && overlayMeshes.length ? <View /> : <ViewOff />} Twin
              </Button>
            )}
            {stageMode === 'field' && source === 'free' && (
              <Button size="sm" pressed={depthState.status === 'open'} onClick={() => setDepthOpen(true)} title="Connect a depth camera or LiDAR">
                <Connect /> Depth
              </Button>
            )}
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) setPhoto(f); e.currentTarget.value = '' }} />
          </div>

          <div className="plate stage-legend px-3 py-2 text-[11px]">
            <div className="mb-1.5 flex justify-between text-[var(--stage-text-2)]"><span>95% error</span><span>{units}</span></div>
            <div className="ryg" />
            <div className="num mt-1 flex justify-between"><span>0</span><span>{fmtLen(tol.green, units)}</span><span>{fmtLen(tol.yellow, units)}</span></div>
          </div>
        </main>

        {flow && (
          <StepDialog step={flow} lamps={lamps} onStep={setFlow} onClose={() => setFlow(null)}>
            {panel}
          </StepDialog>
        )}
      </div>

      <FlowStepper variant="dock" current={flow} lamps={lamps} onOpen={setFlow} />

      {guide && <GuideModal profile={profile} onClose={() => setGuide(false)} />}
      {depthOpen && <DepthDialog kind={depthKind} onKind={setDepthKind} onClose={() => setDepthOpen(false)} />}
      {sheet && <TagSheet tags={session.features.tagMap.properties.tags} onClose={() => {
        setSheet(false)
        // Reopen the step after this event: the key or click that closed the sheet must not act on the dialog.
        const ret = sheetReturn.current
        sheetReturn.current = null
        if (ret) setTimeout(() => setFlow(ret), 0)
      }} />}
    </div>
  )
}
