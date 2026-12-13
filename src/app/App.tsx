import { accountReturn, accountsEnabled } from './accountClient'
import { Brand, Welcome } from './Welcome'
import { LanguageMenu } from './LanguageMenu'
import { coverageHintText, fieldIssueText } from '../i18n/field'
import { useSyncExternalStore } from 'react'
import { t as tr, languagePreference, subscribeLanguage, displayMeasure } from '../i18n'
import { route } from './publicPages'
import { usePageEscape, useToolPages } from './useToolPages'
import { followPages } from './navigation'
import { ReceivePlan, useIncomingPlan } from './ReceivePlan'
import { PageTurn } from './PageTurn'
import { sourceNotice } from './sourceNotice'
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
import { planId } from '../lib/lineage'
import { FieldLicense, FieldStart } from './FieldLicense'
import { fieldConfig } from './FieldLicenseClient'
import { ReportReview } from './ReportReview'
import { needsExport, newSession, requestPersistence, storageErrorMessage, store, SessionWriter, twinOverlay, type SessionThing, type TwinOverlaySetting } from '../lib/session'
import type { AppCtx, LiveScan } from './ctx'
import FieldStage, { type FieldStatus, type Source } from './FieldStage'
import { FlowStepper, StepPage, STEPS, type StepId } from './StepPage'
import { GuideModal } from './GuideModal'
import { DepthDialog, useDepthLink, type DepthKind } from './DepthDialog'
import { DEPTH_NOISE } from '../lib/depth/sampler'
import { LockDetails } from './LockDetails'
import { CheckPanel } from './panels/CheckPanel'
import { KeyPanel } from './panels/KeyPanel'
import { LinesPanel } from './panels/LinesPanel'
import { SessionPanel } from './panels/SessionPanel'
import { PlanDesk } from './PlanDesk'
import { layoutEvent, requestCamera, requestTape } from './tapeIntent'
import { roomGuide } from '../lib/roomGuide'
import { inShell, webSales } from '../lib/appClip'
import { TagSheet } from './TagSheet'
import type { OverlayMesh } from './TwinOverlay'
import { Button, fmtLen, Section, Segmented, StatusCard, type LampState, type LockState } from './ui'

// three.js and the scan loaders load only when a twin is used.
const Account = lazy(() => import('./Account'))
const TwinPanel = lazy(() => import('./panels/TwinPanel').then((m) => ({ default: m.TwinPanel })))

const LOCK_TITLE: Record<LockState, string> = { idle: 'Not started', searching: 'Not aligned', settling: 'Almost aligned', holding: 'Alignment interrupted', locked: 'Aligned', room: 'Room preview', lost: 'Alignment lost' }

function freshSession(profileId: string) {
  const s = newSession(profileId)
  s.features.layout.properties.lines = profileLines(profileById(profileId))
  return s
}

export default function App() {
  // Rerender in place. Remounting would discard unsaved drafts and active camera state.
  const language = useSyncExternalStore(subscribeLanguage, languagePreference, languagePreference)
  const [page, setPage] = useState(route)
  const [returning] = useState(accountReturn)
  const pages = useToolPages()
  const { current: tool, reset: resetPages } = pages
  const [returnStatus, setReturnStatus] = useState(returning?.status)
  const account = tool === 'account' ? 'open' : returnStatus
  const openAccount = accountsEnabled ? () => pages.navigate('account') : undefined
  const closeAccount = () => returnStatus ? setReturnStatus(undefined) : pages.back()
  useEffect(() => {
    if (!returning) return
    const url = new URL(location.href)
    url.searchParams.delete('account')
    history.replaceState(history.state, '', url)
    try { sessionStorage.removeItem('retwin.returnLayout') } catch { /* Browser storage is optional. */ }
  }, [returning])
  const incoming = useIncomingPlan()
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
  const report = session?.attributes.handoff?.kind === 'report'
  useEffect(() => {
    if (page === 'work' && !report) document.title = tool === 'settings' ? tr('Settings') + ' · retwin' : tr('retwin · Workspace')
  }, [page, language, report, tool])
  const [sessions, setSessions] = useState<SessionThing[]>([])
  const [persistent, setPersistent] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [resurvey, setResurvey] = useState<{ id: number; n: number } | null>(null)
  // Setup can open a new layout directly on a step before #work is committed.
  const [initialFlow, setInitialFlow] = useState<StepId | null>(null)
  const toolStep = STEPS.find(s => s.id === tool)?.id
  const flow = toolStep ?? initialFlow
  const closeStep = () => toolStep ? pages.back() : setInitialFlow(null)
  const finishSteps = () => toolStep ? pages.done() : setInitialFlow(null)
  const checking = useRef(false)
  checking.current = flow === 'check'
  const [captured, setCaptured] = useState<PendingCheck | null>(null)
  const [details, setDetails] = useState(false)
  const [source, setSource] = useState<Source>('camera')
  const [photo, setPhoto] = useState<File | null>(null)
  const [status, setStatus] = useState<FieldStatus | null>(null)
  const [stageMode, setStageMode] = useState<'field' | 'plan'>('plan')
  const [activePlan, setActivePlan] = useState<string>()
  const [scans, setScansState] = useState<LiveScan[]>([])
  const [sheet, setSheet] = useState(false)
  const [guide, setGuide] = useState(false)
  // Free mode: an optional depth camera or LiDAR (through a Foxglove bridge).
  const [depthOpen, setDepthOpen] = useState(false)
  usePageEscape(sheet || guide || depthOpen ? undefined : account ? closeAccount :
    tool === 'placement' ? undefined : flow ? closeStep : tool ? pages.back : undefined)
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
    resetPages()
    setStageMode(mode)
    setStatus(null)
    setCamFailed(false)
    setDetails(false)
  }

  useEffect(() => followPages(next => {
    resetPages()
    setReturnStatus(undefined)
    setPage(next)
    setStageMode('plan')
    setDetails(false)
    setStatus(null)
    setCamFailed(false)
    setGuide(false)
    setDepthOpen(false)
    setSheet(false)
    if (next === 'home') void refreshList().catch(e=>setSaveError(storageErrorMessage(e)))
    if (next !== 'work') setInitialFlow(null)
  }), [refreshList, resetPages])

  const generation = useRef(0)
  const pendingSave = useRef(false)
  const writer = useRef<SessionWriter>()
  const stored = useRef<SessionThing>()
  const savedPlacement = useRef<string>()
  const committing = useRef(false)
  // A zero-delay autosave can still lose a placement when the tab is reloaded
  // as the page closes. Keep the form until its transaction has completed.
  const commit = useCallback<AppCtx['commit']>(async (change, files) => {
    const source = sessionRef.current
    if (!source || !writer.current || source.attributes.handoff?.kind === 'report' || committing.current) {
      throw Error(tr("Wait for the current save to finish."))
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
    if (committing.current) { setSaveError(tr("Finish saving the current reading first.")); return false }
    const ticket = ++generation.current
    const previous = sessionRef.current
    if (pendingSave.current && previous && writer.current && previous.thingId !== s.thingId) {
      try { await writer.current.save(structuredClone(previous)) }
      catch (e) { setSaveError(storageErrorMessage(e)); location.hash = 'work'; setInitialFlow('save'); return false }
      if (ticket !== generation.current) return false
    }
    setCaptured(null)
    resetPages()
    if (previous) setReturnStatus(undefined)
    setInitialFlow(initialStep)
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
    setPage('work')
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
        if (!files.length) {
          if (!meta.blobs.length && meta.name === 'Example exhibit' && s.attributes.handoff?.kind === 'field') {
            const exhibit = (await import('../lib/exampleExhibit')).phoneExhibit(s)
            if (ticket !== generation.current) return
            if (exhibit) setScansState([exhibit])
          }
          continue
        }
        const { loadScanFiles } = await import('../lib/loaders')
        const loaded = await loadScanFiles(files)
        if (loaded.name === 'Example exhibit') await (await import('../lib/exampleExhibit')).restoreExhibit(files, loaded.object)
        if (ticket !== generation.current) return
        setScansState((all) => (all.some((x) => x.meta.id === meta.id) ? all : [...all, { meta, object: loaded.object }]))
      } catch (e) {
        console.warn(tr("scan reload failed"), meta.name, e)
      }
    }
  }, [resetPages])

  // The model step and the camera's model sheet open a saved layout at its tape picker.
  const openModel = useCallback((s: SessionThing) => {
    // Only a layout with floor lines has a tape step. Any other opens at its next step.
    if (roomGuide(s)) requestTape(s.thingId)
    if (sessionRef.current?.thingId === s.thingId) location.hash = 'work'
    else void openSession(s)
  }, [openSession])
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      void store.listSessions().then(list => { const s = list.find(x => x.thingId === id); if (s) openModel(s) })
    }
    window.addEventListener(layoutEvent, open)
    return () => window.removeEventListener(layoutEvent, open)
  }, [openModel])

  const createSession = useCallback(async (profileId: string) => {
    const s = freshSession(profileId)
    try {
      await store.saveSession(s)
      if (await openSession(s, 'key') === false) return
      await refreshList()
    } catch (e) { setSaveError(storageErrorMessage(e)) }
  }, [openSession, refreshList])

  // In the iPhone app and App Clip, a received plan opens in the camera. A plan
  // from Safari on the same phone replaces its earlier copy without asking:
  // Safari keeps the layout, and the App Clip only runs its camera.
  const importSession = async (t: SessionThing, handoff: { camera?: boolean; replace?: boolean } = {}) => {
    const copy = await importTransfer(t, session ? [session,...sessions] : sessions, async (id) => !!(await store.getBlob(id)))
    const existing = sessions.find(s => s.thingId === copy.thingId)
    if (existing && (committing.current || (pendingSave.current && session?.thingId === copy.thingId)))
      throw Error(tr("Finish saving this job before replacing it."))
    if (existing && !handoff.replace &&
      !confirm(tr("Replace this local session with the file? Export the local session first to keep both versions."))) return
    await store.saveSession(copy, existing)
    await refreshList()
    if (handoff.camera && roomGuide(copy)) requestCamera(copy.thingId)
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
    })
    return () => { cancelled = true }
  }, [])

  // A direct #work visit and Resume from a separately loaded About page
  // both need the stored layout before the workspace can be shown.
  useEffect(() => {
    if (page !== 'work' || !ready || session || stored.current) return
    const resume = sessions.find(s => s.thingId === returning?.layout) ?? sessions[0]
    if (resume) void openSession(resume)
    else location.replace(returning ? '#home' : '#start')
  }, [page, ready, session, sessions, openSession, returning])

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
    // Intrinsics self-calibration (focal length, optical center), applied round by round with an
    // honest claim: see calibrationUpdate. The optical center is calibrated on the live camera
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
  if (ready && account) return <PageTurn scene="account"><Suspense fallback={<p role="status">{tr('Loading…')}</p>}>
    <Account status={account} current={page === 'work' && session ? session : undefined}
      canLeave={() => !pendingSave.current && !committing.current && !(session && saveError)}
      onOpen={importSession} onClose={closeAccount} />
  </Suspense></PageTurn>
  if (page !== 'work') {
    return <PageTurn scene={page}><Welcome onAccount={openAccount} page={page} ready={ready} sessions={sessions} onOpen={s=>void openSession(s)} recent={session ?? sessions[0]}
      storageError={saveError}
      onResume={() => {
        if (session) location.hash = 'work'
        else if (sessions[0]) void openSession(sessions[0])
      }}
      onImport={importSession}
      onLayout={openSession}
      onNew={(id) => void createSession(id)} />
      {incoming.hash && <ReceivePlan key={incoming.hash} hash={incoming.hash} ready={ready} direct={incoming.camera}
        onImport={plan => importSession(plan, { camera: inShell(), replace: incoming.camera })} onClose={incoming.close} />}
    </PageTurn>
  }
  if (!ready || !session || !scene || !checks) {
    return <PageTurn scene="loading"><div className="grid min-h-[100dvh] place-items-center text-[13px] text-[var(--text-3)]">{tr("Wait for the session.")}</div></PageTurn>
  }

  if (session.attributes.handoff?.kind === 'report') return <PageTurn scene="report" project={session.thingId}><ReportReview session={session} sessions={sessions}
    onOpen={s=>void openSession(s)} onClose={()=>{ location.hash='home' }} /></PageTurn>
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
  const ctx: AppCtx = { session, profile, scene, status, source, units, patch, commit, scans, setScans, openTagSheet: () => setSheet(true), resurveyTag }

  const lineStats = status?.lines ?? {}
  const visible = Object.values(lineStats).filter((x) => x.visible && Number.isFinite(x.max))
  const worst = visible.length ? Math.max(...visible.map((x) => x.max)) : NaN
  const counts = { ok: 0, warn: 0, bad: 0 }
  for (const v of visible) counts[grade(v.max, tol)]++
  const blocked = !!saveError || !!checks.issue || checks.fail
  const preview = source === 'photo' || (status?.state === 'locked' && !cam.calibrated)
  const lockState: LockState = stageMode === 'plan' ? 'idle' : blocked ? 'lost' :
    preview ? 'settling' : status?.state ?? 'idle'
  const checkHint = coverageHintText(checks.coverageHint || '', tr) || (checks.needsGreen ? (checks.floor ? tr("Include a green floor point.") : tr("Include a green point.")) : tr("Tap a white ring at a new location."))
  const layoutReady = lines.some((l) => l.source !== 'profile')
  const practice = profile.id === 'tutorial'
  const twinKeyed = session.features.twin.properties.scans.some((m) => m.toKey)
  const sourceNote = sourceNotice(session)
  const exportDue = needsExport(session, persistent)
  const lamps: Record<StepId, LampState> = {
    key: blocked ? 'bad' : lockState === 'locked' ? 'ok' : status?.state === 'room' ? 'info' : status?.state === 'lost' ? 'bad' : status?.state === 'settling' ? 'info' : 'off',
    twin: sourceNote ? 'warn' : twinKeyed ? 'ok' : 'off',
    lines: visible.length ? (counts.bad ? 'bad' : counts.warn ? 'warn' : 'ok') : 'off',
    check: checks.fail ? 'bad' : checks.pass && !sourceNote ? 'ok' : checks.count ? 'warn' : 'off',
    save: saveError ? 'bad' : exportDue ? 'warn' : 'off',
  }

  const tags = scene.tags
  // No job gate in the app or the App Clip: only a web purchase could open it (docs/pricing.md).
  const fieldPending = !!fieldConfig && webSales() && stageMode === 'field' && !practice && source !== 'photo' && activePlan !== planId(session)
  const aligned = () => !flow && !sheet && !guide && !depthOpen && !blocked && !camFailed && layoutReady &&
    cam.calibrated && counts.ok > 0 && !counts.bad && canCapture(source, status) &&
    (scene.floorOnly || (!!cam.principal?.calibrated && cam.principal.angle === screenAngle() &&
      tags.every(t => t.status === 'surveyed')))
  // What to do now, in one sentence, and the step that does it.
  const nextStep = (): { text: string; place?:boolean; send?:boolean; step?: StepId; label?: string; run?: () => void } | null => {
    if (saveError) return { text: tr("Saving stopped. Preserve your work before continuing."), step: 'save', label: tr("Open session") }
    if (checks.issue) return {text: fieldIssueText(checks.issue, tr), step:'key',label:tr("Review setup")}
    if (checks.fail) return { text: tr("Stop. Check the measurements and correct the setup before taping."), step:'check', label:tr("Review checks") }
    if (stageMode === 'plan') {
      if (checks.pass && session.attributes.handoff?.kind==='field') return {text:tr("The measured checks passed. Return this record to the planner."),step:'save',label:tr("Return field report")}
      if (checks.count) return { text: checks.pass ? tr("Sampled points passed. Verify each mark on site.") : checks.points >= 5 ? checkHint : tr('{count} of 5 points checked.', { count: checks.points }), step: 'check', label: tr("Review checks") }
      if (!practice && !layoutReady) {
        if (twinKeyed && scans.length) return { text: tr("Confirm the floor and cut the section."), step: 'twin', label: tr("Cut section") }
        return { text: scans.length ? (profile.id === 'wall' ? tr("Select the bottom edge of a wall.") : tr("Select the matching rim in the scan.")) : tr("Load a scan to make the floor outline."), step: 'twin', label: scans.length ? tr("Align twin") : tr("Load scan") }
      }
      if (scene.floorOnly) return {text:tr("Check your placement and keep four measured floor tags in view."),label:tr("Start camera"),run:()=>changeView('field')}
      // Camera placement is the default for every layout, the tutorial included. Printed
      // tags remain for wall-only lines. The floor plan opens only from Advanced.
      if (phone && lines.some(l=>l.plane==='floor' && l.pts.length>1)) return {text:tr("Point your phone at a clear space to see the fit."),place:true,label:tr("Choose tape")}
      if (phone) return { text: tr("Check the center height and place the printed tags."), label: tr("Start camera"), run: () => changeView('field') }
      return { text: tr("Open the layout on your phone to place the tape in the room."), send:true, label: tr("Send to phone") }
    }
    if (source === 'photo') return { text: photo ? tr("Photo preview. Use the camera for tape checks.") : tr("Choose a photo of the key."), label: tr("Choose photo"), run: () => photoRef.current?.click() }
    if (camFailed) return { text: tr("Check camera permission or select Photo."), label: tr("Retry camera"), run: () => setCameraAttempt((i) => i + 1) }
    if (!status || status.state === 'idle') return { text: tr("Wait for the camera.") }
    if (status.imu === 'mismatch') return { text: tr("Camera and motion sensors disagree. Restart the camera and check a fixed mark.") }
    if (status.rejectedTags.length) return { text: tr("A reference moved or disagrees with the others. Check it before continuing."), step: 'key', label: tr("Check reference") }
    if (scene.floorOnly) {
      if (status.state==='lost' || status.state==='searching') return {text: status.reason ? tr(status.reason) : tr("Stand back to see four measured floor tags.")}
      if (status.state==='holding' || status.state==='room') return {text:tr("Bring the floor tags back into view before measuring.")}
      if (status.state!=='locked' || status.moving) return {text:status.flags[0] || tr("Hold still with the floor tags in view.")}
      if(!cam.calibrated) return {text:tr("Walk around the floor tags. Pause at each new angle to calibrate.")}
      if(!checks.pass) return {text:checkHint,step:'check',label:tr("Record a check")}
      return {text:tr("Verify each corner against the drawing."),step:'save',label:tr("Return field report")}
    }
    if (status.state === 'searching') return { text: status.tagsSeen ? tr("Move back until all of the key is in view.") : tr("Point the camera at the key and a start tag.") }
    if (status.state === 'holding') return { text: tr("Something blocks the view. Hold the phone still.") }
    if (status.state === 'room') return { text: tr("Preview only. Bring the reference back into view before measuring.") }
    if (status.state === 'lost') return { text: status.reason ? tr('{reason}. Keep a tag and the key in view.', { reason: tr(status.reason) }) : tr("Keep a tag and the key in view.") }
    if (status.state === 'settling') {
      if (status.flags.length) return { text: status.flags[0], step: 'key', label: tr("Check key") }
      return { text: tr("Hold the phone still.") }
    }
    if (status.moving) return { text: tr("Hold still. If the view stays unstable, move to one side of the key.") }
    if (tags.some((t) => t.status !== 'surveyed')) return { text: tr("Walk slowly around the key. Stop at each step. This adds the start tags to the tag map.") }
    if (!cam.calibrated || !(cam.principal?.calibrated && cam.principal.angle === screenAngle())) return { text: tr("Continue to walk around the key. Stop at each step. This calibrates the camera.") }
    if (counts.bad) return { text: tr("Red lines are outside tolerance. Move closer, or put floor tags near them.") }
    if (!practice && !layoutReady) return { text: tr("Make the floor outline from the scan."), step: 'twin', label: twinKeyed ? tr("Cut section") : tr("Align twin") }
    if (!visible.length) return { text: tr("Move a tape line into view.") }
    if (!checks.pass) return { text: tr('{count} distinct points checked. {hint}', { count: checks.points, hint: checkHint }), step: 'check', label: tr("Record a check") }
    if (!counts.ok) return { text: tr("Move closer until a line is green.") }
    if (exportDue) return { text: tr("Export this session before you stop."), step: 'save', label: tr("Export") }
    if (sourceNote) return { text: tr("Verify each corner against the drawing.") }
    return { text: tr("Use green guides. Verify each corner against the plan.") }
  }
  const next = nextStep()
  const spatial=stageMode==='plan' && !scene.floorOnly && lines.some(l=>l.plane==='floor' && l.pts.length>1)

  const panel = (
    <>
      {flow === 'key' && (scene.floorOnly ? <Section title={tr("Floor placement")}>
        <p>{tr('Using {n} measured tags. Return to Plan and choose Edit placement to check the map or use the wall instead.', { n: tags.length })}</p>
        <Button onClick={()=>{finishSteps(); changeView('plan')}}>{tr("Return to plan")}</Button>
      </Section> : <KeyPanel ctx={ctx} />)}
      {flow === 'twin' && (
        <>
          <Suspense fallback={<p className="text-[13px] text-muted">{tr("Loading…")}</p>}>
            <TwinPanel ctx={ctx} />
          </Suspense>
          {scans.length > 0 && (
            <Section title={tr("Twin overlay")}>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={overlay.show} onChange={() => setOverlay({ show: !overlay.show })} />
                  {tr("Show")}
                </label>
                <input aria-label={tr("Twin opacity")} type="range" min={0.05} max={0.9} step={0.05} value={overlay.opacity} onChange={(e) => setOverlay({ opacity: Number(e.currentTarget.value) })} className="flex-1 accent-[var(--accent)]" />
                <span className="num w-10 text-right text-[12px]">{Math.round(overlay.opacity * 100)}%</span>
              </div>
            </Section>
          )}
        </>
      )}
      {flow === 'lines' && <LinesPanel ctx={ctx} />}
      {flow === 'check' && <CheckPanel ctx={ctx} captured={captured} onRetake={closeStep} />}
      {flow === 'save' && fieldConfig && webSales() && !saveError && <div className="sec"><FieldLicense config={fieldConfig} /></div>}
      {flow === 'save' && (
        <SessionPanel
          ctx={ctx}
          sessions={sessions}
          persistent={persistent}
          saveError={saveError && tr(saveError)}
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

  const openStep = (id: StepId) => {
    if (initialFlow) setInitialFlow(id)
    else pages.navigate(id, !!toolStep)
  }
  const plannerStep = stageMode === 'plan' && flow
  const toolPage = tool === 'settings' || tool === 'placement' || tool === 'tags'
  const hideChrome = toolPage || flow
  const sceneName = flow ? 'workflow' : (toolPage || tool === 'floor') ? tool : stageMode
  const workflow = flow && <StepPage practice={practice} stage={stageMode} step={flow} lamps={lamps}
    onStep={openStep} onClose={closeStep} onReview={finishSteps}>
    {panel}
  </StepPage>
  return (
    <PageTurn scene={sceneName} project={session.thingId}>
    <div className="app-shell">
      {!hideChrome && <header className="app-header">
        <Brand />
        <span className="app-header-sep" aria-hidden />
        <button type="button" className="app-desc app-session" onClick={() => openStep('save')} title={tr("Session")}>{session.attributes.name}</button>
        {!spatial && <FlowStepper variant="header" current={flow} lamps={lamps} onOpen={openStep} />}
        <span className="flex-1" />
        {stageMode==='plan' && <Button size="sm" variant="ghost" id="workspace-settings" ariaLabel={tr("Settings")} title={tr("Settings")}
          onClick={()=>tool === 'floor' ? pages.back() : pages.navigate('settings')}>
          <SettingsAdjust/><span className="hide-sm">{tr("Settings")}</span>
        </Button>}
        <Button size="sm" variant="ghost" onClick={() => setGuide(true)} ariaLabel={tr("Guide")}><Book /> <span className="hide-sm">{tr("Guide")}</span></Button>
        <LanguageMenu />
      </header>}
      {saveError && (
        <div className="app-alert" role="alert">
          <span>{saveError.startsWith('The app cannot save: ') ? tr('The app cannot save: {detail}', {detail:saveError.slice('The app cannot save: '.length)}) : tr(saveError)}</span>
          <Button size="sm" onClick={() => openStep('save')}>{tr("Open session")}</Button>
        </div>
      )}

      <div className="app-body" data-field-step={stageMode === 'field' && flow || undefined}>
        {plannerStep ? workflow : <div className={toolPage ? 'tool-stage' : 'stage'} role={toolPage || flow ? undefined : 'main'} aria-label={toolPage || flow ? undefined : tr("Work view")}>
          {stageMode === 'field' ? (
            <FieldStage
              key={session.thingId + (source === 'photo' ? '-photo' : '-live') + cameraAttempt}
              evidenceKey={checks.evidenceKey}
              blocked={blocked}
              calibrated={cam.calibrated}
              alignmentPreview={fieldPending}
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
                if (!flow) openStep('check')
              }}
              onStatus={onStatus}
              onCameraError={(m) => setCamFailed(!!m)}
              onSurveyed={onSurveyed}
            />
          ) : (
            <PlanDesk onAccount={openAccount} pages={pages} spatial={spatial} key={session.thingId + lines.map(l => l.id).join(',')} ctx={ctx} unsaved={!!saveError} next={next} step={openStep} start={() => changeView('field')} />
          )}

          {stageMode === 'field' && !flow && <>
          <div className="stage-status" data-mode={stageMode} data-expanded={details || undefined}>
            <StatusCard
              state={lockState}
              title={blocked ? tr("Stop · Review setup") : camFailed ? tr("No camera") : source === 'photo' ? tr("Photo preview") :
                preview ? tr("Tracking · Uncalibrated") : tr(LOCK_TITLE[lockState])}
              aside={stageMode === 'field' && Number.isFinite(worst) ? <span className="num">{tr("largest ±")}{displayMeasure(fmtLen(worst, units))} {units}</span> : undefined}
              hint={sourceNote && !blocked ? [sourceNote, next?.text].filter(Boolean).join(' ') : next?.text}
              action={<>
                {next?.run ? <Button size="sm" onClick={next.run}>{next.label}</Button> : next?.step && flow !== next.step ? <Button size="sm" onClick={() => openStep(next.step!)}>{next.label}</Button> : undefined}
                {fieldPending && fieldConfig && <FieldStart key={planId(session)} config={fieldConfig} session={session}
                  aligned={aligned} onStarted={() => setActivePlan(planId(session))} onLicense={() => openStep('save')} />}
              </>}
              rows={[
                [tr("Reference"), scene.floorOnly ? tr("Measured floor") : scene.shapes.find((x) => x.key)?.label ?? '—'],
                [tr("Tags"), status ? tr('{n} measured, {seen} in view', { n: status.tagsKnown, seen: status.tagsSeen }) : '—'],
                [tr("Line colors"), visible.length ? <span className="num">{counts.ok} {tr("green ·")} {counts.warn} {tr("yellow ·")} {counts.bad} {tr("red")}</span> : '—'],
                [tr("Camera"), <span className="num">{tr("Focal length ±")}{(cam.focalSigma * 100).toFixed(cam.calibrated ? 1 : 0)}% {tr(cam.calibrated ? 'calibrated' : 'estimated')}{source !== 'photo' ? <>{tr(", center")} {cam.principal?.angle === screenAngle() ? `±${(cam.principal.sigma * 960).toFixed(1)}` : `±${(DEFAULT_CONFIG.principalSigma * 960).toFixed(0)} ${tr('estimated')}`} px</> : null}</span>],
              ]}
              expanded={stageMode === 'field' && details}
              onToggle={stageMode === 'field' ? () => setDetails((d) => !d) : undefined}
              details={<LockDetails status={status} focal={status?.focal} onResurvey={resurveyTag} />}
            />
          </div>

          <div className="stage-controls">
            <span className="stage-setup">
              <Button size="sm" onClick={() => openStep('key')} title={tr("Key, twin, lines, checks and session")}>
                <SettingsAdjust /> {tr("Advanced")}
              </Button>
            </span>
            <Segmented<'field' | 'plan'>
              ariaLabel={tr("View")}
              value={stageMode}
              onChange={changeView}
              options={[{ value: 'field', label: tr("Field"), title: tr("Live aligned view") }, { value: 'plan', label: tr("Plan"), title: tr("Plan with dimensions") }]}
            />
            {stageMode === 'field' && (
              <Segmented<Source>
                ariaLabel={tr("Mode")}
                value={source}
                onChange={(v) => { if (v !== source) { setSource(v); setStatus(null); setDetails(false) } if (v === 'photo') photoRef.current?.click() }}
                options={[
                  { value: 'camera', label: tr("Live"), title: tr("Live camera, aligned on the key") },
                  { value: 'free', label: tr("Free"), title: tr("Live camera that follows the room after it aligns on the key") },
                  { value: 'photo', label: tr("Photo"), title: tr("Align to a photo") },
                ]}
              />
            )}
            {stageMode === 'field' && (
              <Button
                size="sm"
                pressed={overlay.show && overlayMeshes.length > 0}
                disabled={!overlayMeshes.length}
                onClick={() => setOverlay({ show: !overlay.show })}
                title={overlayMeshes.length ? tr("Show or hide the 3D twin on the view") : tr("Align a twin in step 2 to show it on the view")}
              >
                {overlay.show && overlayMeshes.length ? <View /> : <ViewOff />} {tr("Twin")}
              </Button>
            )}
            {stageMode === 'field' && source === 'free' && (
              <Button size="sm" pressed={depthState.status === 'open'} onClick={() => setDepthOpen(true)} title={tr("Connect a depth camera or LiDAR")}>
                <Connect /> {tr("Depth")}
              </Button>
            )}
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) { setStatus(null); setPhoto(f) } e.currentTarget.value = '' }} />
          </div>
          </>}

          {stageMode === 'field' && !flow && <div className="plate stage-legend px-3 py-2 text-[11px]">
            <div className="mb-1.5 flex justify-between text-[var(--stage-text-2)]"><span>{tr("95% error")}</span><span>{units}</span></div>
            <div className="ryg" />
            <div className="num mt-1 flex justify-between"><span>0</span><span>{fmtLen(tol.green, units)}</span><span>{fmtLen(tol.yellow, units)}</span></div>
          </div>}
        </div>}
        {stageMode === 'field' && workflow}
      </div>

      {!hideChrome && !spatial&&<FlowStepper variant="dock" current={flow} lamps={lamps} onOpen={openStep} />}

      {guide && <GuideModal floorGuide={stageMode==='plan' && !practice && !scene.floorOnly && lines.some(l=>l.plane==='floor')} floorOnly={scene.floorOnly} profile={profile} onClose={() => setGuide(false)} />}
      {depthOpen && <DepthDialog units={units} kind={depthKind} onKind={setDepthKind} onClose={() => setDepthOpen(false)} />}
      {sheet && <TagSheet units={units} tags={scene.tags} onClose={() => setSheet(false)} />}
    </div>
    </PageTurn>
  )
}
