/// <reference lib="webworker" />
// Keying runs off the main thread: detection, edge search, LM, recheck, survey, simulator renders.
import { cameraCenter, type Intrinsics, type Pose } from '../lib/camera'
import { IntrinsicsCalibrator, type IntrinsicsEstimate } from '../lib/intrinsics'
import { intrinsicSigmas, KeyTracker, type KeyingConfig, type KeyResult } from '../lib/keying'
import type { Vec3 } from '../lib/linalg'
import { renderScene } from '../lib/render'
import type { KeyScene, TagPlacement } from '../lib/scene'

export type KeyWorkerIn =
  | { type: 'init'; K: Intrinsics; scene: KeyScene; cfg?: Partial<KeyingConfig> }
  | { type: 'scene'; scene: KeyScene }
  /** New camera (and what is known about it): re-key and restart calibration. */
  | { type: 'intrinsics'; K: Intrinsics; cfg?: Partial<KeyingConfig> }
  | { type: 'reset' }
  | { type: 'focalReset' }
  /** Forget one tag's survey views (after it was bumped or moved on purpose). */
  | { type: 'resurvey'; id: number }
  | { type: 'frame'; id: number; width: number; height: number; buffer: ArrayBuffer; gravity?: Vec3; moving: boolean }
  | { type: 'sim'; id: number; truth: Pose; Ktrue: Intrinsics; scene: KeyScene; noise: number; gravityNoise: number; moving: boolean; groundTape?: { pts: Vec3[]; width: number; plane: 'wall' | 'floor' }[] }

export interface SurveyItem { id: number; views: number; ready: boolean }

export type KeyWorkerOut =
  | {
      type: 'result'
      id: number
      res: Omit<KeyResult, 'sol'> & { sol: KeyResult['sol'] }
      settled: number
      survey: SurveyItem[]
      ready: TagPlacement[]
      focal: IntrinsicsEstimate | null
      ms: number
      /** Simulator only: the rendered frame and ground truth. */
      sim?: { buffer: ArrayBuffer; width: number; height: number; truth: Pose }
    }
  | { type: 'error'; id: number; message: string }

let tracker: KeyTracker | null = null
let K: Intrinsics | null = null
const focal = new IntrinsicsCalibrator()
let focalAt = 0
let lastEst: IntrinsicsEstimate | null = null
let okFrames = 0

function gauss() {
  const u = Math.max(Math.random(), 1e-12), v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function run(frame: { width: number; height: number; data: Uint8ClampedArray }, gravity: Vec3 | undefined, moving: boolean) {
  const t0 = performance.now()
  const res = tracker!.process(frame, gravity)
  let settled = 0
  if (res.ok && res.sol) {
    // Keep new viewpoints for intrinsics self-calibration (before settling, on the raw solve).
    okFrames++
    const C = cameraCenter(res.sol.pose) as [number, number, number]
    if (okFrames % 4 === 0 && !moving && res.flags.length === 0 && focal.wants(C)) focal.add(C, tracker!.lastObs, res.sol.pose)
    const s = tracker!.settle(res.sol, moving)
    res.sol = s.sol
    settled = s.frames
  }
  const ready = tracker!.surveyReady()
  const survey: SurveyItem[] = [...tracker!.survey.values()].map((a) => ({ id: a.id, views: a.centers.length, ready: ready.some((r) => r.id === a.id) }))
  // Keep the payload small: cap edge hits.
  res.edges = res.edges.map((e) => ({ ...e, hits: e.hits.filter((_, i) => i % 2 === 0) }))
  // The estimate re-solves every stored view (up to ~0.2 s): at most once a second, never while moving.
  if (!moving && focal.count >= 2 && performance.now() - focalAt > 1000) {
    focalAt = performance.now()
    const cfg = tracker!.cfg
    lastEst = focal.estimate(tracker!.K, { focal: cfg.focalSigma, principalPx: intrinsicSigmas(cfg, tracker!.K).principalPx, k1: cfg.k1Sigma })
  }
  return { res, settled, survey, ready, focal: lastEst, ms: performance.now() - t0 }
}

self.onmessage = (ev: MessageEvent<KeyWorkerIn>) => {
  const m = ev.data
  try {
    if (m.type === 'init') {
      K = m.K
      tracker = new KeyTracker(m.K, m.scene, m.cfg)
      return
    }
    if (!tracker || !K) return
    if (m.type === 'scene') { tracker.setScene(m.scene); return }
    if (m.type === 'intrinsics') {
      K = m.K; tracker.K = m.K
      if (m.cfg) Object.assign(tracker.cfg, m.cfg)
      tracker.reset(); focal.reset(); lastEst = null
      return
    }
    if (m.type === 'focalReset') { focal.reset(); lastEst = null; return }
    if (m.type === 'resurvey') { tracker.survey.delete(m.id); return }
    if (m.type === 'reset') { tracker.reset(); tracker.survey.clear(); return }
    if (m.type === 'frame') {
      const out = run({ width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) }, m.gravity, m.moving)
      ;(self as unknown as Worker).postMessage({ type: 'result', id: m.id, ...out } satisfies KeyWorkerOut)
      return
    }
    if (m.type === 'sim') {
      const frame = renderScene(m.scene, m.Ktrue, m.truth, { supersample: 1, noise: m.noise, seed: m.id, groundTape: m.groundTape })
      const d = [-m.truth.R[1], -m.truth.R[4], -m.truth.R[7]] // key down [0,-1,0] in camera = -R[:,1]
      const g = m.gravityNoise > 0 ? (d.map((x) => x + m.gravityNoise * gauss()) as Vec3) : undefined
      const norm = g ? Math.hypot(...g) : 1
      const out = run(frame, g ? (g.map((x) => x / norm) as Vec3) : undefined, m.moving)
      ;(self as unknown as Worker).postMessage(
        { type: 'result', id: m.id, ...out, sim: { buffer: frame.data.buffer as ArrayBuffer, width: frame.width, height: frame.height, truth: m.truth } } satisfies KeyWorkerOut,
        [frame.data.buffer as ArrayBuffer],
      )
    }
  } catch (e) {
    ;(self as unknown as Worker).postMessage({ type: 'error', id: 'id' in m ? m.id : -1, message: String(e) } satisfies KeyWorkerOut)
  }
}
