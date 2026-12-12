/// <reference lib="webworker" />
// Keying runs off the main thread: detection, edge search, LM, recheck, survey.
import { cameraCenter, type Intrinsics } from '../lib/camera'
import { IntrinsicsCalibrator, type IntrinsicsEstimate } from '../lib/intrinsics'
import type { DepthImage } from '../lib/depth/cdr'
import { depthSampler, type DepthNoise } from '../lib/depth/sampler'
import { FreeTracker, freeAfterKey, type FreeMode } from '../lib/freecam'
import { intrinsicSigmas, KeyTracker, type KeyingConfig, type KeyResult } from '../lib/keying'
import type { Vec3 } from '../lib/linalg'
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
  /**
   * free: Free mode (the room holds the alignment when the key leaves the view). gyro: the turn
   * since the last frame, camera axes, radians.
   */
  | { type: 'frame'; id: number; width: number; height: number; buffer: ArrayBuffer; gravity?: Vec3; moving: boolean; free?: boolean; gyro?: Vec3 }
  /** The latest depth image from a depth camera or LiDAR, registered to the camera (Free mode). */
  | { type: 'depth'; width: number; height: number; buffer: ArrayBuffer; noise: DepthNoise }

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
      /** Free mode only. */
      free?: { mode: FreeMode; landmarks: number; keyframes: number; gyro: 'none' | 'learning' | 'ok'; depth: boolean }
    }
  | { type: 'error'; id: number; message: string }

let tracker: KeyTracker | null = null
let K: Intrinsics | null = null
const focal = new IntrinsicsCalibrator()
let focalAt = 0
let lastEst: IntrinsicsEstimate | null = null
let okFrames = 0
let free: FreeTracker | null = null
let depth: { img: DepthImage; noise: DepthNoise; at: number } | null = null

function run(frame: { width: number; height: number; data: Uint8ClampedArray }, gravity: Vec3 | undefined, moving: boolean, freeMode = false, gyro?: Vec3) {
  const t0 = performance.now()
  let res = tracker!.process(frame, gravity)
  if (res.ok && res.sol) {
    // Keep new viewpoints for intrinsics self-calibration (before settling, on the raw solve).
    okFrames++
    const C = cameraCenter(res.sol.pose) as [number, number, number]
    if (okFrames % 4 === 0 && !moving && res.flags.length === 0 && focal.wants(C)) focal.add(C, tracker!.lastObs, res.sol.pose)
  }
  const settled = tracker!.settleField(res, moving, freeMode)
  // Free mode: the room map learns while the key aligns, and holds the alignment when it does not.
  let freeOut: Extract<KeyWorkerOut, { type: 'result' }>['free']
  if (freeMode) {
    free ??= new FreeTracker(tracker!.K)
    // Depth older than half a second belongs to another view.
    const d = depth && performance.now() - depth.at < 500 ? depthSampler(depth.img, frame.width, frame.height, depth.noise) : undefined
    const out = freeAfterKey(tracker!, free, res, gravity, gyro, d)
    res = out.res
    freeOut = { mode: out.mode, landmarks: out.landmarks, keyframes: out.keyframes, gyro: out.gyro, depth: !!d }
  } else if (free) free = null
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
  return { res, settled, survey, ready, focal: lastEst, ms: performance.now() - t0, free: freeOut }
}

self.onmessage = (ev: MessageEvent<KeyWorkerIn>) => {
  const m = ev.data
  try {
    if (m.type === 'init') {
      K = m.K
      tracker = new KeyTracker(m.K, m.scene, m.cfg)
      tracker.newTagSize = m.scene.tags.find((t) => t.id === 0)?.size ?? 0.15
      return
    }
    if (!tracker || !K) return
    if (m.type === 'scene') {
      const size = m.scene.tags.find((t) => t.id === 0)?.size ?? 0.15
      // surveyReady() can otherwise restore tags projected onto the previous floor.
      const tagsChanged = JSON.stringify(tracker.scene.tags) !== JSON.stringify(m.scene.tags)
      // A newly learned tag can join a survey in progress. Editing or
      // clearing an existing control invalidates the unfinished map.
      const replaced = tagsChanged && tracker.scene.tags.some(t => {
        const next = m.scene.tags.find(other => other.id === t.id)
        return !next || (t.status === 'surveyed' && JSON.stringify(t) !== JSON.stringify(next))
      })
      if (tracker.scene.floorOnly !== m.scene.floorOnly || replaced ||
          (m.scene.floorOnly && tagsChanged) ||
          tracker.scene.floorToCenter !== m.scene.floorToCenter ||
          size !== tracker.newTagSize || JSON.stringify(tracker.scene.shapes) !== JSON.stringify(m.scene.shapes)) {
        tracker.reset()
        tracker.survey.clear()
        focal.reset()
        lastEst = null
      }
      tracker.newTagSize = size
      tracker.setScene(m.scene)
      free = null
      return
    }
    if (m.type === 'intrinsics') {
      K = m.K; tracker.K = m.K
      if (m.cfg) Object.assign(tracker.cfg, m.cfg)
      tracker.reset(); tracker.survey.clear(); focal.reset(); lastEst = null; free = null
      return
    }
    if (m.type === 'depth') {
      depth = { img: { width: m.width, height: m.height, z: new Float32Array(m.buffer), stampNs: 0, frameId: '', encoding: '' }, noise: m.noise, at: performance.now() }
      return
    }
    if (m.type === 'focalReset') { focal.reset(); lastEst = null; return }
    if (m.type === 'resurvey') { tracker.survey.delete(m.id); return }
    if (m.type === 'reset') { tracker.reset(); tracker.survey.clear(); free = null; return }
    if (m.type === 'frame') {
      const out = run({ width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) }, m.gravity, m.moving, m.free, m.gyro)
      ;(self as unknown as Worker).postMessage({ type: 'result', id: m.id, ...out } satisfies KeyWorkerOut)
      return
    }
  } catch (e) {
    ;(self as unknown as Worker).postMessage({ type: 'error', id: 'id' in m ? m.id : -1, message: String(e) } satisfies KeyWorkerOut)
  }
}
