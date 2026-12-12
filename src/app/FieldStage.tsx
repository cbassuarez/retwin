import { warningText } from '../i18n/guidance'
import { t as tr } from '../i18n'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { project, type Intrinsics, type Pose } from '../lib/camera'
import { fieldIntrinsics, fieldViewport, type PrincipalOffset } from '../lib/fieldDisplay'
import type { IntrinsicsEstimate } from '../lib/intrinsics'
import { FieldFrames, stableLock, usableSolve } from '../lib/fieldFrames'
import { screenAngle } from '../lib/gravity'
import { DEFAULT_CONFIG, intrinsicSigmas, type BandReport } from '../lib/keying'
import { stockById, type TapeStock } from '../lib/tape'
import { GRADE_MAX_RATE, requestMotion, startMotion, takeTurn, type MotionState } from '../lib/gravity'
import { logSO3, m3, v3, type Mat3, type Vec2, type Vec3 } from '../lib/linalg'
import type { Tolerance } from '../lib/profiles'
import { centerlinePolyline, type KeyScene, type TagPlacement } from '../lib/scene'
import type { LayoutLine } from '../lib/session'
import type { KeyWorkerIn, KeyWorkerOut, SurveyItem } from '../worker/key.worker'
import { drawTapeLane, type LaneMemo } from './lanes'
import type { OverlayMesh } from './TwinOverlay'
import { depthLink } from '../lib/depth/foxglove'
import type { DepthNoise } from '../lib/depth/sampler'

// three.js loads with the first twin shown on the view.
const TwinOverlay = lazy(() => import('./TwinOverlay'))
import { Button, type LockState } from './ui'

/** Key: live camera, aligned on the key. Free: live camera that follows the room once aligned. */
export type Source = 'camera' | 'free' | 'photo'

export interface LineStat {
  /** Worst visible error, and the specific point marked on the guide. */
  max: number
  mark?: { X: Vec3; predicted: number; displayed: number; fraction: number; pixel: Vec2 }
  visible: boolean
}

export interface FieldStatus {
  state: LockState
  source?: Source
  recheck?: () => boolean
  /** Deadline on the performance.now() clock for acting on this camera image. */
  expiresAt?: number
  tagsSeen: number
  tagsKnown: number
  edgeFound: number
  rmsPx: number
  consistency: number
  settled: number
  flags: string[]
  remeasure?: (number | undefined)[]
  reason?: string
  ms: number
  survey: SurveyItem[]
  gravity: boolean
  /** Phone IMU: checked against the camera's own estimate of down before it is trusted. */
  imu: 'none' | 'checking' | 'ok' | 'inverted' | 'mismatch'
  /** Per taped key shape: which edge is on the mark, the real tape width, contrast. */
  bands: BandReport[]
  /** Tags the recheck is ignoring because they disagree with everything else. */
  rejectedTags: number[]
  /** True while showing the last good lock through a brief dropout. */
  holding: boolean
  /** Live camera turning (gyro): lines are drawn ungraded until still. */
  moving: boolean
  focal: IntrinsicsEstimate | null
  lines: Record<string, LineStat>
  procSize: [number, number]
}

interface Props {
  evidenceKey: string
  blocked: boolean
  calibrated: boolean
  alignmentPreview?: boolean
  /** The session's tape stock, and a calipered width that overrides its label. */
  stock: TapeStock
  customStock?: TapeStock
  tapeWidth?: number
  /** Bumped each time a tag should be re-surveyed. */
  resurvey?: { id: number; n: number } | null
  source: Source
  scene: KeyScene
  tolerance: Tolerance
  hfovDeg: number
  focalSigma: number
  /** Calibrated optical centre (fractions of the long side), valid at one screen angle. */
  principal?: PrincipalOffset & { sigma: number; angle: number }
  keySigma: number
  trust: number
  units: 'in' | 'mm'
  lines: LayoutLine[]
  overlayMeshes: OverlayMesh[]
  showTwin: boolean
  twinOpacity: number
  /** Free mode: depth from a connected depth camera or LiDAR, with its noise; null when off. */
  depthNoise: DepthNoise | null
  photo: File | null
  onPoint: (line: LayoutLine, mark: NonNullable<LineStat['mark']>) => void
  onStatus: (s: FieldStatus) => void
  /** The camera could not start (null again when it does). */
  onCameraError?: (message: string | null) => void
  onSurveyed: (tags: TagPlacement[]) => void
}

const PROC_W = 960

/** Processing size: the long side is PROC_W in either orientation, aspect kept. */
function procDims(vw: number, vh: number): [number, number] {
  return vw >= vh ? [PROC_W, Math.round((PROC_W * vh) / vw)] : [Math.round((PROC_W * vw) / vh), PROC_W]
}

export default function FieldStage(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const procRef = useRef<HTMLCanvasElement | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const frames = useRef(new FieldFrames())
  const watchdog = useRef<number | undefined>(undefined)
  const lastRes = useRef<Extract<KeyWorkerOut, { type: 'result' }> | null>(null)
  const procSize = useRef<[number, number]>([PROC_W, 540])
  const kRef = useRef<Intrinsics>(fieldIntrinsics(PROC_W, 540, p.hfovDeg))
  const motion = useRef<MotionState>({ down: null, moving: false, rate: 0, available: false })
  const lineStats = useRef<Record<string, LineStat>>({})
  const props = useRef(p)
  props.current = p
  const [camError, setCamError] = useState<string | null>(null)
  const [needsMotion, setNeedsMotion] = useState(false)
  const [motionNote, setMotionNote] = useState<string | null>(null)
  const [, force] = useState(0)
  const statusAt = useRef(0)
  const wasCheckable = useRef(false)
  /** Consecutive good solves: lock state is about measurement quality, not about holding still. */
  const goodRun = useRef(0)
  /** Lane grade memory (hysteresis), so a line on a threshold does not flicker. */
  const laneMemo = useRef<LaneMemo>(new Map())
  /** IMU sign check: browsers disagree on the sign of accelerationIncludingGravity. */
  const imu = useRef<{ sign: 0 | 1 | -1 | 'mismatch'; votes: number[] }>({ sign: 0, votes: [] })
  const turn = useRef<{ R: Mat3 | null; t: number; rate: number }>({ R: null, t: 0, rate: 0 })
  /**
   * Live camera turning faster than lines can be graded (gyro, or the camera's own pose when no
   * gyro). Grey above the limit, graded again only below 5/6 of it: a hand hovering near the
   * limit does not blink, and the safe side of the threshold is never relaxed.
   */
  const turning = useRef(false)
  const turningNow = () => {
    const rate = Math.max(motion.current.rate, turn.current.rate)
    turning.current = props.current.source !== 'photo' && rate > (turning.current ? GRADE_MAX_RATE * (5 / 6) : GRADE_MAX_RATE)
    return turning.current
  }
  const [overlayPose, setOverlayPose] = useState<{ pose: Pose; K: Intrinsics } | null>(null)

  const live = p.source !== 'photo'
  const post = (m: KeyWorkerIn, transfer: Transferable[] = []) => workerRef.current?.postMessage(m, transfer)

  // Free mode with a depth sensor: each new depth image goes to the worker (transferred, no copy).
  useEffect(() => {
    const noise = p.depthNoise
    if (p.source !== 'free' || !noise) return
    return depthLink.onImage((img) => post({ type: 'depth', width: img.width, height: img.height, buffer: img.z.buffer as ArrayBuffer, noise }, [img.z.buffer as ArrayBuffer]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.source, p.depthNoise])

  function clearFrame(reason?: string, newStream = false) {
    window.clearTimeout(watchdog.current)
    frames.current.reset(newStream)
    goodRun.current = 0
    turn.current = { R: null, t: 0, rate: 0 }
    turning.current = false
    laneMemo.current.clear()
    lineStats.current = {}
    wasCheckable.current = false
    statusAt.current = 0
    if (!lastRes.current) return
    lastRes.current = null
    draw()
    setOverlayPose(null)
    props.current.onStatus({
      state: reason ? 'lost' : 'searching', reason, tagsSeen: 0, tagsKnown: 0, edgeFound: 0,
      rmsPx: NaN, consistency: NaN, settled: 0, flags: [], ms: 0, survey: [], gravity: false,
      imu: 'none', bands: [], rejectedTags: [], holding: false, moving: false, focal: null,
      lines: {}, procSize: procSize.current,
    })
  }

  function loseFrame() {
    clearFrame(tr("Waiting for a fresh camera image"))
    post({ type: 'reset' })
  }

  // ---- worker ------------------------------------------------------------------------------
  useEffect(() => {
    const w = new Worker(new URL('../worker/key.worker.ts', import.meta.url), { type: 'module' })
    workerRef.current = w
    w.postMessage({ type: 'init', K: kRef.current, scene: props.current.scene, cfg: { focalSigma: props.current.focalSigma, keySigma: props.current.keySigma } } satisfies KeyWorkerIn)
    w.onmessage = (ev: MessageEvent<KeyWorkerOut>) => {
      const m = ev.data
      const at = frames.current.receive(m.id, performance.now())
      if (m.type === 'error') {
        console.error(m.message)
        if (at !== undefined || m.id === -1) loseFrame()
        return
      }
      if (at === undefined) return
      if (at === null) { loseFrame(); return }
      if (live) {
        window.clearTimeout(watchdog.current)
        watchdog.current = window.setTimeout(loseFrame, Math.ceil(frames.current.expiresAt - performance.now()))
      }
      lastRes.current = m
      // Turn rate seen by the camera itself, for phones that deny motion access.
      if (m.res.ok && m.res.sol) {
        const now = at, tr = turn.current
        if (tr.R && now - tr.t < 1000) tr.rate = (v3.norm(logSO3(m3.mul(m.res.sol.pose.R, m3.transpose(tr.R)))) * 180) / Math.PI / Math.max(0.03, (now - tr.t) / 1000)
        else tr.rate = 0
        tr.R = m.res.sol.pose.R; tr.t = now
      }
      const usable = usableSolve(m.res, m.free?.mode)
      goodRun.current = usable && !turningNow() && !motion.current.moving ? goodRun.current + 1 : 0
      // Vote on the IMU's sign using frames solved without it.
      const md = motion.current.down
      if (props.current.source !== 'photo' && md && imu.current.sign === 0 && m.res.ok && m.res.sol && !m.res.usedGravity) {
        const R = m.res.sol.pose.R
        imu.current.votes.push(md[0] * -R[1] + md[1] * -R[4] + md[2] * -R[7])
        if (imu.current.votes.length >= 5) {
          const v = [...imu.current.votes].sort((a, b) => a - b)[2]
          imu.current.sign = v > 0.97 ? 1 : v < -0.97 ? -1 : 'mismatch'
        }
      }
      if (live && usable && imu.current.sign !== 'mismatch' && !props.current.blocked && m.ready.length)
        props.current.onSurveyed(m.ready)
      draw()
      publish()
    }
    w.onerror = () => clearFrame(tr("Camera processing stopped"))
    const hide = () => { if (live && document.hidden) loseFrame() }
    document.addEventListener('visibilitychange', hide)
    const stop = () => { if (live) loseFrame() }
    window.addEventListener('pagehide', stop)
    window.addEventListener('orientationchange', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('orientationchange', stop)
      document.removeEventListener('visibilitychange', hide)
      window.clearTimeout(watchdog.current)
      w.terminate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (live) clearFrame()
    post({ type: 'scene', scene: p.scene })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.scene, p.source])
  useLayoutEffect(() => {
    if (live) clearFrame()
  }, [p.evidenceKey, p.blocked])
  useEffect(() => { if (p.resurvey) post({ type: 'resurvey', id: p.resurvey.id }) }, [p.resurvey])

  // Camera changes (calibration, manual, rotation) re-key without restarting the camera. The
  // calibrated optical centre is used only at the screen angle it was measured at (it turns with
  // the phone); elsewhere the centre is assumed, with the default uncertainty.
  const principalNow = () => {
    const pr = props.current.principal
    return pr && pr.angle === screenAngle() && props.current.source !== 'photo' ? pr : null
  }
  const setK = (w: number, h: number) => {
    if (live) clearFrame()
    procSize.current = [w, h]
    const pr = principalNow()
    kRef.current = fieldIntrinsics(w, h, props.current.hfovDeg, pr)
    post({ type: 'intrinsics', K: kRef.current, cfg: { focalSigma: props.current.focalSigma, principalSigma: pr?.sigma ?? DEFAULT_CONFIG.principalSigma } })
  }
  useEffect(() => {
    const [w, h] = procSize.current
    setK(w, h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.hfovDeg, p.focalSigma, p.principal?.dx, p.principal?.dy, p.principal?.sigma, p.principal?.angle, p.principal?.origin])

  // ---- sources -------------------------------------------------------------------------------
  useEffect(() => {
    let cancelFrame: (() => void) | undefined
    let stream: MediaStream | null = null
    let stopMotion: (() => void) | null = null
    const events = new AbortController()
    let alive = true
    clearFrame(undefined, true)
    imu.current = { sign: 0, votes: [] }
    post({ type: 'reset' })
    setCamError(null)
    props.current.onCameraError?.(null)

    if (live) {
      ;(async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          })
          if (!alive) { stream.getTracks().forEach((t) => t.stop()); return }
          const v = videoRef.current!
          const interrupt = () => { if (alive) loseFrame() }
          for (const track of stream.getVideoTracks()) {
            track.addEventListener('ended', interrupt, { signal: events.signal })
            track.addEventListener('mute', interrupt, { signal: events.signal })
          }
          for (const event of ['pause', 'waiting', 'emptied', 'ended'])
            v.addEventListener(event, interrupt, { signal: events.signal })
          v.srcObject = stream
          await v.play()
          if (!alive) return
          let [W, H] = procDims(v.videoWidth || 1280, v.videoHeight || 720)
          let orientation = screenAngle()
          setK(W, H)
          procRef.current ??= document.createElement('canvas')
          procRef.current.width = W
          procRef.current.height = H
          const ctx = procRef.current.getContext('2d', { willReadFrequently: true })!
          stopMotion = startMotion((m) => {
            motion.current = m
            if (goodRun.current && (m.moving || turningNow())) {
              goodRun.current = 0
              draw()
              publish()
            }
          })
          setNeedsMotion(typeof (globalThis as unknown as { DeviceMotionEvent?: { requestPermission?: unknown } }).DeviceMotionEvent?.requestPermission === 'function')
          const schedule = () => {
            if (typeof v.requestVideoFrameCallback === 'function') {
              const handle = v.requestVideoFrameCallback(loop)
              cancelFrame = () => v.cancelVideoFrameCallback(handle)
            } else {
              const handle = requestAnimationFrame(loop)
              cancelFrame = () => cancelAnimationFrame(handle)
            }
          }
          const loop = (now: number, meta?: VideoFrameCallbackMetadata) => {
            if (!alive) return
            // The phone rotated (iOS swaps the stream's dimensions): new image geometry, so the
            // processing size and intrinsics follow and the lock starts again.
            // A half turn also invalidates a calibrated principal point.
            const nvw = v.videoWidth, nvh = v.videoHeight, angle = screenAngle()
            if (nvw && nvh && (angle !== orientation || Math.abs(nvw / nvh - W / H) > 0.02)) {
              orientation = angle
              ;[W, H] = procDims(nvw, nvh)
              procRef.current!.width = W
              procRef.current!.height = H
              setK(W, H)
            }
            const at = Math.min(meta?.captureTime ?? now, meta?.presentationTime ?? now, now)
            const id = !document.hidden && !v.paused && !v.ended && v.readyState >= 2 &&
              stream?.getVideoTracks().some(t => t.enabled && !t.muted && t.readyState === 'live')
              ? frames.current.begin(meta?.mediaTime ?? v.currentTime, at)
              : undefined
            if (id !== undefined) {
              ctx.drawImage(v, 0, 0, W, H)
              const img = ctx.getImageData(0, 0, W, H)
              post(
                {
                  type: 'frame', id, width: W, height: H, buffer: img.data.buffer, gravity: imuGravity(), moving: motion.current.moving,
                  free: props.current.source === 'free', gyro: takeTurn(),
                },
                [img.data.buffer],
              )
            }
            schedule()
          }
          schedule()
        } catch (e) {
          stream?.getTracks().forEach((t) => t.stop())
          if (!alive) return
          setCamError(e instanceof Error ? e.message : String(e))
          props.current.onCameraError?.(e instanceof Error ? e.message : String(e))
        }
      })()
    }

    if (p.source === 'photo' && p.photo) {
      ;(async () => {
        const bmp = await createImageBitmap(p.photo!)
        if (!alive) { bmp.close(); return }
        const W = Math.min(1600, bmp.width), H = Math.round((W * bmp.height) / bmp.width)
        setK(W, H)
        const c = baseRef.current!
        c.width = W; c.height = H
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(bmp, 0, 0, W, H)
        bmp.close()
        const img = ctx.getImageData(0, 0, W, H)
        const id = frames.current.begin(null, performance.now())!
        post({ type: 'frame', id, width: W, height: H, buffer: img.data.slice().buffer, moving: false })
      })()
    }

    return () => {
      alive = false
      events.abort()
      cancelFrame?.()
      stream?.getTracks().forEach((t) => t.stop())
      stopMotion?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, p.photo])

  /** Gravity for the solver, only once the IMU has agreed with the camera. */
  function imuGravity(): Vec3 | undefined {
    const d = motion.current.down
    const sign = imu.current.sign
    if (!d || sign === 0 || sign === 'mismatch') return undefined
    return [d[0] * sign, d[1] * sign, d[2] * sign]
  }

  function actionable() {
    const m = lastRes.current, video = videoRef.current
    const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0]
    return !!(live && m && !props.current.blocked && !document.hidden && video && track &&
      !video.paused && !video.ended && video.readyState >= 2 && track.enabled && !track.muted &&
      track.readyState === 'live' && performance.now() < frames.current.expiresAt &&
      usableSolve(m.res, m.free?.mode) && stableLock(goodRun.current, m.settled) &&
      !turningNow() && !motion.current.moving && imu.current.sign !== 'mismatch')
  }

  // ---- overlay -------------------------------------------------------------------------------------
  function videoAspect() {
    const v = videoRef.current
    return live && v?.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : undefined
  }

  const draw = useCallback(() => {
    const over = overRef.current, wrap = wrapRef.current
    if (!over || !wrap) return
    const rect = wrap.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (over.width !== Math.round(rect.width * dpr) || over.height !== Math.round(rect.height * dpr)) {
      over.width = Math.round(rect.width * dpr)
      over.height = Math.round(rect.height * dpr)
    }
    const ctx = over.getContext('2d')!
    // Drop last frame's clip and transform (restore on an empty stack is a no-op).
    ctx.restore()
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, over.width, over.height)
    if (!over.width || !over.height) return
    const view = fieldViewport(kRef.current, rect, videoAspect())
    // Fit in CSS coordinates first. Rounding the backing store to whole
    // device pixels must not shift the last pixel relative to the video.
    ctx.scale(over.width / rect.width, over.height / rect.height)
    ctx.beginPath()
    ctx.rect(view.left, view.top, view.width, view.height)
    ctx.clip()
    ctx.transform(view.sx, 0, 0, view.sy, view.x0, view.y0)
    const cssPx = 1 / view.sx
    const sans = (sz: number, w = 500) => `${w} ${sz * cssPx}px "IBM Plex Sans", system-ui, sans-serif`
    const cur = lastRes.current
    if (!cur || performance.now() >= frames.current.expiresAt) return
    for (const t of cur.res.tags) {
      const color = t.rejected ? '#e0102e' : t.status === 'surveyed' ? '#ffffff' : t.status === 'approx' ? '#ffd100' : '#4da3ff'
      ctx.strokeStyle = color
      ctx.lineWidth = 2 * cssPx
      ctx.beginPath()
      t.corners.forEach((c, i) => (i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1])))
      ctx.closePath()
      ctx.stroke()
      ctx.fillStyle = color
      ctx.font = sans(11)
      // The encoded first corner rotates with the print. Keep the label above
      // its image bounds and entirely inside the visible camera region.
      const caption = props.current.scene.floorOnly && !t.rejected && t.status === 'surveyed' ? String(t.id)
        : `${tr('Tag')} ${t.id} · ${tr(t.rejected ? 'not used' : t.status === 'new' ? 'new' : t.status === 'approx' ? 'start tag' : 'measured')}`
      const width = ctx.measureText(caption).width
      const left = (view.left - view.x0 + 4) / view.sx
      const right = (view.left + view.width - view.x0 - 4) / view.sx
      const top = (view.top - view.y0 + 13) / view.sy
      const bottom = (view.top + view.height - view.y0 - 4) / view.sy
      const centre = t.corners.reduce((sum,p) => sum + p[0], 0) / t.corners.length
      const above = Math.min(...t.corners.map(p => p[1])) - 5 * cssPx
      const below = Math.max(...t.corners.map(p => p[1])) + 14 * cssPx
      const x = Math.max(left, Math.min(right - width, centre - width/2))
      const y = Math.min(bottom, above < top ? below : above)
      ctx.fillStyle = 'rgba(8,16,24,.76)'
      ctx.fillRect(x-3*cssPx, y-11*cssPx, width+6*cssPx, 14*cssPx)
      ctx.fillStyle = t.rejected ? '#ffadba' : color
      ctx.fillText(caption, x, y)
    }
    const stats: Record<string, LineStat> = {}
    // Never substitute a previous camera pose for a lost observation.
    const { res } = cur
    const room = cur.free?.mode === 'room' || cur.free?.mode === 'relocalized'
    if (props.current.blocked || !res.ok || !res.sol ||
        (!room && !usableSolve(res, cur.free?.mode)) || (live && imu.current.sign === 'mismatch')) {
      lineStats.current = stats
      return
    }
    const checkable = actionable()
    const K = res.view?.K ?? kRef.current
    const sol = res.view ? { ...res.sol, pose: res.view.pose } : res.sol
    const P = props.current
    ctx.fillStyle = '#00e5ff'
    for (const e of res.edges) for (const h of e.hits) ctx.fillRect(h[0] - cssPx, h[1] - cssPx, 2 * cssPx, 2 * cssPx)
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'
    ctx.lineWidth = cssPx
    for (const sh of P.scene.shapes) strokePoly(ctx, K, sol.pose, centerlinePolyline(sh))
    const o = project(K, sol.pose, [0, 0, 0])
    const axes: [Vec3, string][] = [[[0.1, 0, 0], '#e0102e'], [[0, 0.1, 0], '#00a651'], [[0, 0, 0.1], '#0057b8']]
    if (o) for (const [X, c] of axes) {
      const e = project(K, sol.pose, X)
      if (!e) continue
      ctx.strokeStyle = c
      ctx.lineWidth = 3 * cssPx
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(e[0], e[1]); ctx.stroke()
    }
    // Tape lanes: the band of real tape at its true width on the chosen side of each line. The
    // reference edge (the one taped to the mark) is solid and heat-coloured by its 95% error.
    for (const line of P.lines) {
      const sessionStock = !line.lane?.stockId || line.lane.stockId === P.stock.id
      stats[line.id] = drawTapeLane(ctx, K, sol, line, {
        stock: sessionStock ? P.stock : stockById(line.lane!.stockId, P.customStock),
        side: line.lane?.side ?? 'center',
        towards: line.lane?.towards,
        width: sessionStock ? P.tapeWidth : undefined,
        tolerance: P.tolerance,
        focalSigma: P.focalSigma,
        intrinsics: intrinsicSigmas({ principalSigma: principalNow()?.sigma ?? DEFAULT_CONFIG.principalSigma, k1Sigma: DEFAULT_CONFIG.k1Sigma }, K),
        keySigma: P.keySigma,
        trust: P.trust,
        units: P.units,
        cssPx,
        moving: live && !room && !checkable,
        preview: !checkable || !P.calibrated,
        alignmentPreview: P.alignmentPreview,
        checkable,
        memo: laneMemo.current,
      })
    }
    lineStats.current = stats
  }, [live])

  // Hit-test the last drawn frame, not the throttled diagnostics. The video
  // and overlay both use object-contain, including any letterbox margins.
  function pickPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!actionable()) return
    const r = e.currentTarget.getBoundingClientRect()
    const view = fieldViewport(kRef.current, r, videoAspect())
    const dx = e.clientX - r.left, dy = e.clientY - r.top
    const hit = props.current.lines.flatMap((line) => {
      const mark = lineStats.current[line.id]?.mark
      if (!mark) return []
      const [x, y] = view.screen(mark.pixel)
      return [{ line, mark, distance: Math.hypot(x - dx, y - dy) }]
    }).sort((a, b) => a.distance - b.distance)[0]
    if (hit && hit.distance <= 24) props.current.onPoint(hit.line, hit.mark)
  }

  function publish() {
    const now = performance.now()
    const m = lastRes.current
    if (!m) return
    if (live && now >= frames.current.expiresAt) { loseFrame(); return }
    // Never throttle a transition out of a checkable lock.
    const checkable = actionable()
    if (live && checkable === wasCheckable.current && now - statusAt.current < 150) return
    wasCheckable.current = checkable
    statusAt.current = now
    const r = m.res
    const known = r.tags.filter((t) => t.known).length
    const sampled = r.edges.reduce((s, e) => s + e.sampled, 0)
    const edgeFound = r.edges.reduce((s, e) => s + e.found, 0) / Math.max(1, sampled)
    let state: LockState = 'searching'
    const fm = m.free?.mode
    if (r.ok && (fm === 'room' || fm === 'relocalized')) state = 'room'
    else if (r.ok) state = checkable ? 'locked' : 'settling'
    else if (r.tags.length) state = 'lost'
    const sign = imu.current.sign
    const imuState: FieldStatus['imu'] =
      props.current.source === 'photo' ? (r.usedGravity ? 'ok' : 'none') : !motion.current.down ? 'none' : sign === 0 ? 'checking' : sign === 'mismatch' ? 'mismatch' : sign === -1 ? 'inverted' : 'ok'
    // The twin overlay follows the current solution only: with no solution it hides rather than sit where the view was.
    setOverlayPose(r.sol && (checkable || (!live && usableSolve(r))) && !props.current.blocked
      ? r.view ?? {pose:r.sol.pose, K:kRef.current} : null)
    const key = props.current.evidenceKey
    props.current.onStatus({
      state, source: props.current.source,
      recheck: () => props.current.evidenceKey === key && actionable(),
      expiresAt: live ? frames.current.expiresAt : undefined,
      tagsSeen: r.tags.length,
      tagsKnown: known,
      edgeFound,
      rmsPx: r.sol?.rmsPx ?? NaN,
      consistency: r.consistency,
      settled: m.settled,
      flags: r.flags.map((message, index) => warningText(message, r.flagMessages?.[index], r.flagSizes?.[index], props.current.units)),
      remeasure: r.flags.map((_, index) => r.flagMessages?.[index]?.remeasure),
      reason: r.reason,
      ms: m.ms,
      survey: m.survey,
      gravity: r.usedGravity,
      imu: imuState,
      moving: turningNow(),
      rejectedTags: r.tags.filter((t) => t.rejected).map((t) => t.id),
      bands: r.bands ?? [],
      holding: false,
      focal: live && !props.current.blocked && usableSolve(r, fm) && !turningNow() ? m.focal : null,
      lines: lineStats.current,
      procSize: procSize.current,
    })
    force((x) => x + 1)
  }

  useEffect(() => {
    const ro = new ResizeObserver(() => draw())
    if (wrapRef.current) ro.observe(wrapRef.current)
    return () => ro.disconnect()
  }, [draw])
  useEffect(() => { draw() }, [draw, p.lines, p.tolerance, p.units, p.trust, p.alignmentPreview])
  // A still photo gets no new frames to refresh its measurement warnings.
  useEffect(() => { if (!live && lastRes.current?.res.flagSizes) publish() }, [live, p.units])

  const st = lastRes.current
  const K = kRef.current
  return (
    <div className="absolute inset-0 flex flex-col">
      <div ref={wrapRef} className="relative min-h-0 flex-1 touch-none select-none" aria-label={tr("Camera view")}>
        <video ref={videoRef} playsInline muted className={`absolute inset-0 h-full w-full object-contain ${live ? '' : 'hidden'}`} />
        <canvas ref={baseRef} className={`absolute inset-0 h-full w-full object-contain ${live ? 'hidden' : ''}`} />
        {!p.blocked && p.showTwin && overlayPose && p.overlayMeshes.length > 0 && (
          <Suspense fallback={null}>
            <TwinOverlay meshes={p.overlayMeshes} pose={overlayPose.pose} K={overlayPose.K} aspect={videoAspect()} opacity={p.twinOpacity} />
          </Suspense>
        )}
        <canvas ref={overRef} className="absolute inset-0 h-full w-full" onPointerUp={pickPoint} aria-label={tr("Select a white ring to capture a tape check")} />
        {camError && (
          <div className="plate absolute left-1/2 top-1/2 w-[min(28rem,90%)] -translate-x-1/2 -translate-y-1/2 border-l-[3px] border-l-[var(--bad)] p-3 text-[13px] leading-[19px]">
            <div className="mb-1 font-semibold">{tr("Camera unavailable")}</div>
            <div className="text-[var(--stage-text-2)]">{camError}{tr(". The camera works only on an HTTPS page, and only if the browser has permission. To align without a camera, select Photo.")}</div>
          </div>
        )}
        {needsMotion && live && (
          <div className="plate absolute z-20 bottom-4 left-1/2 w-[min(26rem,92%)] -translate-x-1/2 p-3 text-[13px] leading-[19px]">
            <div className="mb-1 font-semibold">{tr("Use the motion sensors?")}</div>
            <div className="mb-2.5 text-[var(--stage-text-2)]">{tr("Gravity shows the app which direction is down. With gravity, the app can tell a flat key from its mirror image and find the rotation of a circle. Without gravity, alignment works, but the 95% error is larger.")}</div>
            <div className="flex gap-1.5">
              <Button
                variant="primary"
                onClick={async () => {
                  const ok = await requestMotion()
                  setNeedsMotion(false)
                  if (!ok) setMotionNote('You did not give motion access. Alignment continues without gravity. To use gravity, reload the page.')
                }}
              >
                {tr("Use motion sensors")}
              </Button>
              <Button onClick={() => { setNeedsMotion(false); setMotionNote('The app does not use gravity now. To use gravity, reload the page.') }}>{tr("Not now")}</Button>
            </div>
          </div>
        )}
        {motionNote && live && (
          <div className="plate absolute z-20 bottom-4 left-1/2 flex w-[min(26rem,92%)] -translate-x-1/2 items-start gap-2 p-2.5 text-[12.5px] leading-[18px]">
            <span className="flex-1 text-[var(--stage-text-2)]">{tr(motionNote)}</span>
            <Button size="sm" variant="ghost" ariaLabel={tr("Dismiss")} onClick={() => setMotionNote(null)}>OK</Button>
          </div>
        )}
        {p.source === 'photo' && !p.photo && (
          <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--stage-text-2)]">{tr("No photo. Select Photo to choose a photo of the key.")}</div>
        )}
      </div>
      <div className="stage-bar">
        <span className="stage-bar-meta num">{K.width}×{K.height}</span>
        <span className="stage-bar-meta num">f {K.fx.toFixed(0)} px</span>
        <span className="stage-bar-meta num">{st ? `${st.ms.toFixed(0)} ms` : '—'}</span>
      </div>
    </div>
  )
}

function strokePoly(ctx: CanvasRenderingContext2D, K: Intrinsics, pose: Pose, pts: Vec3[]) {
  ctx.beginPath()
  let started = false
  for (const X of pts) {
    const u = project(K, pose, X)
    if (!u) { started = false; continue }
    if (started) ctx.lineTo(u[0], u[1])
    else { ctx.moveTo(u[0], u[1]); started = true }
  }
  ctx.stroke()
}
