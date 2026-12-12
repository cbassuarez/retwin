import { Brand, Welcome } from './Welcome'
import { route } from './publicPages'
import { canCapture, captureCheck, checkResult, type PendingCheck } from '../lib/checks'
import { Book, Connect, SettingsAdjust, View, ViewOff } from './icons'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fieldTolerance, grade, profileLines } from '../lib/layout'
import { profileById } from '../lib/profiles'
import { stockById } from '../lib/tape'
import type { KeyScene, TagPlacement } from '../lib/scene'
import { calibrationUpdate } from '../lib/intrinsics'
import { centeredOffset } from '../lib/fieldDisplay'
import { screenAngle } from '../lib/gravity'
import { DEFAULT_CONFIG } from '../lib/keying'
import { importTransfer } from '../lib/transfer'
import { floorScene } from '../lib/floorMap'
import { fieldAccess } from '../lib/fieldAccess'
import { ReportReview } from './ReportReview'
import { needsExport, newSession, requestPersistence, storageErrorMessage, store, SessionWriter, twinOverlay, type SessionThing, type TwinOverlaySetting } from '../lib/session'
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
import { PlanDesk } from './PlanDesk'
import { TagSheet } from './TagSheet'
import type { OverlayMesh } from './TwinOverlay'
import { Button, fmtLen, Section, Segmented, StatusCard, type LampState, type LockState } from './ui'

// three.js and the scan loaders load only when a twin is used.
const TwinPanel = lazy(() => import('./panels/TwinPanel').then((m) => ({ default: m.TwinPanel })))

const LOCK_TITLE: Record<LockState, string> = { idle: 'Not started', searching: 'Not aligned', settling: 'Almost aligned', holding: 'Alignment interrupted', locked: 'Aligned', room: 'Room preview', lost: 'Alignment lost' }

function freshSession(profileId: string) {
  const s = newSession(profileId)
  s.features.layout.properties.lines = profileLines(profileById(profileId))
  return s
}

export default function App() {
  const [page, setPage] = useState(route)
  useEffect(() => {
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (theme) theme.content = page === 'work' || page === 'start' ? '#ffffff' : '#0059bd'
  }, [page])
  const [ready, setReady] = useState(false)
  const device = useMemo(() => matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 540px)'), [])
  const [phone, setPhone] = useState(device.matches)
  useEffect(() => {
    const resize = () => setPhone(device.matches)
    device.addEventListener('change', resize)
    return () => device.removeEventListener('change', resize)
  }, [device])
  const [session, setSession] = useState<SessionThing | null>(null)
  const [sessions, setSessions] = useState<SessionThing[]>([])
  const [persistent, setPersistent] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [resurvey, setResurvey] = useState<{ id: number; n: number } | null>(null)
  // The open flow step, or null when the stage has the whole window.
  const [flow, setFlow] = useState<StepId | null>(null)
  const checking = useRef(false)
  checking.current = flow === 'check'
  const [captured, setCaptured] = useState<PendingCheck | null>(null)
  const [details, setDetails] = useState(false)
  const [source, setSource] = useState<Source>('camera')
  const [photo, setPhoto] = useState<File | null>(null)
  const [status, setStatus] = useState<FieldStatus | null>(null)
  const [stageMode, setStageMode] = useState<'field' | 'plan'>('plan')
  const [scans, setScansState] = useState<LiveScan[]>([])
  const [sheet, setSheet] = useState(false)
  // The step to go back to when the tag sheet closes (the sheet is a full page, so the step dialog closes under it).
  const sheetReturn = useRef<StepId | null>(null)
  const [guide, setGuide] = useState(false)
  // Free mode: an optional depth camera or LiDAR (through a Foxglove bridge).
  const [depthOpen, setDepthOpen] = useState(false)
  const [cameraAttempt, setCameraAttempt] = useState(0)
  const [camFailed, setCamFailed] = useState(false)
  const [depthKind, setDepthKindState] = useState<DepthKind>(() => {
    try { return localStorage.getItem('retwin.depthKind') === 'tof' ? 'tof' : 'stereo' }
    catch { return 'stereo' }
  })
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

  const changeView = (mode: 'field' | 'plan') => {
    if (stageMode === mode) return
    if (mode === 'field' && !fieldAccess(session).allowed) { setFlow('save'); return }
    setStageMode(mode)
    setStatus(null)
    setCamFailed(false)
    setDetails(false)
  }

  useEffect(() => {
    const navigate = () => {
      setPage(route())
      setStageMode('plan')
      setDetails(false)
      setStatus(null)
      setCamFailed(false)
      setGuide(false)
      setDepthOpen(false)
      setSheet(false)
      if (route() !== 'work') setFlow(null)
      else document.title = 'retwin · Workspace'
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  const generation = useRef(0)
  const pendingSave = useRef(false)
  const writer = useRef<SessionWriter>()
  const stored = useRef<SessionThing>()
  const savedPlacement = useRef<string>()
  const committing = useRef(false)
  // A zero-delay autosave can still lose a placement when the tab is reloaded
  // as the dialog closes. Keep the form until its transaction has completed.
  const commit = useCallback<AppCtx['commit']>(async (change, files) => {
    const source = sessionRef.current
    if (!source || !writer.current || source.attributes.handoff?.kind === 'report' || committing.current) {
      throw Error('Wait for the current save to finish.')
    }
    const copy = structuredClone(source)
    change(copy)
    committing.current = true
    try {
      await writer.current.save(copy, files)
      if (sessionRef.current === source) stored.current = copy
      void refreshList().catch(e => setSaveError(storageErrorMessage(e)))
      // A camera calibration can arrive while the transaction is pending.
      // Reapply the same edit to that newer state without replacing it.
      setSession(current => {
        if (current === source) return copy
        if (!current || current.thingId !== source.thingId) return current
        const updated = structuredClone(current)
        change(updated)
        return updated
      })
      setSaveError(null)
    } catch (e) {
      const message = storageErrorMessage(e)
      setSaveError(message)
      throw Error(message)
    } finally {
      committing.current = false
    }
  }, [])
  const openSession = useCallback(async (s: SessionThing, initialStep: StepId | null = null, prepared?: LiveScan) => {
    if (committing.current) { setSaveError('Finish saving the current reading first.'); return false }
    const ticket = ++generation.current
    const previous = sessionRef.current
    if (pendingSave.current && previous && writer.current && previous.thingId !== s.thingId) {
      try { await writer.current.save(structuredClone(previous)) }
      catch (e) { setSaveError(storageErrorMessage(e)); location.hash = 'work'; setFlow('save'); return false }
      if (ticket !== generation.current) return false
    }
    setCaptured(null)
    setFlow(initialStep)
    setStageMode('plan')
    setDetails(false)
    setCamFailed(false)
    setPhoto(null)
    setSource('camera')
    setStatus(null)
    setScansState(prepared ? [prepared] : [])
    writer.current = new SessionWriter(s)
    stored.current = structuredClone(s)
    setSession(stored.current)
    setSaveError(null)
    location.hash = 'work'
    void requestPersistence().then(setPersistent)
    if (prepared) { void refreshList().catch(e=>setSaveError(storageErrorMessage(e))); return }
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
        if (ticket !== generation.current) return
        setScansState((all) => (all.some((x) => x.meta.id === meta.id) ? all : [...all, { meta, object: loaded.object }]))
      } catch (e) {
        console.warn('scan reload failed', meta.name, e)
      }
    }
  }, [])

  const createSession = useCallback(async (profileId: string) => {
    const s = freshSession(profileId)
    try {
      await store.saveSession(s)
      if (await openSession(s, 'key') === false) return
      await refreshList()
    } catch (e) { setSaveError(storageErrorMessage(e)) }
  }, [openSession, refreshList])

  const importSession = async (t: SessionThing) => {
    const copy = await importTransfer(t, session ? [session,...sessions] : sessions, async (id) => !!(await store.getBlob(id)))
    const existing = sessions.find(s => s.thingId === copy.thingId)
    if (existing && (committing.current || (pendingSave.current && session?.thingId === copy.thingId)))
      throw Error('Finish saving this job before replacing it.')
    if (existing &&
      !confirm('Replace this local session with the file? Export the local session first to keep both versions.')) return
    await store.saveSession(copy, existing)
    await refreshList()
    await openSession(copy)
  }

  useEffect(() => {
    let cancelled = false
    void store.listSessions().catch((e) => {
      if (!cancelled) setSaveError(storageErrorMessage(e))
      return [] as SessionThing[]
    }).then((list) => {
      if (cancelled) return
      setSessions(list)
      setReady(true)
      if (route() === 'work' && !sessionRef.current) {
        if (list[0]) void openSession(list[0])
        else location.replace('#start')
      }
    })
    return () => { cancelled = true }
  }, [openSession])

  useEffect(() => { if (flow !== 'check') setCaptured(null) }, [flow])

  const activeWriter = writer.current
  useEffect(() => activeWriter?.watch(setSaveError), [activeWriter])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!pendingSave.current && !committing.current) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  // Autosave.
  useEffect(() => {
    if (!session || session === stored.current || session.attributes.handoff?.kind === 'report') { pendingSave.current = false; return }
    pendingSave.current = true
    const placement = JSON.stringify([session.thingId, session.features.site.properties.floorMap,
      session.features.checks.properties.entries.length])
    const immediate = savedPlacement.current !== placement
    const t = setTimeout(async () => {
      if (committing.current || sessionRef.current !== session) return
      try {
        if (!writer.current) return
        const copy = structuredClone(session)
        await writer.current.save(copy)
        if (sessionRef.current === session) {
          pendingSave.current = false
          savedPlacement.current = placement
          stored.current = copy
          setSession(current => current === session ? copy : current)
          setSaveError(null)
        }
        await refreshList()
      } catch (e) {
        setSaveError(storageErrorMessage(e))
      }
    }, immediate ? 0 : 600)
    return () => clearTimeout(t)
  }, [session, refreshList])

  // ---- derived ------------------------------------------------------------------------------------
  const sceneJson = session
    ? JSON.stringify(floorScene(session) ?? {shapes:session.features.key.properties.scene.shapes,
        tags:session.features.tagMap.properties.tags, floorToCenter:session.features.site.properties.floorToCenter})
    : ''
  const scene = useMemo<KeyScene | null>(() => {
    if (!sceneJson) return null
    return JSON.parse(sceneJson)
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
    if (!s || committing.current || checking.current) return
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
    if (!f || checking.current || committing.current || src === 'photo' || performance.now() - focalApplied.current < 3000) return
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
        const offset = centeredOffset(pr, f.L)
        c.principal = {
          origin: 'image-center', dx: offset.dx + up.dx, dy: offset.dy + up.dy!,
          sigma: up.principalSigma!, angle, calibrated: !!up.principalDone,
        }
      }
    })
  }, [patch])

  const checks = useMemo(() => session && checkResult(session), [session])
  if (page !== 'work') {
    return <Welcome page={page} ready={ready} sessions={sessions} onOpen={s=>void openSession(s)} recent={session ?? sessions[0]}
      onResume={() => {
        if (session) location.hash = 'work'
        else if (sessions[0]) void openSession(sessions[0])
      }}
      onImport={importSession}
      onLayout={openSession}
      onNew={(id) => void createSession(id)} />
  }
  if (!ready || !session || !scene || !checks) {
    return <div className="grid min-h-[100dvh] place-items-center text-[13px] text-[var(--text-3)]">Wait for the session.</div>
  }

  if (session.attributes.handoff?.kind === 'report') return <ReportReview session={session} sessions={sessions}
    onOpen={s=>void openSession(s)} onClose={()=>{ location.hash='home' }} />
  const units = session.attributes.units
  const profile = profileById(session.attributes.profileId, units)
  const tol = fieldTolerance(session.features.key.properties.tolerance)
  const lines = session.features.layout.properties.lines
  const cam = session.features.camera.properties
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  // The twin overlay setting is part of the session, so it stays as the user left it.
  const overlay = twinOverlay(session)
  const setOverlay = (o: Partial<TwinOverlaySetting>) => patch((d) => { d.features.twin.properties.overlay = { ...twinOverlay(d), ...o } })
  const resurveyTag = (id: number) => {
    const seed = session.features.key.properties.scene.tags.find((t) => t.id === id)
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
  const ctx: AppCtx = { session, profile, scene, status, source, units, patch, commit, scans, setScans, openTagSheet: () => { sheetReturn.current = flow; setFlow(null); setSheet(true) }, resurveyTag }

  const lineStats = status?.lines ?? {}
  const visible = Object.values(lineStats).filter((x) => x.visible && Number.isFinite(x.max))
  const worst = visible.length ? Math.max(...visible.map((x) => x.max)) : NaN
  const counts = { ok: 0, warn: 0, bad: 0 }
  for (const v of visible) counts[grade(v.max, tol)]++
  const blocked = !!saveError || !!checks.issue || checks.fail
  const preview = source === 'photo' || (status?.state === 'locked' && !cam.calibrated)
  const lockState: LockState = stageMode === 'plan' ? 'idle' : blocked ? 'lost' :
    preview ? 'settling' : status?.state ?? 'idle'
  const checkHint = checks.coverageHint || (checks.needsGreen ? (checks.floor ? 'Include a green floor point.' : 'Include a green point.') : 'Tap a white ring at a new location.')
  const layoutReady = lines.some((l) => l.source !== 'profile')
  const practice = profile.id === 'tutorial'
  const twinKeyed = session.features.twin.properties.scans.some((m) => m.toKey)
  const exportDue = needsExport(session, persistent)
  const lamps: Record<StepId, LampState> = {
    key: blocked ? 'bad' : lockState === 'locked' ? 'ok' : status?.state === 'room' ? 'info' : status?.state === 'lost' ? 'bad' : status?.state === 'settling' ? 'info' : 'off',
    twin: twinKeyed ? 'ok' : 'off',
    lines: visible.length ? (counts.bad ? 'bad' : counts.warn ? 'warn' : 'ok') : 'off',
    check: checks.fail ? 'bad' : checks.pass ? 'ok' : checks.count ? 'warn' : 'off',
    save: saveError ? 'bad' : exportDue ? 'warn' : 'off',
  }

  const tags = scene.tags
  // What to do now, in one sentence, and the step that does it.
  const nextStep = (): { text: string; place?:boolean; step?: StepId; label?: string; run?: () => void } | null => {
    if (saveError) return { text: 'Saving stopped. Preserve your work before continuing.', step: 'save', label: 'Open session' }
    if (checks.issue) return {text: checks.issue, step:'key',label:'Review setup'}
    if (checks.fail) return { text: 'Stop. Check the measurements and correct the setup before taping.', step:'check', label:'Review checks' }
    if (stageMode === 'plan') {
      if (checks.pass && session.attributes.handoff?.kind==='field') return {text:'The measured checks passed. Return this record to the planner.',step:'save',label:'Return field report'}
      if (checks.count) return { text: checks.pass ? 'Sampled points passed. Verify each mark on site.' : checks.points >= 5 ? checkHint : `${checks.points} of 5 points checked.`, step: 'check', label: 'Review checks' }
      if (!practice && !layoutReady) {
        if (twinKeyed && scans.length) return { text: 'Confirm the floor and cut the section.', step: 'twin', label: 'Cut section' }
        return { text: scans.length ? (profile.id === 'wall' ? 'Select the bottom edge of a wall.' : 'Select the matching rim in the scan.') : 'Load a scan to make the floor outline.', step: 'twin', label: scans.length ? 'Align twin' : 'Load scan' }
      }
      if (scene.floorOnly) return {text:'Check your placement and keep four measured floor tags in view.',label:'Start camera',run:()=>changeView('field')}
      if (phone && !practice && lines.some(l=>l.plane==='floor' && l.pts.length>1)) return {text:'Preview the fit or mark the floor with a tape measure. No printing needed.',place:true,label:'Place in room'}
      if (phone || practice) return { text: 'Check the centre height and place the printed tags.', label: 'Start camera', run: () => changeView('field') }
      return { text: 'Send this layout to your phone or print a field sheet.', step: 'save', label: 'Send plan' }
    }
    if (source === 'photo') return { text: photo ? 'Photo preview. Use the camera for tape checks.' : 'Choose a photo of the key.', label: 'Choose photo', run: () => photoRef.current?.click() }
    if (camFailed) return { text: 'Check camera permission or select Photo.', label: 'Retry camera', run: () => setCameraAttempt((i) => i + 1) }
    if (!status || status.state === 'idle') return { text: 'Wait for the camera.' }
    if (status.imu === 'mismatch') return { text: 'Camera and motion sensors disagree. Restart the camera and check a fixed mark.' }
    if (status.rejectedTags.length) return { text: 'A reference moved or disagrees with the others. Check it before continuing.', step: 'key', label: 'Check reference' }
    if (scene.floorOnly) {
      if (status.state==='lost' || status.state==='searching') return {text: status.reason || 'Stand back to see four measured floor tags.'}
      if (status.state==='holding' || status.state==='room') return {text:'Bring the floor tags back into view before measuring.'}
      if (status.state!=='locked' || status.moving) return {text:status.flags[0] || 'Hold still with the floor tags in view.'}
      if(!cam.calibrated) return {text:'Walk around the floor tags. Pause at each new angle to calibrate.'}
      if(!checks.pass) return {text:checkHint,step:'check',label:'Record a check'}
      return {text:'Verify each corner against the drawing.',step:'save',label:'Return field report'}
    }
    if (status.state === 'searching') return { text: status.tagsSeen ? 'Move back until all of the key is in view.' : 'Point the camera at the key and a start tag.' }
    if (status.state === 'holding') return { text: 'Something blocks the view. Hold the phone still.' }
    if (status.state === 'room') return { text: 'Preview only. Bring the reference back into view before measuring.' }
    if (status.state === 'lost') return { text: status.reason ? `${status.reason}. Keep a tag and the key in view.` : 'Keep a tag and the key in view.' }
    if (status.state === 'settling') {
      if (status.flags.length) return { text: status.flags[0], step: 'key', label: 'Check key' }
      return { text: 'Hold the phone still.' }
    }
    if (status.moving) return { text: 'Hold still. If the view stays unstable, move to one side of the key.' }
    if (tags.some((t) => t.status !== 'surveyed')) return { text: 'Walk slowly around the key. Stop at each step. This adds the start tags to the tag map.' }
    if (!cam.calibrated || !(cam.principal?.calibrated && cam.principal.angle === screenAngle())) return { text: 'Continue to walk around the key. Stop at each step. This calibrates the camera.' }
    if (counts.bad) return { text: 'Red lines are outside tolerance. Move closer, or put floor tags near them.' }
    if (!practice && !layoutReady) return { text: 'Make the floor outline from the scan.', step: 'twin', label: twinKeyed ? 'Cut section' : 'Align twin' }
    if (!visible.length) return { text: 'Move a tape line into view.' }
    if (!checks.pass) return { text: `${checks.points} distinct points checked. ${checkHint}`, step: 'check', label: 'Record a check' }
    if (!counts.ok) return { text: 'Move closer until a line is green.' }
    if (exportDue) return { text: 'Export this session before you stop.', step: 'save', label: 'Export' }
    return { text: 'Use green guides. Verify each corner against the plan.' }
  }
  const next = nextStep()

  const panel = (
    <>
      {flow === 'key' && (scene.floorOnly ? <Section title="Floor placement">
        <p>Using {tags.length} measured tags. Return to Plan and choose Edit placement to check the map or use the wall instead.</p>
        <Button onClick={()=>{setFlow(null);changeView('plan')}}>Return to plan</Button>
      </Section> : <KeyPanel ctx={ctx} />)}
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
      {flow === 'check' && <CheckPanel ctx={ctx} captured={captured} onRetake={() => setFlow(null)} />}
      {flow === 'save' && (
        <SessionPanel
          ctx={ctx}
          sessions={sessions}
          persistent={persistent}
          saveError={saveError}
          onOpen={(s) => void openSession(s)}
          onNew={(id) => void createSession(id)}
          onDelete={async (s) => {
            try {
              await store.deleteSession(s)
              await refreshList()
            } catch (e) { setSaveError(storageErrorMessage(e)) }
          }}
          onImport={importSession}
        />
      )}
    </>
  )

  return (
    <div className="app-shell">
      <header className="app-header">
        <Brand />
        <span className="app-header-sep" aria-hidden />
        <button type="button" className="app-desc app-session" onClick={() => setFlow('save')} title="Session">{session.attributes.name}</button>
        <FlowStepper variant="header" current={flow} lamps={lamps} onOpen={setFlow} />
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setGuide(true)} ariaLabel="Guide"><Book /> <span className="hide-sm">Guide</span></Button>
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
              key={session.thingId + (source === 'photo' ? '-photo' : '-live') + cameraAttempt}
              evidenceKey={checks.evidenceKey}
              blocked={blocked}
              calibrated={cam.calibrated}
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
              keySigma={scene.floorOnly ? Math.max(.002,...scene.tags.map(t=>t.sigma)) : 0.0015}
              trust={session.features.checks.properties.trust}
              units={units}
              lines={lines}
              overlayMeshes={overlayMeshes}
              showTwin={overlay.show}
              depthNoise={depthNoise}
              twinOpacity={overlay.opacity}
              photo={photo}
              onPoint={(line, mark) => {
                if (blocked || !canCapture(source, status)) return
                setCaptured(captureCheck(session, line, mark))
                setFlow('check')
              }}
              onStatus={onStatus}
              onCameraError={(m) => setCamFailed(!!m)}
              onSurveyed={onSurveyed}
            />
          ) : (
            <PlanDesk key={session.thingId + lines.map(l => l.id).join(',')} ctx={ctx} unsaved={!!saveError} next={next} step={setFlow} start={() => changeView('field')} />
          )}

          {stageMode === 'field' && <>
          <div className="stage-status" data-mode={stageMode} data-expanded={details || undefined}>
            <StatusCard
              state={lockState}
              title={blocked ? 'Stop · Review setup' : camFailed ? 'No camera' : source === 'photo' ? 'Photo preview' :
                preview ? 'Tracking · Uncalibrated' : LOCK_TITLE[lockState]}
              aside={stageMode === 'field' && Number.isFinite(worst) ? <span className="num">largest ±{fmtLen(worst, units)} {units}</span> : undefined}
              hint={next?.text}
              action={next?.run ? <Button size="sm" onClick={next.run}>{next.label}</Button> : next?.step && flow !== next.step ? <Button size="sm" onClick={() => setFlow(next.step!)}>{next.label}</Button> : undefined}
              rows={[
                ['Reference', scene.floorOnly ? 'Measured floor' : scene.shapes.find((x) => x.key)?.label ?? '—'],
                ['Tags', status ? `${status.tagsKnown} measured, ${status.tagsSeen} in view` : '—'],
                ['Line colours', visible.length ? <span className="num">{counts.ok} green · {counts.warn} yellow · {counts.bad} red</span> : '—'],
                ['Camera', <span className="num">Focal length ±{(cam.focalSigma * 100).toFixed(cam.calibrated ? 1 : 0)}% {cam.calibrated ? 'calibrated' : 'estimated'}{source !== 'photo' ? <>, centre {cam.principal?.angle === screenAngle() ? `±${(cam.principal.sigma * 960).toFixed(1)}` : `±${(DEFAULT_CONFIG.principalSigma * 960).toFixed(0)} estimated`} px</> : null}</span>],
              ]}
              expanded={stageMode === 'field' && details}
              onToggle={stageMode === 'field' ? () => setDetails((d) => !d) : undefined}
              details={<LockDetails status={status} focal={status?.focal} onResurvey={resurveyTag} />}
            />
          </div>

          <div className="stage-controls">
            <span className="stage-setup">
              <Button size="sm" onClick={() => setFlow('key')} title="Key, twin, lines, checks and session">
                <SettingsAdjust /> Advanced
              </Button>
            </span>
            <Segmented<'field' | 'plan'>
              ariaLabel="View"
              value={stageMode}
              onChange={changeView}
              options={[{ value: 'field', label: 'Field', title: 'Live aligned view' }, { value: 'plan', label: 'Plan', title: 'Plan with dimensions' }]}
            />
            {stageMode === 'field' && (
              <Segmented<Source>
                ariaLabel="Mode"
                value={source}
                onChange={(v) => { if (v !== source) { setSource(v); setStatus(null); setDetails(false) } if (v === 'photo') photoRef.current?.click() }}
                options={[
                  { value: 'camera', label: 'Live', title: 'Live camera, aligned on the key' },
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
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) { setStatus(null); setPhoto(f) } e.currentTarget.value = '' }} />
          </div>
          </>}

          {stageMode === 'field' && <div className="plate stage-legend px-3 py-2 text-[11px]">
            <div className="mb-1.5 flex justify-between text-[var(--stage-text-2)]"><span>95% error</span><span>{units}</span></div>
            <div className="ryg" />
            <div className="num mt-1 flex justify-between"><span>0</span><span>{fmtLen(tol.green, units)}</span><span>{fmtLen(tol.yellow, units)}</span></div>
          </div>}
        </main>

        {flow && (
          <StepDialog practice={practice} stage={stageMode} step={flow} lamps={lamps} onStep={setFlow} onClose={() => setFlow(null)}>
            {panel}
          </StepDialog>
        )}
      </div>

      <FlowStepper variant="dock" current={flow} lamps={lamps} onOpen={setFlow} />

      {guide && <GuideModal floorGuide={stageMode==='plan' && !practice && !scene.floorOnly && lines.some(l=>l.plane==='floor')} floorOnly={scene.floorOnly} profile={profile} onClose={() => setGuide(false)} />}
      {depthOpen && <DepthDialog units={units} kind={depthKind} onKind={setDepthKind} onClose={() => setDepthOpen(false)} />}
      {sheet && <TagSheet units={units} tags={scene.tags} onClose={() => {
        setSheet(false)
        // Reopen the step after this event: the key or click that closed the sheet must not act on the dialog.
        const ret = sheetReturn.current
        sheetReturn.current = null
        if (ret) setTimeout(() => setFlow(ret), 0)
      }} />}
    </div>
  )
}
