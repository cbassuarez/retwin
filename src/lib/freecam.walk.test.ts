// FREE_WALK=1 npx vitest run src/lib/freecam.walk.test.ts
// Free-camera walk: the key leaves the view for long stretches, the lens is blocked for 2 s, and the
// walk comes back to the key. LABELLED STAND-IN: a synthetic room (render.ts `room`, textured
// "posters" on every wall except a clear zone around the key), a hand-held camera (small turns
// about every axis), pinhole, no motion blur or rolling shutter. A bare wall around the key would
// leave no corners to hand over to while turning away: tape lines need a room with some texture. It checks the method, not the
// phone: docs/freecam-field-test.md says what to record on the iPhone (ARKit reference poses) to
// replace it.
//
// Reported, with targets:
//   tracked frames %           (aligned by the key, the room, or after relocalizing)
//   losses per minute, time to relocalize after the lens is clear (target <= 1 s)
//   drift as % of path since the key left the view: error added since then, 95th percentile
//   (target <= 1 %); also reported with the key's own error at hand-over included
//   ATE (RMS camera-centre error, room frames) and RPE (1 s windows, % of distance)
//   r95 coverage on surface points in view, room frames (target 90-98 %)
import { describe, expect, it } from 'vitest'
import { cameraCenter, intrinsicsFromHfov, pixelToPlane, project, unproject, type Pose } from './camera'
import { FreeTracker, freeAfterKey, type FreeMode } from './freecam'
import { intrinsicSigmas, KeyTracker } from './keying'
import { logSO3, m3, rng, v3, type Mat3, type Vec3 } from './linalg'
import { combine95, surfaceUncertainty } from './pose'
import { profileById } from './profiles'
import { hitSurface, renderScene, type Frame, type Room } from './render'
import type { KeyScene } from './scene'
import { lookAt } from '../test/lookAt'

const W = Number(process.env.FREE_W) || 640, H = Math.round((W * 9) / 16), FPS = 10
const room: Room = { halfWidth: 2.5, depth: 5, height: 2.6 }

/** Waypoints: time (s), eye, target. Smoothstep between them. */
type WP = [number, Vec3, Vec3]
const KEY_T: Vec3 = [0, -0.1, 0]
const PATH: WP[] = [
  [0, [0, -0.05, 1.7], KEY_T],
  [8, [0.2, 0, 1.8], KEY_T],
  [14, [0.6, 0, 2.0], [2.5, 0, 1.6]],
  [30, [0.9, 0.05, 3.4], [2.5, -0.1, 3.9]],
  [38, [0.8, 0, 3.4], [0.6, 0, 5]],
  [46, [0.9, 0, 3.0], [2.5, 0, 2.6]],
  [56, [0.1, 0, 1.8], KEY_T],
  [60, [0, -0.05, 1.7], KEY_T],
]
// The lens is covered for 2 s while the camera looks at a mapped wall: on uncovering it must find
// itself again from the stored keyframes. (At 30-36 s the camera turns almost in place onto the
// back wall, which it has not mapped: that is a turn onto an unmapped surface, not a
// relocalization test, and is counted as a loss if the gyro coast cannot bridge it.)
const BLOCKED: [number, number] = [24, 26]
// FREE_DEPTH=1: a depth sensor (LiDAR or depth camera) on the same frames: depth along the optical
// axis with 1 sigma 1 cm + 0.5% of range, to 5 m.
const DEPTH = !!process.env.FREE_DEPTH

function at(t: number): { eye: Vec3; target: Vec3 } {
  let i = 0
  while (i < PATH.length - 2 && t > PATH[i + 1][0]) i++
  const [t0, e0, g0] = PATH[i], [t1, e1, g1] = PATH[i + 1]
  const s = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)))
  const k = s * s * (3 - 2 * s)
  const mix = (a: Vec3, b: Vec3) => a.map((x, j) => x + (b[j] - x) * k) as Vec3
  // Sway while the key is in view, for parallax (a person does not stand still).
  const sway = t < 8 ? 0.25 * Math.sin(0.8 * t) : 0
  const eye = mix(e0, e1)
  return { eye: [eye[0] + sway, eye[1] + 0.03 * Math.sin(1.3 * t), eye[2]], target: mix(g0, g1) }
}

function walk(seed: number) {
  const prof = profileById('tutorial')
  const scene: KeyScene = JSON.parse(JSON.stringify(prof.scene))
  for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
  const g = rng(seed)
  const K = intrinsicsFromHfov(W, H, 66)
  // The camera is what the app assumes (intrinsics errors have their own tests): a calibrated phone.
  const tracker = new KeyTracker(K, scene, { focalSigma: 0.002, principalSigma: 0.0005, k1Sigma: 0 })
  const free = new FreeTracker(K, { planes: [{ n: [0, 0, 1], d: 0 }, { n: [0, 1, 0], d: -scene.floorToCenter }], ...JSON.parse(process.env.FREE_CFG || '{}') })
  const floorY = -scene.floorToCenter
  // The device-to-camera gyro axes: some signed permutation the tracker must learn.
  const Mdev: Mat3 = [0, 1, 0, -1, 0, 0, 0, 0, -1]
  const frames = (Number(process.env.FREE_SECONDS) || 60) * FPS
  let prevTruth: Pose | null = null
  let lastKeyC: Vec3 | null = null, pathSinceKey = 0, lastKeyErr: Vec3 = [0, 0, 0]
  const modes: FreeMode[] = []
  const drift: number[] = [], gross: number[] = [], ateSq: number[] = [], cover: boolean[] = []
  const centers: { t: number; est: Vec3; truth: Vec3; mode: FreeMode }[] = []
  let coastFrames = 0, losses = 0, wasTracked = false, firstLock = -1, relocAfterBlock = NaN
  for (let i = 0; i < frames; i++) {
    const t = i / FPS
    const { eye, target } = at(t)
    // A hand-held phone: small turns about every axis and a little position shake.
    const jit = (s: number) => s * g.gauss()
    const truth = lookAt([eye[0] + jit(0.003), eye[1] + jit(0.003), eye[2] + jit(0.003)], [target[0] + jit(0.006), target[1] + jit(0.006), target[2] + jit(0.006)], [jit(0.01), 1, jit(0.01)])
    const blocked = t >= BLOCKED[0] && t < BLOCKED[1]
    let frame: Frame
    if (blocked) {
      const data = new Uint8ClampedArray(W * H * 4)
      for (let p = 0; p < data.length; p += 4) { const v = 40 + 3 * g.gauss(); data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255 }
      frame = { width: W, height: H, data }
    } else frame = renderScene(scene, K, truth, { room: process.env.FREE_NOROOM ? undefined : room, supersample: 1, noise: 2.5, seed: seed * 1000 + i })
    const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.004 * g.gauss(), 0.004 * g.gauss(), 0.004 * g.gauss()]))
    let gyro: Vec3 | undefined
    if (prevTruth) {
      const w = logSO3(m3.mul(truth.R, m3.transpose(prevTruth.R))) // R_cur = exp(w) R_prev
      const dev = m3.mulVec(m3.transpose(Mdev), w)
      gyro = [dev[0] + 0.0008 * g.gauss(), dev[1] + 0.0008 * g.gauss(), dev[2] + 0.0008 * g.gauss()]
    }
    const key = tracker.process(frame, down)
    if (key.ok && key.sol) key.sol = tracker.settle(key.sol, true).sol
    const Ctr = cameraCenter(truth)
    const depth = DEPTH && !blocked
      ? (u: [number, number]) => {
          const hit = hitSurface(Ctr, m3.mulVec(m3.transpose(truth.R), unproject(K, u)), floorY, room)
          if (!hit || hit.s > 5) return null
          const sigma = 0.01 + 0.005 * hit.s
          return { z: hit.s + sigma * g.gauss(), sigma }
        }
      : undefined
    const out = freeAfterKey(tracker, free, key, down, gyro, depth)
    if (out.coast > 0) coastFrames++
    modes.push(out.mode)
    if (process.env.FREE_DIAG && i % Number(process.env.FREE_EVERY || 5) === 0 && t >= Number(process.env.FREE_FROM || 0)) {
      const ts = free.trackStats
      const ef = key.edges.reduce((s, e) => s + e.found, 0) / Math.max(1, key.edges.reduce((s, e) => s + e.sampled, 0))
      const ce = out.res.sol ? v3.norm(v3.sub(cameraCenter(out.res.sol.pose), cameraCenter(truth))) * 100 : NaN
      const sd = out.res.sol ? Math.sqrt(out.res.sol.cov[3][3] + out.res.sol.cov[4][4] + out.res.sol.cov[5][5]) * 100 : NaN
      const we = out.res.sol ? v3.norm(logSO3(m3.mul(out.res.sol.pose.R, m3.transpose(truth.R)))) * 180 / Math.PI : NaN
      const wsd = out.res.sol ? Math.sqrt(out.res.sol.cov[0][0] + out.res.sol.cov[1][1] + out.res.sol.cov[2][2]) * 180 / Math.PI : NaN
      console.log(`t=${t.toFixed(1)} err ${ce.toFixed(1)}cm rot ${we.toFixed(2)}deg (sd ${wsd.toFixed(2)}) sd ${sd.toFixed(1)}cm ${out.mode} key.ok=${key.ok} cons=${key.consistency?.toFixed(2)} flags=${key.flags.length} edge=${ef.toFixed(2)} tags=${key.tags.filter((x) => x.known).length}/${key.tags.map((x) => x.id).join(',')} | tracks ${ts.tracks} onLm ${ts.onLandmarks} pending ${ts.pending} lm ${out.landmarks} kf ${out.keyframes} reg ${ts.registrations} reacq ${free.reacquired} inl ${out.inliers} gyro ${out.gyro}${key.flags.length ? ' F:' + key.flags[0].slice(0, 50) : ''}${free.lastParts && out.mode === 'room' ? ` | map ${free.lastParts.mapRotDeg.toFixed(2)}deg ${(free.lastParts.mapPos * 100).toFixed(1)}cm reg ${free.lastParts.regRotDeg.toFixed(2)}deg ${(free.lastParts.regPos * 100).toFixed(1)}cm (G ${free.lastParts.regRotAtKeyDeg.toFixed(2)}deg, n ${free.lastParts.nReg})` : ''}${out.mode === 'lost' ? ` | reloc ${free.relocTries.join(', ')}` : ''}${free.lastSolve ? ` | LM ${free.lastSolve.lmRotDeg.toFixed(3)}deg s0 ${free.lastSolve.s0.toFixed(2)} common ${free.lastSolve.commonRotDeg.toFixed(2)}deg anchors ${free.lastSolve.anchors} worst ${free.lastSolve.worstAnchorRotDeg.toFixed(2)}` : ''}`)
    }
    const tracked = out.mode === 'key' || out.mode === 'room' || out.mode === 'relocalized'
    if (tracked && firstLock < 0) firstLock = i
    if (firstLock >= 0) {
      if (wasTracked && !tracked) losses++
      if (!tracked && !blocked && t >= BLOCKED[1] && isNaN(relocAfterBlock)) relocAfterBlock = -1
      if (tracked && t >= BLOCKED[1] && relocAfterBlock === -1) relocAfterBlock = t - BLOCKED[1]
      if (tracked && t >= BLOCKED[1] && isNaN(relocAfterBlock)) relocAfterBlock = 0
    }
    wasTracked = tracked
    const Ct = cameraCenter(truth)
    if (prevTruth) pathSinceKey += v3.norm(v3.sub(Ct, cameraCenter(prevTruth)))
    prevTruth = truth
    if (out.mode === 'key') { lastKeyC = Ct; pathSinceKey = 0; if (out.res.sol) lastKeyErr = v3.sub(cameraCenter(out.res.sol.pose), Ct) }
    if (!tracked || !out.res.sol) continue
    const sol = out.res.sol
    const Ce = cameraCenter(sol.pose)
    centers.push({ t, est: Ce, truth: Ct, mode: out.mode })
    if (out.mode === 'key') continue
    const err = v3.norm(v3.sub(Ce, Ct))
    ateSq.push(err * err)
    // Drift: the error added since the key left the view (not the key's own error at that moment).
    if (lastKeyC && pathSinceKey > 1) { drift.push(v3.norm(v3.sub(v3.sub(Ce, Ct), lastKeyErr)) / pathSinceKey); gross.push(err / pathSinceKey) }
    // r95 coverage on surface points in view, where the app would draw them.
    for (const [fx, fy] of [[0.2, 0.3], [0.5, 0.5], [0.8, 0.3], [0.3, 0.75], [0.7, 0.75]]) {
      const d = m3.mulVec(m3.transpose(truth.R), unproject(K, [fx * W, fy * H]))
      const hit = hitSurface(Ct, d, floorY, room)
      if (!hit) continue
      const X = v3.add(Ct, v3.scale(d, hit.s))
      const u = project(K, sol.pose, X)
      if (!u) continue
      const phys = pixelToPlane(K, truth, u, hit.n, v3.dot(hit.n, X))
      if (!phys) continue
      const e = v3.norm(v3.sub(phys, X))
      const unc = surfaceUncertainty(K, sol, X, hit.n, tracker.cfg.focalSigma, intrinsicSigmas(tracker.cfg, K))
      cover.push(e <= combine95(unc.sigmaMajor, tracker.cfg.keySigma))
    }
  }
  // RPE over 1 s windows of room frames: translation error of the relative motion / distance.
  const rpe: number[] = []
  for (let a = 0; a < centers.length; a++) {
    const b = centers.findIndex((c, j) => j > a && c.t - centers[a].t >= 1 - 1e-9)
    if (b < 0 || centers[b].t - centers[a].t > 1.2 || centers[a].mode === 'key') continue
    const dEst = v3.sub(centers[b].est, centers[a].est), dTrue = v3.sub(centers[b].truth, centers[a].truth)
    const dist = v3.norm(dTrue)
    if (dist > 0.05) rpe.push(v3.norm(v3.sub(dEst, dTrue)) / dist)
  }
  const after = modes.slice(Math.max(0, firstLock))
  const blockedFrames = Math.max(0, Math.min(frames / FPS, BLOCKED[1]) - BLOCKED[0]) * FPS
  const trackedFrac = after.filter((m) => m === 'key' || m === 'room' || m === 'relocalized').length / (after.length - blockedFrames)
  const pct = (xs: number[], q: number) => { const s = [...xs].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN }
  const r = {
    trackedPct: 100 * trackedFrac,
    roomFrames: modes.filter((m) => m === 'room').length,
    relocFrames: modes.filter((m) => m === 'relocalized').length,
    coastFrames,
    lossesPerMin: losses / ((frames - Math.max(0, firstLock)) / FPS / 60),
    relocS: relocAfterBlock,
    driftP95: 100 * pct(drift, 0.95),
    driftMed: 100 * pct(drift, 0.5),
    grossP95: 100 * pct(gross, 0.95),
    ate: Math.sqrt(ateSq.reduce((s, x) => s + x, 0) / Math.max(1, ateSq.length)),
    rpe: 100 * pct(rpe, 0.5),
    coverage: (100 * cover.filter(Boolean).length) / Math.max(1, cover.length),
    coverN: cover.length,
    landmarks: free.landmarkCount,
    keyframes: free.keyframeCount,
    gyro: free.gyro.map ? 'learned' : 'not learned',
  }
  console.log(
    `walk seed ${seed}: tracked ${r.trackedPct.toFixed(1)}% (room ${r.roomFrames} of which gyro coast ${r.coastFrames}, relocalized ${r.relocFrames} frames${DEPTH ? ', with depth' : ''}), ` +
    `losses ${r.lossesPerMin.toFixed(2)}/min, relocalize after the block ${r.relocS.toFixed(1)} s, ` +
    `drift p95 ${r.driftP95.toFixed(2)}% (median ${r.driftMed.toFixed(2)}%) of path (with the key's own error: p95 ${r.grossP95.toFixed(2)}%), ATE ${(r.ate * 100).toFixed(1)} cm, ` +
    `RPE ${r.rpe.toFixed(2)}%, r95 coverage ${r.coverage.toFixed(1)}% of ${r.coverN}, ` +
    `${r.landmarks} landmarks, ${r.keyframes} keyframes, gyro ${r.gyro}`,
  )
  return r
}

describe('free camera: walk with the key out of view (synthetic room, labelled stand-in)', () => {
  // About 12 minutes at 640 px: run it on purpose (FREE_WALK=1), as with the soak test. CI runs the
  // unit tests (freecam.unit.test.ts, depth.test.ts).
  it.runIf(!!process.env.FREE_WALK)('holds alignment from the room, relocalizes, and keeps the 95% error honest', () => {
    const r = walk(1)
    expect(r.trackedPct).toBeGreaterThan(90)
    expect(r.relocS).toBeLessThanOrEqual(1)
    expect(r.driftP95).toBeLessThanOrEqual(1)
    expect(r.coverage).toBeGreaterThanOrEqual(90)
    expect(r.coverage).toBeLessThanOrEqual(98)
  }, 600_000)
})
