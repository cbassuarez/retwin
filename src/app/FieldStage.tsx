import { useCallback, useEffect, useRef, useState } from 'react'
import { intrinsicsFromHfov, project, type Intrinsics, type Pose } from '../lib/camera'
import type { IntrinsicsEstimate } from '../lib/intrinsics'
import { screenAngle } from '../lib/gravity'
import { DEFAULT_CONFIG, intrinsicSigmas, type BandReport } from '../lib/keying'
import { stockById, type TapeStock } from '../lib/tape'
import { GRADE_MAX_RATE, requestMotion, startMotion, type MotionState } from '../lib/gravity'
import { logSO3, m3, v3, type Mat3, type Vec3 } from '../lib/linalg'
import type { Tolerance } from '../lib/profiles'
import { centerlinePolyline, type KeyScene, type TagPlacement } from '../lib/scene'
import type { LayoutLine } from '../lib/session'
import type { KeyWorkerIn, KeyWorkerOut, SurveyItem } from '../worker/key.worker'
import { drawTapeLane, type LaneMemo } from './lanes'
import { lookAtPose, simWorld, SIM_TRUE_HFOV } from './sim'
import { TwinOverlay, type OverlayMesh } from './TwinOverlay'
import { Button, type LockState } from './ui'

export type Source = 'sim' | 'camera' | 'photo'

export interface LineStat {
  /** Worst and median 95% radius along the visible part (m). */
  max: number
  mid: number
  visible: boolean
  /** Simulator only: true error at the line's midpoint (m). */
  trueErr?: number
}

export interface FieldStatus {
  state: LockState
  tagsSeen: number
  tagsKnown: number
  edgeFound: number
  rmsPx: number
  consistency: number
  settled: number
  flags: string[]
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
  principal?: { dx: number; dy: number; sigma: number; angle: number }
  keySigma: number
  trust: number
  units: 'in' | 'mm'
  lines: LayoutLine[]
  overlayMeshes: OverlayMesh[]
  showTwin: boolean
  twinOpacity: number
  photo: File | null
  onStatus: (s: FieldStatus) => void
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
  const busy = useRef(false)
  const frameId = useRef(0)
  const lastRes = useRef<Extract<KeyWorkerOut, { type: 'result' }> | null>(null)
  const procSize = useRef<[number, number]>([PROC_W, 540])
  const kRef = useRef<Intrinsics>(intrinsicsFromHfov(PROC_W, 540, p.hfovDeg))
  const motion = useRef<MotionState>({ down: null, moving: false, rate: 0, available: false })
  const simCam = useRef({ yaw: 0.35, pitch: 0.12, dist: 2.0, walk: false, shake: true, t: 0, dragging: false })
  const lineStats = useRef<Record<string, LineStat>>({})
  const props = useRef(p)
  props.current = p
  const [camError, setCamError] = useState<string | null>(null)
  const [needsMotion, setNeedsMotion] = useState(false)
  const [motionNote, setMotionNote] = useState<string | null>(null)
  const [, force] = useState(0)
  const statusAt = useRef(0)
  /** Consecutive good solves: lock state is about measurement quality, not about holding still. */
  const goodRun = useRef(0)
  /** Lane grade memory (hysteresis), so a line on a threshold does not flicker. */
  const laneMemo = useRef<LaneMemo>(new Map())
  /** IMU sign check: browsers disagree on the sign of accelerationIncludingGravity. */
  const imu = useRef<{ sign: 0 | 1 | -1 | 'mismatch'; votes: number[] }>({ sign: 0, votes: [] })
  /** Last good result, for holding through a brief occlusion while the phone is still. */
  const lastGood = useRef<{ m: Extract<KeyWorkerOut, { type: 'result' }>; t: number } | null>(null)
  const HOLD_MS = 1000
  const turn = useRef<{ R: Mat3 | null; t: number; rate: number }>({ R: null, t: 0, rate: 0 })
  /**
   * Live camera turning faster than lines can be graded (gyro, or the camera's own pose when no
   * gyro). Grey above the limit, graded again only below 5/6 of it: a hand hovering near the
   * limit does not blink, and the safe side of the threshold is never relaxed.
   */
  const turning = useRef(false)
  const turningNow = () => {
    const rate = Math.max(motion.current.rate, turn.current.rate)
    turning.current = props.current.source === 'camera' && rate > (turning.current ? GRADE_MAX_RATE * (5 / 6) : GRADE_MAX_RATE)
    return turning.current
  }
  const [overlayPose, setOverlayPose] = useState<{ pose: Pose; K: Intrinsics } | null>(null)

  const post = (m: KeyWorkerIn, transfer: Transferable[] = []) => workerRef.current?.postMessage(m, transfer)

  // ---- worker ------------------------------------------------------------------------------
  useEffect(() => {
    const w = new Worker(new URL('../worker/key.worker.ts', import.meta.url), { type: 'module' })
    workerRef.current = w
    w.postMessage({ type: 'init', K: kRef.current, scene: props.current.scene, cfg: { focalSigma: props.current.focalSigma, keySigma: props.current.keySigma } } satisfies KeyWorkerIn)
    w.onmessage = (ev: MessageEvent<KeyWorkerOut>) => {
      busy.current = false
      const m = ev.data
      if (m.type === 'error') { console.error(m.message); return }
      lastRes.current = m
      // Turn rate seen by the camera itself, for phones that deny motion access.
      if (m.res.ok && m.res.sol) {
        const now = performance.now(), tr = turn.current
        if (tr.R && now - tr.t < 1000) tr.rate = (v3.norm(logSO3(m3.mul(m.res.sol.pose.R, m3.transpose(tr.R)))) * 180) / Math.PI / Math.max(0.03, (now - tr.t) / 1000)
        else tr.rate = 0
        tr.R = m.res.sol.pose.R; tr.t = now
      }
      goodRun.current = m.res.ok && m.res.flags.length === 0 && m.res.consistency < 2 ? goodRun.current + 1 : 0
      if (m.res.ok && m.res.sol) lastGood.current = { m, t: performance.now() }
      // Vote on the IMU's sign using frames solved without it.
      const md = motion.current.down
      if (props.current.source === 'camera' && md && imu.current.sign === 0 && m.res.ok && m.res.sol && !m.res.usedGravity) {
        const R = m.res.sol.pose.R
        imu.current.votes.push(md[0] * -R[1] + md[1] * -R[4] + md[2] * -R[7])
        if (imu.current.votes.length >= 5) {
          const v = [...imu.current.votes].sort((a, b) => a - b)[2]
          imu.current.sign = v > 0.97 ? 1 : v < -0.97 ? -1 : 'mismatch'
        }
      }
      if (m.sim) drawSimFrame(m.sim)
      if (m.ready.length) props.current.onSurveyed(m.ready)
      draw()
      publish()
    }
    return () => w.terminate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { post({ type: 'scene', scene: p.scene }) }, [p.scene])
  useEffect(() => { if (p.resurvey) post({ type: 'resurvey', id: p.resurvey.id }) }, [p.resurvey])

  // Camera changes (calibration, manual, rotation) re-key without restarting the camera. The
  // calibrated optical centre is used only at the screen angle it was measured at (it turns with
  // the phone); elsewhere the centre is assumed, with the default uncertainty.
  const principalNow = () => {
    // The simulator renders with an exactly centred camera: known, not estimated.
    if (props.current.source === 'sim') return { dx: 0, dy: 0, sigma: 0.0005, angle: 0 }
    const pr = props.current.principal
    return pr && pr.angle === screenAngle() && props.current.source === 'camera' ? pr : null
  }
  const setK = (w: number, h: number) => {
    procSize.current = [w, h]
    const pr = principalNow(), L = Math.max(w, h)
    const K0 = intrinsicsFromHfov(w, h, props.current.hfovDeg)
    kRef.current = pr ? { ...K0, cx: K0.cx + pr.dx * L, cy: K0.cy + pr.dy * L } : K0
    post({ type: 'intrinsics', K: kRef.current, cfg: { focalSigma: props.current.focalSigma, principalSigma: pr?.sigma ?? DEFAULT_CONFIG.principalSigma } })
  }
  useEffect(() => {
    const [w, h] = procSize.current
    setK(w, h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.hfovDeg, p.focalSigma, p.principal?.dx, p.principal?.dy, p.principal?.sigma, p.principal?.angle])

  // ---- sources -------------------------------------------------------------------------------
  useEffect(() => {
    let raf = 0
    let stream: MediaStream | null = null
    let stopMotion: (() => void) | null = null
    let alive = true
    busy.current = false
    lastRes.current = null
    lastGood.current = null
    imu.current = { sign: 0, votes: [] }
    post({ type: 'reset' })
    setCamError(null)

    if (p.source === 'sim') {
      setK(PROC_W, 540)
      const tick = () => {
        if (!alive) return
        const s = simCam.current
        s.t += 1 / 60
        if (s.walk && !s.dragging) { s.yaw = 0.55 * Math.sin(s.t * 0.22); s.pitch = 0.18 + 0.1 * Math.sin(s.t * 0.13) }
        if (!busy.current && workerRef.current) {
          busy.current = true
          const truth = simTruth()
          post({
            type: 'sim',
            id: ++frameId.current,
            truth,
            Ktrue: intrinsicsFromHfov(PROC_W, 540, SIM_TRUE_HFOV),
            scene: simWorld.scene(props.current.scene),
            noise: 2.5,
            gravityNoise: 0.004,
            moving: s.dragging || s.walk,
            groundTape: simWorld.groundTape(),
          })
        }
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }

    if (p.source === 'camera') {
      ;(async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          })
          const v = videoRef.current!
          v.srcObject = stream
          await v.play()
          let [W, H] = procDims(v.videoWidth || 1280, v.videoHeight || 720)
          setK(W, H)
          procRef.current ??= document.createElement('canvas')
          procRef.current.width = W
          procRef.current.height = H
          const ctx = procRef.current.getContext('2d', { willReadFrequently: true })!
          stopMotion = startMotion((m) => { motion.current = m })
          setNeedsMotion(typeof (globalThis as unknown as { DeviceMotionEvent?: { requestPermission?: unknown } }).DeviceMotionEvent?.requestPermission === 'function')
          const loop = () => {
            if (!alive) return
            // The phone rotated (iOS swaps the stream's dimensions): new image geometry, so the
            // processing size and intrinsics follow and the lock starts again.
            const nvw = v.videoWidth, nvh = v.videoHeight
            if (nvw && nvh && Math.abs(nvw / nvh - W / H) > 0.02) {
              ;[W, H] = procDims(nvw, nvh)
              procRef.current!.width = W
              procRef.current!.height = H
              lastGood.current = null
              setK(W, H)
            }
            if (!busy.current && v.readyState >= 2) {
              busy.current = true
              ctx.drawImage(v, 0, 0, W, H)
              const img = ctx.getImageData(0, 0, W, H)
              post(
                { type: 'frame', id: ++frameId.current, width: W, height: H, buffer: img.data.buffer, gravity: imuGravity(), moving: motion.current.moving },
                [img.data.buffer],
              )
            }
            raf = requestAnimationFrame(loop)
          }
          raf = requestAnimationFrame(loop)
        } catch (e) {
          setCamError(e instanceof Error ? e.message : String(e))
        }
      })()
    }

    if (p.source === 'photo' && p.photo) {
      ;(async () => {
        const bmp = await createImageBitmap(p.photo!)
        const W = Math.min(1600, bmp.width), H = Math.round((W * bmp.height) / bmp.width)
        setK(W, H)
        const c = baseRef.current!
        c.width = W; c.height = H
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(bmp, 0, 0, W, H)
        const img = ctx.getImageData(0, 0, W, H)
        busy.current = true
        post({ type: 'frame', id: ++frameId.current, width: W, height: H, buffer: img.data.slice().buffer, moving: false })
      })()
    }

    return () => {
      alive = false
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      stopMotion?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.source, p.photo])

  /** Gravity for the solver, only once the IMU has agreed with the camera. */
  function imuGravity(): Vec3 | undefined {
    const d = motion.current.down
    const sign = imu.current.sign
    if (!d || sign === 0 || sign === 'mismatch') return undefined
    return [d[0] * sign, d[1] * sign, d[2] * sign]
  }

  function isMoving() {
    return props.current.source === 'sim' ? simCam.current.dragging || simCam.current.walk : motion.current.moving
  }

  function holdingNow(m: Extract<KeyWorkerOut, { type: 'result' }>) {
    const g = lastGood.current
    return !m.res.ok && !!g && performance.now() - g.t < HOLD_MS && !isMoving()
  }

  // ---- simulator ---------------------------------------------------------------------------------
  function simTruth(): Pose {
    const s = simCam.current
    const sc = props.current.scene
    const keyR = Math.max(0.15, (sc.shapes[0]?.size ?? 0.3) / 2)
    // Frame the whole key: a 66° lens sees about 1.3 × distance across, so step back with the key size.
    const d = s.dist * Math.max(1, keyR / 0.85)
    const jitter = s.shake ? 0.0015 : 0
    const eye: Vec3 = [
      d * Math.sin(s.yaw) * Math.cos(s.pitch) + jitter * Math.sin(s.t * 13.1),
      d * Math.sin(s.pitch) + jitter * Math.sin(s.t * 11.7),
      d * Math.cos(s.yaw) * Math.cos(s.pitch),
    ]
    eye[1] = Math.max(eye[1], -sc.floorToCenter + 0.4)
    return lookAtPose(eye, [0, -Math.min(keyR * 0.8, 0.25), 0])
  }

  function drawSimFrame(sim: { buffer: ArrayBuffer; width: number; height: number }) {
    const c = baseRef.current
    if (!c) return
    if (c.width !== sim.width || c.height !== sim.height) { c.width = sim.width; c.height = sim.height }
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(sim.buffer), sim.width, sim.height), 0, 0)
  }

  // ---- overlay -------------------------------------------------------------------------------------
  const draw = useCallback(() => {
    const over = overRef.current, wrap = wrapRef.current
    if (!over || !wrap) return
    const K = kRef.current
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
    const s = Math.min(over.width / K.width, over.height / K.height)
    const ox = (over.width - K.width * s) / 2, oy = (over.height - K.height * s) / 2
    ctx.setTransform(s, 0, 0, s, ox, oy)
    // Never draw where there is no image to check the overlay against.
    ctx.beginPath()
    ctx.rect(0, 0, K.width, K.height)
    ctx.clip()
    const px = 1 / s
    const sans = (sz: number, w = 500) => `${w} ${sz * px * dpr}px "IBM Plex Sans", system-ui, sans-serif`
    const cur = lastRes.current
    if (!cur) return
    for (const t of cur.res.tags) {
      const color = t.rejected ? '#e0102e' : t.status === 'surveyed' ? '#ffffff' : t.status === 'approx' ? '#ffd100' : '#4da3ff'
      ctx.strokeStyle = color
      ctx.lineWidth = 2 * px * dpr
      ctx.beginPath()
      t.corners.forEach((c, i) => (i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1])))
      ctx.closePath()
      ctx.stroke()
      ctx.fillStyle = color
      ctx.font = sans(11)
      ctx.fillText(`Tag ${t.id} · ${t.rejected ? 'not used' : t.status === 'new' ? 'new' : t.status === 'approx' ? 'start tag' : 'measured'}`, t.corners[0][0], t.corners[0][1] - 6 * px * dpr)
    }
    const stats: Record<string, LineStat> = {}
    // Through a brief dropout with the phone still, keep showing the last lock, faded.
    const hold = holdingNow(cur)
    const m = hold ? lastGood.current!.m : cur
    const { res } = m
    if (!res.ok || !res.sol) { lineStats.current = stats; return }
    if (hold) ctx.globalAlpha = 0.45
    const sol = res.sol
    const P = props.current
    ctx.fillStyle = '#00e5ff'
    for (const e of res.edges) for (const h of e.hits) ctx.fillRect(h[0] - px * dpr, h[1] - px * dpr, 2 * px * dpr, 2 * px * dpr)
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'
    ctx.lineWidth = px * dpr
    for (const sh of P.scene.shapes) strokePoly(ctx, K, sol.pose, centerlinePolyline(sh))
    const o = project(K, sol.pose, [0, 0, 0])
    const axes: [Vec3, string][] = [[[0.1, 0, 0], '#e0102e'], [[0, 0.1, 0], '#00a651'], [[0, 0, 0.1], '#0057b8']]
    if (o) for (const [X, c] of axes) {
      const e = project(K, sol.pose, X)
      if (!e) continue
      ctx.strokeStyle = c
      ctx.lineWidth = 3 * px * dpr
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(e[0], e[1]); ctx.stroke()
    }
    // Tape lanes: the band of real tape at its true width on the chosen side of each line. The
    // reference edge (the one taped to the mark) is solid and heat-coloured by its 95% error.
    const Kt = m.sim ? intrinsicsFromHfov(K.width, K.height, SIM_TRUE_HFOV) : null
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
        cssPx: px * dpr,
        alpha: hold ? 0.45 : 1,
        // Live camera only: the simulator renders each frame from one pose (no rolling shutter).
        moving: turningNow(),
        memo: laneMemo.current,
        trueEval: m.sim && Kt ? { K: Kt, pose: m.sim.truth } : undefined,
      })
    }
    lineStats.current = stats
  }, [])

  function publish() {
    const now = performance.now()
    if (now - statusAt.current < 150) return
    statusAt.current = now
    const m = lastRes.current
    if (!m) return
    const r = m.res
    const known = r.tags.filter((t) => t.known).length
    const sampled = r.edges.reduce((s, e) => s + e.sampled, 0)
    const edgeFound = r.edges.reduce((s, e) => s + e.found, 0) / Math.max(1, sampled)
    const holding = holdingNow(m)
    let state: LockState = 'searching'
    if (r.ok) state = goodRun.current >= 5 ? 'locked' : 'settling'
    else if (holding) state = 'holding'
    else if (r.tags.length) state = 'lost'
    const sign = imu.current.sign
    const imuState: FieldStatus['imu'] =
      props.current.source !== 'camera' ? (r.usedGravity ? 'ok' : 'none') : !motion.current.down ? 'none' : sign === 0 ? 'checking' : sign === 'mismatch' ? 'mismatch' : sign === -1 ? 'inverted' : 'ok'
    if (r.sol) setOverlayPose({ pose: r.sol.pose, K: kRef.current })
    props.current.onStatus({
      state,
      tagsSeen: r.tags.length,
      tagsKnown: known,
      edgeFound,
      rmsPx: r.sol?.rmsPx ?? NaN,
      consistency: r.consistency,
      settled: m.settled,
      flags: r.flags,
      reason: r.reason,
      ms: m.ms,
      survey: m.survey,
      gravity: r.usedGravity,
      imu: imuState,
      moving: turningNow(),
      rejectedTags: r.tags.filter((t) => t.rejected).map((t) => t.id),
      bands: r.bands ?? [],
      holding,
      focal: m.focal,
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
  useEffect(() => { draw() }, [draw, p.lines, p.tolerance, p.units, p.trust])

  // ---- sim interaction ----------------------------------------------------------------------------
  const drag = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (p.source !== 'sim') return
    drag.current = { x: e.clientX, y: e.clientY }
    simCam.current.dragging = true
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    const s = simCam.current
    s.yaw = Math.max(-1.1, Math.min(1.1, s.yaw - (e.clientX - drag.current.x) * 0.004))
    s.pitch = Math.max(-0.2, Math.min(0.8, s.pitch + (e.clientY - drag.current.y) * 0.003))
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const onPointerUp = () => { drag.current = null; simCam.current.dragging = false }
  const onWheel = (e: React.WheelEvent) => {
    if (p.source !== 'sim') return
    const s = simCam.current
    s.dist = Math.max(0.7, Math.min(5, s.dist * (e.deltaY > 0 ? 1.06 : 1 / 1.06)))
  }

  // Keyboard: arrows orbit the simulated camera, +/- step in and out.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (p.source !== 'sim') return
    const s = simCam.current
    const k = e.key
    if (k === 'ArrowLeft') s.yaw = Math.min(1.1, s.yaw + 0.05)
    else if (k === 'ArrowRight') s.yaw = Math.max(-1.1, s.yaw - 0.05)
    else if (k === 'ArrowUp') s.pitch = Math.max(-0.2, s.pitch - 0.04)
    else if (k === 'ArrowDown') s.pitch = Math.min(0.8, s.pitch + 0.04)
    else if (k === '+' || k === '=') s.dist = Math.max(0.7, s.dist / 1.06)
    else if (k === '-' || k === '_') s.dist = Math.min(5, s.dist * 1.06)
    else return
    e.preventDefault()
  }

  const st = lastRes.current
  const K = kRef.current
  return (
    <div className="absolute inset-0 flex flex-col">
      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        tabIndex={p.source === 'sim' ? 0 : undefined}
        role={p.source === 'sim' ? 'application' : undefined}
        aria-label={p.source === 'sim' ? 'Simulated camera view. Use the arrow keys to move around the key. Use plus and minus to move nearer or farther.' : 'Camera view'}
        style={{ cursor: p.source === 'sim' ? 'grab' : undefined }}
      >
        <video ref={videoRef} playsInline muted className={`absolute inset-0 h-full w-full object-contain ${p.source === 'camera' ? '' : 'hidden'}`} />
        <canvas ref={baseRef} className={`absolute inset-0 h-full w-full object-contain ${p.source === 'camera' ? 'hidden' : ''}`} />
        {p.showTwin && overlayPose && p.overlayMeshes.length > 0 && <TwinOverlay meshes={p.overlayMeshes} pose={overlayPose.pose} K={overlayPose.K} opacity={p.twinOpacity} />}
        <canvas ref={overRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        {camError && (
          <div className="plate absolute left-1/2 top-1/2 w-[min(28rem,90%)] -translate-x-1/2 -translate-y-1/2 border-l-[3px] border-l-[var(--bad)] p-3 text-[13px] leading-[19px]">
            <div className="mb-1 font-semibold">No camera</div>
            <div className="text-[var(--stage-text-2)]">{camError}. The camera works only on an HTTPS page, and only if the browser has permission. GitHub Pages uses HTTPS. The simulator works on all pages.</div>
          </div>
        )}
        {needsMotion && p.source === 'camera' && (
          <div className="plate absolute bottom-4 left-1/2 w-[min(26rem,92%)] -translate-x-1/2 p-3 text-[13px] leading-[19px]">
            <div className="mb-1 font-semibold">Use the motion sensors?</div>
            <div className="mb-2.5 text-[var(--stage-text-2)]">Gravity shows the app which direction is down. With gravity, the app can tell a flat key from its mirror image and find the rotation of a circle. Without gravity, alignment works, but the 95% error is larger.</div>
            <div className="flex gap-1.5">
              <Button
                variant="primary"
                onClick={async () => {
                  const ok = await requestMotion()
                  setNeedsMotion(false)
                  if (!ok) setMotionNote('You did not give motion access. Alignment continues without gravity. To use gravity, reload the page.')
                }}
              >
                Use motion sensors
              </Button>
              <Button onClick={() => { setNeedsMotion(false); setMotionNote('The app does not use gravity now. To use gravity, reload the page.') }}>Not now</Button>
            </div>
          </div>
        )}
        {motionNote && p.source === 'camera' && (
          <div className="plate absolute bottom-4 left-1/2 flex w-[min(26rem,92%)] -translate-x-1/2 items-start gap-2 p-2.5 text-[12.5px] leading-[18px]">
            <span className="flex-1 text-[var(--stage-text-2)]">{motionNote}</span>
            <Button size="sm" variant="ghost" ariaLabel="Dismiss" onClick={() => setMotionNote(null)}>OK</Button>
          </div>
        )}
        {p.source === 'photo' && !p.photo && (
          <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--stage-text-2)]">No photo. Select Photo to choose a photo of the key.</div>
        )}
      </div>
      <div className="stage-bar">
        <span className="stage-bar-meta num">{K.width}×{K.height}</span>
        <span className="stage-bar-meta num">f {K.fx.toFixed(0)} px</span>
        <span className="stage-bar-meta num">{st ? `${st.ms.toFixed(0)} ms` : '—'}</span>
        {p.source === 'sim' && (
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button size="sm" pressed={simCam.current.walk} onClick={() => { simCam.current.walk = !simCam.current.walk; force((x) => x + 1) }}>
              {simCam.current.walk ? 'Stop the walk' : 'Walk'}
            </Button>
            <Button size="sm" pressed={simCam.current.shake} onClick={() => { simCam.current.shake = !simCam.current.shake; force((x) => x + 1) }}>
              Hand shake
            </Button>
            <Button size="sm" title="Put a printed tag on the simulated floor near the lines" onClick={() => { simWorld.dropFloorTag(p.scene.floorToCenter); force((x) => x + 1) }}>
              Add floor tag
            </Button>
            <span className="hidden xl:inline">Drag or use the arrow keys to move around. Scroll or use +/− to move nearer.</span>
          </span>
        )}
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
