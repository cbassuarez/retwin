// Free camera: hold the alignment when the key leaves the view, as a third way beside the taped key
// and the feature key. While the key (or the tag map) aligns the camera, natural corners are
// tracked (FAST + pyramidal LK) and triangulated into landmarks with their uncertainty. When the
// key leaves the view, the pose comes from those landmarks through the same weighted LM
// (refinePose: Huber weights, covariance), with gravity and a gyro rotation prior. When tracking
// drops, it relocalizes against stored keyframes (PTAM's small blurry images) or a tag.
//
// Honest error: a landmark's error has two parts. Its own (pixel noise in triangulation) is
// independent between landmarks and goes into each observation's sigma. The error of the pose it
// was made from (its "anchor") is common to all landmarks from that pose: it moves the map
// rigidly, so it does not average down. It is carried to the current camera with the SE(3)
// adjoint and added to the solver's covariance, so the 95% error grows with the lever arm from
// where the map was anchored. Landmarks made from a free pose carry that pose's full covariance.
import { cameraCenter, toCamera, unproject, type Intrinsics, type Pose } from './camera'
import { buildPyramid, fastCorners, lkTrackFB, type Pyramid } from './features'
import type { KeyResult, KeyTracker } from './keying'
import { expSO3, invSym, logSO3, m3, symEig, v3, type Mat3, type Vec2, type Vec3 } from './linalg'
import { refinePose, type Observation, type Solution } from './pose'
import type { Gray } from './vision'

export type FreeMode = 'idle' | 'key' | 'room' | 'relocalized' | 'lost'

export interface DepthSample { z: number; sigma: number }
/** Metric depth along the camera z axis at a level-0 pixel (a LiDAR or depth camera), or null. */
export type DepthSampler = (u: Vec2) => DepthSample | null

export interface FreeInput {
  /** Level-0 gray image, lightly smoothed. */
  gray: Gray
  /** This frame's key and tag result. */
  key: KeyResult
  gravity?: Vec3
  /** Rotation vector integrated over the frame interval, in the device's own axes (rad). */
  gyro?: Vec3
  depth?: DepthSampler
}

export interface FreeResult {
  res: KeyResult
  mode: FreeMode
  landmarks: number
  /** Landmark observations that agreed with this frame's solve. */
  inliers: number
  keyframes: number
  gyro: 'none' | 'learning' | 'ok'
  /** Frames coasted on the gyro (0 when the room or key holds the pose). */
  coast: number
}

export interface FreeConfig {
  /** LK localisation noise, px (1 sigma). */
  pixelSigma: number
  maxTracks: number
  minInliers: number
  /** Ray angle needed to triangulate (deg). */
  parallaxDeg: number
  kfDist: number
  kfAngleDeg: number
  maxKeyframes: number
  maxLandmarks: number
  gravitySigma: number
  levels: number
  /** Largest landmark position error (1 sigma, worst axis) as a fraction of its depth. */
  maxRelSigma: number
  /** Solve a landmark again each time its views spread this much wider (deg). */
  refineStepDeg: number
  /** Longest gyro coast (frames), and how far the camera centre may step each frame (m, 1 sigma). */
  maxCoastFrames: number
  coastStep: number
  /** Known planes in key coordinates (n . X = d): the key wall and the floor, for a quick start. */
  planes?: { n: Vec3; d: number }[]
}

export const FREE_DEFAULTS: FreeConfig = {
  pixelSigma: 0.3,
  maxTracks: 240,
  minInliers: 12,
  parallaxDeg: 4,
  kfDist: 0.3,
  kfAngleDeg: 18,
  maxKeyframes: 48,
  maxLandmarks: 3000,
  gravitySigma: 0.006,
  levels: 4,
  maxRelSigma: 0.015,
  refineStepDeg: 3,
  maxCoastFrames: 30,
  coastStep: 0.012,
}

interface Anchor { pose: Pose; cov: number[][] }
interface Landmark {
  id: number; X: Vec3; cov: number[][]; anchor: Anchor; hits: number; misses: number
  /** Views it was solved from (first + latest), and the widest angle between them so far (deg). */
  views?: TrackObs[]; spread?: number
}
interface TrackObs { u: Vec2; pose: Pose; anchor: Anchor }
interface Track { u: Vec2; lm: number; obs: TrackObs[]; prev?: Vec2 }
interface Keyframe { pose: Pose; anchor: Anchor; sbi: Float32Array; img: Uint8Array; w: number; h: number; pts: { lm: number; u: Vec2 }[] }

/**
 * One free-mode frame after the key path (KeyTracker.process, then settle): the room takes over
 * when the key does not align. Its pose goes back to the key tracker, so the key search starts
 * from where the room says the camera is, and re-aligns as soon as the key is back in view.
 */
export function freeAfterKey(tracker: KeyTracker, free: FreeTracker, key: KeyResult, gravity?: Vec3, gyro?: Vec3, depth?: DepthSampler): FreeResult {
  const out = free.step({ gray: tracker.lastFine!, key, gravity, gyro, depth })
  if ((out.mode === 'room' || out.mode === 'relocalized') && out.res.sol) tracker.prev = out.res.sol
  return out
}

// ---- covariance transport ------------------------------------------------------------------------

/**
 * 6x6 J with delta_cur = J delta_anchor, both in the solver's convention (R' = exp(w) R,
 * t' = t + tau): a rigid map error made by the anchor's pose error, seen at the current camera.
 */
export function anchorTransport(anchor: Pose, cur: Pose): number[][] {
  // T_ca = T_c T_a^-1; Ad(T)(w, v) = (R w, t x R w + R v). Convention change C(w, tau) = (w, tau - w x t).
  const Rca = m3.mul(cur.R, m3.transpose(anchor.R))
  const tca = v3.sub(cur.t, m3.mulVec(Rca, anchor.t))
  const J = Array.from({ length: 6 }, () => new Array(6).fill(0))
  for (let k = 0; k < 6; k++) {
    const e = [0, 0, 0, 0, 0, 0]
    e[k] = 1
    const w: Vec3 = [e[0], e[1], e[2]]
    const v = v3.sub([e[3], e[4], e[5]], v3.cross(w, anchor.t)) // twist of the anchor's left error
    const wc = m3.mulVec(Rca, w)
    const vc = v3.add(v3.cross(tca, wc), m3.mulVec(Rca, v))
    const tau = v3.add(vc, v3.cross(wc, cur.t))
    const out = [wc[0], wc[1], wc[2], tau[0], tau[1], tau[2]]
    for (let r = 0; r < 6; r++) J[r][k] = out[r]
  }
  return J
}

function sandwich(J: number[][], S: number[][]): number[][] {
  const n = J.length, m = S.length
  const JS = J.map((row) => Array.from({ length: m }, (_, j) => row.reduce((s, x, k) => s + x * S[k][j], 0)))
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => JS[i].reduce((s, x, k) => s + x * J[j][k], 0)))
}

function inverse(p: Pose): Pose {
  const Rt = m3.transpose(p.R)
  return { R: Rt, t: v3.scale(m3.mulVec(Rt, p.t), -1) }
}
/** a ∘ b: X -> a(b(X)). */
function compose(a: Pose, b: Pose): Pose {
  return { R: m3.mul(a.R, b.R), t: v3.add(m3.mulVec(a.R, b.t), a.t) }
}

const zeros6 = () => Array.from({ length: 6 }, () => new Array(6).fill(0))
const maxEig = (S: number[][]) => Math.max(...symEig(S).values) // symEig sorts ascending
const trace = (S: number[][]) => S.reduce((s, r, i) => s + r[i], 0)
const addM = (A: number[][], B: number[][]) => A.map((r, i) => r.map((x, j) => x + B[i][j]))

// ---- gyro axes, learned against the camera ------------------------------------------------------------

/** All 48 signed permutation matrices: the device-to-camera axis map is one of them. */
const SIGNED_PERMS: Mat3[] = (() => {
  const out: Mat3[] = []
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
  for (const p of perms) for (let s = 0; s < 8; s++) {
    const M = new Array(9).fill(0)
    for (let r = 0; r < 3; r++) M[r * 3 + p[r]] = (s >> r) & 1 ? -1 : 1
    out.push(M)
  }
  return out
})()

/**
 * Browsers disagree on gyro axes and signs, and the camera image follows the screen. So the map
 * from the gyro's rotation to the camera's is learned, not assumed: while vision tracks, compare
 * each frame's rotation from the solves with the gyro's, and keep the signed permutation that fits
 * far better than any other.
 */
export class GyroAligner {
  pairs: { g: Vec3; v: Vec3 }[] = []
  map: Mat3 | null = null

  reset() { this.pairs = []; this.map = null }

  add(g: Vec3, v: Vec3) {
    if (v3.norm(v) < 0.004) return
    this.pairs.push({ g, v })
    if (this.pairs.length > 240) this.pairs.shift()
    if (this.pairs.length < 15 || this.pairs.length % 5) return
    const errs = SIGNED_PERMS.map((M) => this.pairs.reduce((s, p) => s + v3.norm(v3.sub(m3.mulVec(M, p.g), p.v)) ** 2, 0))
    const order = errs.map((e, i) => [e, i]).sort((a, b) => a[0] - b[0])
    const total = this.pairs.reduce((s, p) => s + v3.norm(p.v) ** 2, 0)
    const [e0, i0] = order[0], [e1] = order[1]
    this.map = e0 < 0.25 * total && e0 < 0.4 * e1 ? SIGNED_PERMS[i0] : null
  }

  /** The camera rotation vector w (R_cur = exp(w) R_prev) for a gyro reading, once learned. */
  toCamera(g: Vec3): Vec3 | null {
    return this.map ? m3.mulVec(this.map, g) : null
  }
}

// ---- small blurry images (PTAM relocalization) --------------------------------------------------------

function smallBlurry(img: Gray): Float32Array {
  const W = 40, H = Math.max(8, Math.round((40 * img.height) / img.width))
  const out = new Float32Array(W * H)
  const sx = img.width / W, sy = img.height / H
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0
    for (let yy = Math.floor(y * sy); yy < Math.floor((y + 1) * sy); yy++)
      for (let xx = Math.floor(x * sx); xx < Math.floor((x + 1) * sx); xx++) { s += img.data[yy * img.width + xx]; n++ }
    out[y * W + x] = s / Math.max(1, n)
  }
  // Blur (3x3 binomial) and remove the mean, so exposure changes do not matter.
  const b = new Float32Array(W * H)
  let mean = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, w = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
      const k = (2 - Math.abs(dx)) * (2 - Math.abs(dy))
      s += k * out[yy * W + xx]; w += k
    }
    b[y * W + x] = s / w
    mean += b[y * W + x]
  }
  mean /= W * H
  for (let i = 0; i < b.length; i++) b[i] -= mean
  return b
}

function ssd(a: Float32Array, b: Float32Array) {
  let s = 0
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d }
  return s
}

// ---- the tracker ---------------------------------------------------------------------------------------

export class FreeTracker {
  K: Intrinsics
  cfg: FreeConfig
  gyro = new GyroAligner()
  private tracks: Track[] = []
  private landmarks = new Map<number, Landmark>()
  private keyframes: Keyframe[] = []
  private nextId = 1
  private prevPyr: Pyramid | null = null
  /** Last camera pose in the map frame (the map's own coordinates), with its covariance. */
  private prev: { pose: Pose; anchor: Anchor } | null = null
  private prevPrevC: Vec3 | null = null
  /**
   * Registration G = T(map <- key): X_map = G X_key. The map frame starts as the first key solve;
   * every later key solve, with the camera tracked in the map, measures G again.
   */
  private G: Pose | null = null
  private Gcov: number[][] | null = null
  private Gsamples: { G: Pose; cov: number[][]; C: Vec3 }[] = []

  constructor(K: Intrinsics, cfg: Partial<FreeConfig> = {}) {
    this.K = K
    this.cfg = { ...FREE_DEFAULTS, ...cfg }
  }

  /** Forget everything (new key position, new camera). */
  reset() {
    this.tracks = []
    this.landmarks.clear()
    this.keyframes = []
    this.prevPyr = null
    this.prev = null
    this.prevPrevC = null
    this.G = null
    this.Gcov = null
    this.Gsamples = []
    this.gyro.reset()
  }

  get landmarkCount() { return this.landmarks.size }
  /** Diagnostics: corner tracks, and how many of them follow a landmark. */
  get trackStats() { return { tracks: this.tracks.length, onLandmarks: this.tracks.filter((t) => t.lm >= 0).length, pending: this.tracks.filter((t) => t.lm < 0 && t.obs.length >= 2).length, registrations: this.Gsamples.length } }
  get keyframeCount() { return this.keyframes.length }

  step(inp: FreeInput): FreeResult {
    const K = this.K
    const pyr = buildPyramid(inp.gray, this.cfg.levels)
    const wCam = inp.gyro ? this.gyro.toCamera(inp.gyro) : null

    // 1. Track the corners from the last frame. With a learned gyro, start each search where a
    //    pure rotation would move it (fast turns stay inside LK's reach).
    if (this.prevPyr) {
      const dR = wCam ? expSO3(wCam) : null
      const live: Track[] = []
      for (const t of this.tracks) {
        let guess = t.u
        if (dR) {
          const r = m3.mulVec(dR, unproject(K, t.u))
          if (r[2] > 0.05) guess = [K.fx * (r[0] / r[2]) + K.cx, K.fy * (r[1] / r[2]) + K.cy]
        }
        const u = lkTrackFB(this.prevPyr, pyr, t.u, guess)
        if (u) { t.prev = t.u; t.u = u; live.push(t) }
        else if (t.lm >= 0) this.miss(t.lm)
      }
      this.tracks = live
    }

    // 2. Is the key (or the tag map) aligning this frame?
    const edgeSampled = inp.key.edges.reduce((s, e) => s + e.sampled, 0)
    const edgeFound = inp.key.edges.reduce((s, e) => s + e.found, 0)
    const knownTags = inp.key.tags.filter((t) => t.known && !t.rejected).length
    const otherFlags = inp.key.flags.filter((f) => !f.startsWith('The app found less than 25%'))
    const keyOk = inp.key.ok && !!inp.key.sol && inp.key.consistency < 2 && otherFlags.length === 0 && (edgeFound >= 0.25 * edgeSampled && edgeSampled > 0 || knownTags > 0)
    const keySol = keyOk ? inp.key.sol! : null

    // 3. The camera in the map frame: from the landmarks (consistent frame to frame), else by
    //    relocalizing, else (no map yet, or lost) from the key through the registration.
    let map: { pose: Pose; anchor: Anchor; from: 'landmarks' | 'reloc' | 'key' | 'coast' } | null = null
    let inliers = 0
    if (this.prev && this.landmarks.size) {
      const r = this.solveFromLandmarks(this.tracks, this.predict(wCam), inp.gravity, wCam, this.cfg.pixelSigma)
      if (r) { map = { pose: r.sol.pose, anchor: { pose: r.sol.pose, cov: r.sol.cov }, from: 'landmarks' }; inliers = r.inliers }
    }
    // While lost, the gyro still turns the last pose (also with the lens covered): a guess for
    // relocalizing, so the keyframe search starts where the landmarks should now appear.
    if (this.lostGuess && wCam) {
      const C = cameraCenter(this.lostGuess), R = m3.mul(expSO3(wCam), this.lostGuess.R)
      this.lostGuess = { R, t: v3.scale(m3.mulVec(R, C), -1) }
    }
    if (!map && this.keyframes.length) {
      const r = this.relocalize(pyr, inp.gravity, this.lostGuess)
      if (r) { map = { pose: r.sol.pose, anchor: { pose: r.sol.pose, cov: r.sol.cov }, from: 'reloc' }; inliers = r.inliers }
    }
    let first = false
    if (keySol && !this.G) {
      // The map frame starts as this key solve: G = identity, uncertain by this solve's error.
      this.G = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }
      this.Gcov = sandwich(anchorTransport(keySol.pose, this.G), keySol.cov)
      first = true
    }
    if (!map && keySol && this.G) {
      // In the map frame the first view has no error (it defines the frame; the key's error is in
      // Gcov). A later key view entering the map this way carries its own error.
      const pose = compose(keySol.pose, inverse(this.G))
      map = { pose, anchor: { pose, cov: first ? zeros6() : keySol.cov }, from: 'key' }
    }

    // A turn in place onto a wall with no landmarks yet: coast on the gyro for a short time.
    if (!map && !keySol && this.prev && wCam && this.coastFrames < this.cfg.maxCoastFrames) {
      const c = this.coastPose(wCam)
      if (c) map = { pose: c.pose, anchor: { pose: c.pose, cov: c.cov }, from: 'coast' }
    }
    this.coastFrames = map?.from === 'coast' ? this.coastFrames + 1 : 0

    // 4. Each key solve with the camera tracked by the landmarks measures the registration again.
    if (keySol && map && (map.from === 'landmarks' || map.from === 'reloc')) this.register(keySol, map.pose)

    // 5. Learn the gyro axes from consecutive solved rotations (the same in any world frame).
    if (map && this.prev && inp.gyro) this.gyro.add(inp.gyro, logSO3(m3.mul(map.pose.R, m3.transpose(this.prev.pose.R))))

    // 6. Map: add views to the corner tracks, triangulate, keep keyframes (all in the map frame).
    if (map?.from === 'coast') {
      // No mapping from a coasted pose: its camera centre is only a guess.
      this.prevPrevC = cameraCenter(map.pose)
      this.prev = { pose: map.pose, anchor: map.anchor }
    } else if (map) {
      this.map(map.pose, map.anchor, inp.depth)
      if (map.from !== 'reloc' && (map.from === 'key' || inliers >= 2 * this.cfg.minInliers)) this.maybeKeyframe(pyr, map.pose, map.anchor)
      this.prevPrevC = this.prev ? cameraCenter(this.prev.pose) : null
      this.prev = { pose: map.pose, anchor: map.anchor }
    } else {
      if (this.prev) this.lostGuess = this.prev.pose
      this.prev = null
      this.prevPrevC = null
    }
    if (map) this.lostGuess = null

    // 7. New corners where there are few tracks.
    if (this.tracks.length < this.cfg.maxTracks) {
      const fresh = fastCorners(inp.gray, { avoid: this.tracks.map((t) => t.u), perCell: 2, cell: 40, threshold: 14 })
      fresh.sort((a, b) => b.score - a.score)
      for (const c of fresh.slice(0, this.cfg.maxTracks - this.tracks.length)) {
        const t: Track = { u: c.u, lm: -1, obs: [] }
        if (map && map.from !== 'coast') {
          t.obs.push({ u: c.u, pose: map.pose, anchor: map.anchor })
          if (inp.depth) this.fromDepth(t, map.pose, map.anchor, inp.depth)
        }
        this.tracks.push(t)
      }
    }
    // Map re-acquisition (as PTAM's map-point search): every 5 frames, find the landmarks of the
    // keyframe that looks most like this view, at their projections, and follow them again. Old,
    // well-placed landmarks then hold the pose when the camera comes back to a mapped place.
    this.frameNo++
    if (map?.from === 'landmarks' && this.frameNo % 5 === 0) this.reacquire(pyr, map.pose)

    // A quick start: corners seen with the key, on the key wall or the floor, placed by their plane.
    // On the first frame they are exact in the map frame (it is defined by this view).
    if (map && map.from === 'key' && this.landmarks.size < 60) this.fromPlanes(map.pose, map.anchor)
    this.prevPyr = pyr

    // 8. Output in key coordinates. With the key aligned: the key solve itself (as in Key mode).
    //    Else the map pose composed with the registration; covariance = the map pose's own plus
    //    the registration's, carried to this camera.
    let mode: FreeMode = keySol ? 'key' : map && this.G ? (map.from === 'reloc' ? 'relocalized' : 'room') : !this.G ? 'idle' : 'lost'
    let res: KeyResult = inp.key
    if (!keySol && map && this.G && this.Gcov && map.from !== 'key') {
      const pose = compose(map.pose, this.G)
      // Same camera, other world frame: t_key = R_map t_G + t_map, so tau_key = tau - [R_map t_G]x w.
      const a = m3.mulVec(map.pose.R, this.G.t)
      const C = map.anchor.cov
      const Jc: number[][] = Array.from({ length: 6 }, (_, r) => Array.from({ length: 6 }, (_, c) => (r === c ? 1 : 0)))
      const ax = [[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]]
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) Jc[3 + r][c] = -ax[r][c]
      const mapPart = sandwich(Jc, C), regPart = sandwich(anchorTransport(this.G, pose), this.Gcov)
      const cov = addM(mapPart, regPart)
      const sdRot = (M: number[][]) => (Math.sqrt(M[0][0] + M[1][1] + M[2][2]) * 180) / Math.PI
      const sdPos = (M: number[][]) => Math.sqrt(M[3][3] + M[4][4] + M[5][5])
      this.lastParts = { mapRotDeg: sdRot(mapPart), mapPos: sdPos(mapPart), regRotDeg: sdRot(regPart), regPos: sdPos(regPart), nReg: this.Gsamples.length, regRotAtKeyDeg: sdRot(this.Gcov) }
      const base = this.lastSol ?? inp.key.sol
      const sol: Solution = { ...(base ?? this.blankSolution()), pose, cov, dPoseDf: undefined, dPoseDk: undefined }
      res = { ok: true, sol, tags: inp.key.tags, edges: inp.key.edges, consistency: 1, flipRatio: Infinity, usedGravity: !!inp.gravity, flags: [], bands: inp.key.bands }
    } else if (!keySol) mode = this.G ? 'lost' : 'idle'
    if (keySol) this.lastSol = keySol
    return { res, mode, landmarks: this.landmarks.size, inliers, keyframes: this.keyframes.length, gyro: !inp.gyro ? 'none' : this.gyro.map ? 'ok' : 'learning', coast: this.coastFrames }
  }

  private coastFrames = 0
  private frameNo = 0

  private reacquire(pyr: Pyramid, pose: Pose) {
    const K = this.K
    const followed = new Set(this.tracks.map((t) => t.lm))
    const angle = (k: Keyframe) => v3.norm(logSO3(m3.mul(k.pose.R, m3.transpose(pose.R))))
    const C = cameraCenter(pose)
    const cand = this.keyframes
      .filter((k) => angle(k) < (30 * Math.PI) / 180 && v3.norm(v3.sub(cameraCenter(k.pose), C)) < 1.5)
      .map((k) => ({ k, fresh: k.pts.filter((p) => !followed.has(p.lm) && this.landmarks.has(p.lm)).length }))
      .filter((c) => c.fresh >= 10)
      .sort((a, b) => angle(a.k) - angle(b.k))[0]
    if (!cand) return
    const k = cand.k
    const kfPyr = buildPyramid({ width: k.w, height: k.h, data: Float32Array.from(k.img) }, pyr.length - 1)
    const cur = pyr.slice(1)
    let added = 0
    for (const p of k.pts) {
      if (followed.has(p.lm) || this.tracks.length >= this.cfg.maxTracks + 60) continue
      const lm = this.landmarks.get(p.lm)
      if (!lm) continue
      const Xc = toCamera(pose, lm.X)
      if (Xc[2] < 0.1) continue
      const u: Vec2 = [(K.fx * Xc[0]) / Xc[2] + K.cx, (K.fy * Xc[1]) / Xc[2] + K.cy]
      if (u[0] < 8 || u[1] < 8 || u[0] > K.width - 9 || u[1] > K.height - 9) continue
      const p1: Vec2 = [(p.u[0] + 0.5) / 2 - 0.5, (p.u[1] + 0.5) / 2 - 0.5]
      const g1: Vec2 = [(u[0] + 0.5) / 2 - 0.5, (u[1] + 0.5) / 2 - 0.5]
      const q1 = lkTrackFB(kfPyr, cur, p1, g1, 0.8, 18)
      if (!q1) continue
      const q: Vec2 = [2 * (q1[0] + 0.5) - 0.5, 2 * (q1[1] + 0.5) - 0.5]
      // Only where the landmark is predicted: the pose is known here, so a far match is a wrong one.
      if (Math.hypot(q[0] - u[0], q[1] - u[1]) > 4) continue
      this.tracks.push({ u: q, lm: p.lm, obs: [] })
      followed.add(p.lm)
      added++
    }
    this.reacquired += added
  }
  /** Diagnostics: landmarks picked up again by reacquire(). */
  reacquired = 0
  /** Diagnostics: the last relocalization's candidates (view angle, matches, inliers). */
  relocTries: string[] = []
  private why = ''
  /** While lost: the last pose turned by the gyro since (camera centre held). */
  private lostGuess: Pose | null = null

  /**
   * The gyro turn applied to the last pose, with the camera centre held. Only while the corners
   * move as a pure turn moves them (median within 2 px), so the camera has not stepped far. Its
   * covariance: the last pose's, the gyro's error for this turn, and a centre step that grows by
   * coastStep each frame (a steady drift, not a random walk).
   */
  private coastPose(wCam: Vec3): { pose: Pose; cov: number[][] } | null {
    const K = this.K
    const p = this.prev!
    const dR = expSO3(wCam)
    const R = m3.mul(dR, p.pose.R)
    const C = cameraCenter(p.pose)
    const pose: Pose = { R, t: v3.scale(m3.mulVec(R, C), -1) }
    const res: number[] = []
    for (const t of this.tracks) {
      if (!t.prev) continue
      const r = m3.mulVec(dR, unproject(K, t.prev))
      if (r[2] < 0.05) continue
      res.push(Math.hypot((K.fx * r[0]) / r[2] + K.cx - t.u[0], (K.fy * r[1]) / r[2] + K.cy - t.u[1]))
    }
    if (res.length < 20) return null
    res.sort((a, b) => a - b)
    if (res[res.length >> 1] > 2) return null
    const sr = 0.002 + 0.05 * v3.norm(wCam)
    // t = -R C: a rotation error w moves t by [a]x w with a = R C.
    const a = m3.mulVec(R, C)
    const J = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]]
    const k = this.coastFrames + 1
    const step2 = this.cfg.coastStep ** 2 * (2 * k - 1)
    const Q = J.map((ri, i) => J.map((rj, j) => sr * sr * (ri[0] * rj[0] + ri[1] * rj[1] + ri[2] * rj[2]) + (i === j && i >= 3 ? step2 : 0)))
    return { pose, cov: addM(sandwich(anchorTransport(p.pose, pose), p.anchor.cov), Q) }
  }

  private lastSol: Solution | null = null
  lastSolve: { lmRotDeg: number; commonRotDeg: number; s0: number; anchors: number; worstAnchorRotDeg: number } | null = null
  /** Diagnostics: where the output covariance comes from. */
  lastParts: { mapRotDeg: number; mapPos: number; regRotDeg: number; regPos: number; nReg: number; regRotAtKeyDeg: number } | null = null

  private blankSolution(): Solution {
    return { pose: { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, cov: [], chi2: 0, dof: 1, s0: 1, rmsPx: 0, inliers: [], normalized: [], iterations: 0 }
  }

  /**
   * One more measurement of the registration: G_i = T(map <- cam) T(cam <- key). Fused with the
   * earlier ones; its covariance is the larger of what the solves claim and how much they
   * actually scatter, with averaging credit only for distinct viewpoints (at most 10).
   */
  private register(key: Solution, mapPose: Pose) {
    const Gi = compose(inverse(mapPose), key.pose)
    const cov = sandwich(anchorTransport(key.pose, Gi), key.cov)
    this.Gsamples.push({ G: Gi, cov, C: cameraCenter(mapPose) })
    if (this.Gsamples.length > 120) this.Gsamples.shift()
    const ref = this.G ?? Gi
    const dev = (g: Pose) => { const w = logSO3(m3.mul(g.R, m3.transpose(ref.R))); return [w[0], w[1], w[2], g.t[0] - ref.t[0], g.t[1] - ref.t[1], g.t[2] - ref.t[2]] }
    // Robust weighted mean in the tangent space at the current estimate.
    let keep = this.Gsamples
    for (let pass = 0; pass < 2; pass++) {
      const info = keep.map((s) => invSym(s.cov))
      const H = Array.from({ length: 6 }, () => new Array(6).fill(0)), b = new Array(6).fill(0)
      keep.forEach((s, k) => { const d = dev(s.G); for (let r = 0; r < 6; r++) { for (let c = 0; c < 6; c++) H[r][c] += info[k][r][c]; for (let c = 0; c < 6; c++) b[r] += info[k][r][c] * d[c] } })
      const Hi = invSym(H)
      const mean = Hi.map((row) => row.reduce((s, x, c) => s + x * b[c], 0))
      // Drop measurements more than 5 sigma (their own) from the mean.
      const next = keep.filter((s, k) => { const d = dev(s.G).map((x, r) => x - mean[r]); const q = d.reduce((acc, x, r) => acc + x * info[k][r].reduce((t, y, c) => t + y * d[c], 0), 0); return q < 25 })
      if (pass === 1 || next.length === keep.length || next.length < 3) {
        const meanG: Pose = { R: m3.mul(expSO3([mean[0], mean[1], mean[2]]), ref.R), t: [ref.t[0] + mean[3], ref.t[1] + mean[4], ref.t[2] + mean[5]] }
        // Empirical scatter about the mean, and the mean of the claimed covariances.
        const n = keep.length
        const S = Array.from({ length: 6 }, () => new Array(6).fill(0)), F = Array.from({ length: 6 }, () => new Array(6).fill(0))
        for (const s of keep) {
          const d = dev(s.G).map((x, r) => x - mean[r])
          for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) { S[r][c] += (d[r] * d[c]) / n; F[r][c] += s.cov[r][c] / n }
        }
        // Averaging credit: the effective sample size of a correlated series, n / (1 + 2 sum rho_k)
        // (Geyer's initial positive sequence), per axis, the smallest of the six.
        const devs = keep.map((s) => dev(s.G).map((x, r) => x - mean[r]))
        let nEff = n
        for (let r = 0; r < 6; r++) {
          const v0 = devs.reduce((acc, d) => acc + d[r] * d[r], 0) / n
          if (v0 <= 0) continue
          let sum = 0
          for (let k = 1; k < n - 1; k++) {
            let c = 0
            for (let i = 0; i + k < n; i++) c += devs[i][r] * devs[i + k][r]
            const rho = c / (n * v0)
            if (rho <= 0.05) break
            sum += rho
          }
          nEff = Math.min(nEff, n / (1 + 2 * sum))
        }
        nEff = Math.max(1, nEff)
        this.G = meanG
        this.Gcov = F.map((row, r) => row.map((x, c) => (x + S[r][c]) / nEff))
        return
      }
      keep = next
    }
  }

  /** Bootstrap: corners on the key wall (z = 0) or the floor, placed by their plane from a key view. */
  private fromPlanes(pose: Pose, anchor: Anchor) {
    const planes = this.cfg.planes
    if (!planes?.length || !this.G) return
    const K = this.K
    const C = cameraCenter(pose)
    const Ginv = inverse(this.G)
    for (const t of this.tracks) {
      if (t.lm >= 0) continue
      const d = v3.normalize(m3.mulVec(m3.transpose(pose.R), unproject(K, t.u)))
      // Planes are in key coordinates: bring the ray into them.
      const Ck = m3.mulVec(Ginv.R, C).map((x, i) => x + Ginv.t[i]) as Vec3
      const dk = m3.mulVec(Ginv.R, d)
      let best: { s: number; n: Vec3 } | null = null
      for (const pl of planes) {
        const den = v3.dot(pl.n, dk)
        if (Math.abs(den) < 0.2) continue
        const sHit = (pl.d - v3.dot(pl.n, Ck)) / den
        if (sHit > 0.2 && (!best || sHit < best.s)) best = { s: sHit, n: pl.n }
      }
      if (!best) continue
      const Xk = v3.add(Ck, v3.scale(dk, best.s))
      const X = v3.add(m3.mulVec(this.G.R, Xk), this.G.t)
      // Own error: pixel noise across the ray, and 1 cm off the plane (paint, frames, the plane itself).
      const lat = (this.cfg.pixelSigma * best.s) / K.fx
      const along = 0.01 / Math.max(0.2, Math.abs(v3.dot(best.n, dk)))
      const Rt = m3.transpose(pose.R)
      const R3 = [[Rt[0], Rt[1], Rt[2]], [Rt[3], Rt[4], Rt[5]], [Rt[6], Rt[7], Rt[8]]]
      const cov = sandwich(R3, [[lat * lat, 0, 0], [0, lat * lat, 0], [0, 0, along * along]])
      const lm: Landmark = { id: this.nextId++, X, cov, anchor, hits: 0, misses: 0 }
      this.landmarks.set(lm.id, lm)
      t.lm = lm.id
      t.obs = []
    }
  }

  // ---- solve -----------------------------------------------------------------------------------------

  private predict(wCam: Vec3 | null): Pose {
    const p = this.prev!.pose
    const R = wCam ? m3.mul(expSO3(wCam), p.R) : p.R
    const C = cameraCenter(p)
    const Cn = this.prevPrevC ? v3.add(C, v3.sub(C, this.prevPrevC)) : C
    return { R, t: v3.scale(m3.mulVec(R, Cn), -1) }
  }

  private landmarkObs(lm: Landmark, u: Vec2, init: Pose, pixelSigma: number): Observation | null {
    const Xc = toCamera(init, lm.X)
    if (Xc[2] < 0.1) return null
    // The landmark's own error, seen from here (independent between landmarks).
    const s = Math.sqrt(Math.max(0, maxEig(lm.cov)))
    const lmPx = (this.K.fx * s) / Xc[2]
    return { kind: 'point', X: lm.X, u, sigma: Math.hypot(pixelSigma, lmPx), group: `lm:${lm.id}` }
  }

  private solveFromLandmarks(tracks: Track[], init: Pose, gravity: Vec3 | undefined, wCam: Vec3 | null, pixelSigma: number) {
    const used: Track[] = []
    const obs: Observation[] = []
    for (const t of tracks) {
      if (t.lm < 0) continue
      const lm = this.landmarks.get(t.lm)
      if (!lm) { t.lm = -1; continue }
      const o = this.landmarkObs(lm, t.u, init, pixelSigma)
      if (!o) continue
      obs.push(o)
      used.push(t)
    }
    if (obs.length < this.cfg.minInliers) { this.why = `obs ${obs.length}`; return null }
    const nLm = obs.length
    // World down in the map frame: G.R [0,-1,0] (the map is the key frame turned by the registration).
    if (gravity) obs.push({ kind: 'gravity', down: gravity, sigma: this.cfg.gravitySigma, group: 'gravity', world: this.G ? m3.mulVec(this.G.R, [0, -1, 0]) : undefined })
    // Gyro prior: the last rotation turned by the gyro. Noise grows with the turn (timing, scale).
    if (wCam && this.prev) obs.push({ kind: 'rotation', R: init.R, sigma: 0.002 + 0.05 * v3.norm(wCam), group: 'gyro' })
    const sol = refinePose(obs, this.K, init)
    if (!sol) { this.why = 'LM'; return null }
    let inl = 0
    const anchors = new Map<Anchor, number>()
    for (let i = 0; i < nLm; i++) {
      const lm = this.landmarks.get(used[i].lm)!
      if (sol.normalized[i] < 3) { inl++; lm.hits++; anchors.set(lm.anchor, (anchors.get(lm.anchor) ?? 0) + 1) }
      else { this.miss(lm.id); used[i].lm = -1; used[i].obs = [] }
    }
    if (inl < this.cfg.minInliers || inl < 0.5 * nLm) { this.why = `inl ${inl}/${nLm} med ${[...sol.normalized.slice(0, nLm)].sort((a, b) => a - b)[nLm >> 1].toFixed(1)}`; return null }
    // The map's own error, common to the landmarks: their anchors' errors carried to this camera.
    // The anchors share most of their error (each was solved from the ones before), so the pose
    // takes their average error; with fully shared errors the average of the covariances is an
    // upper bound on the covariance of the average.
    let common: number[][] | null = null
    for (const [a, n] of anchors) {
      const c = sandwich(anchorTransport(a.pose, sol.pose), a.cov).map((r) => r.map((x) => (x * n) / inl))
      common = common ? addM(common, c) : c
    }
    const sdR = (M: number[][]) => (Math.sqrt(M[0][0] + M[1][1] + M[2][2]) * 180) / Math.PI
    this.lastSolve = { lmRotDeg: sdR(sol.cov), commonRotDeg: common ? sdR(common) : 0, s0: sol.s0, anchors: anchors.size, worstAnchorRotDeg: Math.max(0, ...[...anchors.keys()].map((a) => sdR(a.cov))) }
    return { sol: { ...sol, cov: common ? addM(sol.cov, common) : sol.cov }, inliers: inl }
  }

  private miss(id: number) {
    const lm = this.landmarks.get(id)
    if (!lm) return
    lm.misses++
    if (lm.misses > 4 && lm.misses > lm.hits / 3) this.landmarks.delete(id)
  }

  // ---- mapping ----------------------------------------------------------------------------------------

  private map(pose: Pose, anchor: Anchor, depth?: DepthSampler) {
    const K = this.K
    const C = cameraCenter(pose)
    for (const t of this.tracks) {
      if (t.lm >= 0) { this.refine(t, pose, anchor); continue }
      const last = t.obs[t.obs.length - 1]
      if (last && v3.norm(v3.sub(cameraCenter(last.pose), C)) < 0.01 && v3.norm(logSO3(m3.mul(pose.R, m3.transpose(last.pose.R)))) < 0.008) continue
      t.obs.push({ u: t.u, pose, anchor })
      if (t.obs.length > 6) t.obs.splice(1, 1) // keep the first view (widest baseline) and the latest ones
      if (depth && this.fromDepth(t, pose, anchor, depth)) continue
      if (t.obs.length < 2) continue
      const f = t.obs[0]
      const r0 = m3.mulVec(m3.transpose(f.pose.R), unproject(K, f.u))
      const r1 = m3.mulVec(m3.transpose(pose.R), unproject(K, t.u))
      const ang = Math.acos(Math.min(1, v3.dot(v3.normalize(r0), v3.normalize(r1)))) * (180 / Math.PI)
      if (ang < this.cfg.parallaxDeg) continue
      const lm = this.triangulate(t.obs)
      if (lm) { t.lm = lm.id; t.obs = [] }
      else if (ang > 12) t.obs = [t.obs[t.obs.length - 1]] // inconsistent: start again from here
    }
    if (this.landmarks.size > this.cfg.maxLandmarks) {
      // Drop the least useful (fewest hits) of the landmarks no track is following.
      const followed = new Set(this.tracks.map((t) => t.lm))
      const idle = [...this.landmarks.values()].filter((l) => !followed.has(l.id)).sort((a, b) => a.hits - b.hits)
      for (const l of idle.slice(0, this.landmarks.size - this.cfg.maxLandmarks)) this.landmarks.delete(l.id)
    }
  }

  /** A landmark straight from a depth sample (LiDAR / depth camera): no parallax needed. */
  private fromDepth(t: Track, pose: Pose, anchor: Anchor, depth: DepthSampler): boolean {
    const d = depth(t.u)
    if (!d || d.z < 0.15) return false
    const K = this.K
    const ray = unproject(K, t.u)
    const Xc: Vec3 = [ray[0] * d.z, ray[1] * d.z, d.z]
    // Camera-frame covariance: lateral from pixel noise, along z from the depth sensor.
    const lat = (this.cfg.pixelSigma * d.z) / K.fx
    const Cc = [[lat * lat, 0, 0], [0, lat * lat, 0], [0, 0, d.sigma * d.sigma]]
    const Rt = m3.transpose(pose.R)
    const R3 = [[Rt[0], Rt[1], Rt[2]], [Rt[3], Rt[4], Rt[5]], [Rt[6], Rt[7], Rt[8]]]
    const X = m3.mulVec(Rt, v3.sub(Xc, pose.t))
    const lm: Landmark = { id: this.nextId++, X, cov: sandwich(R3, Cc), anchor, hits: 0, misses: 0 }
    this.landmarks.set(lm.id, lm)
    t.lm = lm.id
    t.obs = []
    return true
  }

  /**
   * A landmark seen again from a wider angle is solved again from all its views (first and
   * latest): its error shrinks as the angle grows, as in the mapping half of PTAM.
   */
  private refine(t: Track, pose: Pose, anchor: Anchor) {
    const lm = this.landmarks.get(t.lm)
    if (!lm?.views?.length) return
    const K = this.K
    const f = lm.views[0]
    const r0 = m3.mulVec(m3.transpose(f.pose.R), unproject(K, f.u))
    const r1 = m3.mulVec(m3.transpose(pose.R), unproject(K, t.u))
    const ang = Math.acos(Math.min(1, v3.dot(v3.normalize(r0), v3.normalize(r1)))) * (180 / Math.PI)
    if (ang < (lm.spread ?? 0) + this.cfg.refineStepDeg || ang > 45) return
    const views = [...lm.views, { u: t.u, pose, anchor }]
    if (views.length > 6) views.splice(1, 1)
    const p = this.solvePoint(views)
    if (!p || trace(p.cov) >= trace(lm.cov)) return
    lm.X = p.X; lm.cov = p.cov; lm.anchor = p.anchor; lm.views = views; lm.spread = ang
  }

  /** Least-squares point from all views (midpoint), Gauss-Newton on reprojection, covariance. */
  private triangulate(obs: TrackObs[]): Landmark | null {
    const p = this.solvePoint(obs)
    if (!p) return null
    const K = this.K
    const f = obs[0], l = obs[obs.length - 1]
    const r0 = m3.mulVec(m3.transpose(f.pose.R), unproject(K, f.u))
    const r1 = m3.mulVec(m3.transpose(l.pose.R), unproject(K, l.u))
    const spread = Math.acos(Math.min(1, v3.dot(v3.normalize(r0), v3.normalize(r1)))) * (180 / Math.PI)
    const lm: Landmark = { id: this.nextId++, X: p.X, cov: p.cov, anchor: p.anchor, hits: 0, misses: 0, views: obs.slice(), spread }
    this.landmarks.set(lm.id, lm)
    return lm
  }

  private solvePoint(obs: TrackObs[]): { X: Vec3; cov: number[][]; anchor: Anchor } | null {
    const K = this.K
    // Midpoint: minimize the sum of squared distances to the rays.
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]
    for (const o of obs) {
      const C = cameraCenter(o.pose)
      const d = v3.normalize(m3.mulVec(m3.transpose(o.pose.R), unproject(K, o.u)))
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const P = (i === j ? 1 : 0) - d[i] * d[j]
        A[i][j] += P
        b[i] += P * C[j]
      }
    }
    const Ai = invSym(A)
    let X: Vec3 = [0, 1, 2].map((i) => Ai[i][0] * b[0] + Ai[i][1] * b[1] + Ai[i][2] * b[2]) as Vec3
    const s2 = this.cfg.pixelSigma ** 2
    let H: number[][] = []
    for (let it = 0; it < 6; it++) {
      H = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
      const g = [0, 0, 0]
      for (const o of obs) {
        const Xc = toCamera(o.pose, X)
        if (Xc[2] < 0.15) return null
        const iz = 1 / Xc[2]
        const u = [K.fx * Xc[0] * iz + K.cx, K.fy * Xc[1] * iz + K.cy]
        const r = [u[0] - o.u[0], u[1] - o.u[1]]
        // d u / d X = d u / d Xc * R
        const Jc = [[K.fx * iz, 0, -K.fx * Xc[0] * iz * iz], [0, K.fy * iz, -K.fy * Xc[1] * iz * iz]]
        const R = o.pose.R
        const J = Jc.map((row) => [0, 1, 2].map((j) => row[0] * R[j] + row[1] * R[3 + j] + row[2] * R[6 + j]))
        for (let a = 0; a < 3; a++) {
          for (let c = 0; c < 3; c++) H[a][c] += J[0][a] * J[0][c] + J[1][a] * J[1][c]
          g[a] += J[0][a] * r[0] + J[1][a] * r[1]
        }
      }
      const Hi = invSym(H)
      const dX = [0, 1, 2].map((i) => -(Hi[i][0] * g[0] + Hi[i][1] * g[1] + Hi[i][2] * g[2]))
      X = [X[0] + dX[0], X[1] + dX[1], X[2] + dX[2]]
      if (Math.hypot(...dX) < 1e-6) break
    }
    // Check every view and the uncertainty.
    for (const o of obs) {
      const Xc = toCamera(o.pose, X)
      if (Xc[2] < 0.15) return null
      const u = [K.fx * Xc[0] / Xc[2] + K.cx, K.fy * Xc[1] / Xc[2] + K.cy]
      if (Math.hypot(u[0] - o.u[0], u[1] - o.u[1]) > 2.5) return null
    }
    const cov = invSym(H).map((r) => r.map((x) => x * s2))
    const depth = v3.norm(v3.sub(X, cameraCenter(obs[obs.length - 1].pose)))
    if (Math.sqrt(maxEig(cov)) > this.cfg.maxRelSigma * depth) return null
    // The common-mode error comes from the views' poses, which share most of it: the middle one.
    const byTrace = obs.map((o) => o.anchor).sort((a, b) => trace(a.cov) - trace(b.cov))
    return { X, cov, anchor: byTrace[Math.floor(byTrace.length / 2)] }
  }

  private maybeKeyframe(pyr: Pyramid, pose: Pose, anchor: Anchor) {
    const pts = this.tracks.filter((t) => t.lm >= 0 && this.landmarks.has(t.lm)).map((t) => ({ lm: t.lm, u: [t.u[0], t.u[1]] as Vec2 }))
    if (pts.length < 20) return
    const C = cameraCenter(pose)
    const near = this.keyframes.some((k) =>
      v3.norm(v3.sub(cameraCenter(k.pose), C)) < this.cfg.kfDist &&
      v3.norm(logSO3(m3.mul(pose.R, m3.transpose(k.pose.R)))) < (this.cfg.kfAngleDeg * Math.PI) / 180)
    if (near) return
    const L1 = pyr[1] ?? pyr[0]
    const img = new Uint8Array(L1.width * L1.height)
    for (let i = 0; i < img.length; i++) img[i] = Math.max(0, Math.min(255, Math.round(L1.data[i])))
    this.keyframes.push({ pose, anchor, sbi: smallBlurry(pyr[0]), img, w: L1.width, h: L1.height, pts })
    // Keep the first keyframe (best anchored, usually the key in view); drop the oldest of the rest.
    if (this.keyframes.length > this.cfg.maxKeyframes) this.keyframes.splice(1, 1)
  }

  // ---- relocalization ------------------------------------------------------------------------------------

  private relocalize(pyr: Pyramid, gravity: Vec3 | undefined, guess: Pose | null) {
    const K = this.K
    const sbi = smallBlurry(pyr[0])
    // With a gyro guess: the keyframes that look the same way (within 35 deg), nearest first;
    // then by image likeness.
    const viewAngle = (k: Keyframe) => guess ? v3.norm(logSO3(m3.mul(k.pose.R, m3.transpose(guess.R)))) : 0
    const byLook = guess ? this.keyframes.filter((k) => viewAngle(k) < (35 * Math.PI) / 180).sort((a, b) => viewAngle(a) - viewAngle(b)).slice(0, 3) : []
    const bySbi = this.keyframes.map((k) => ({ k, d: ssd(sbi, k.sbi) })).sort((a, b) => a.d - b.d).map((x) => x.k)
    const ranked = [...byLook, ...bySbi.filter((k) => !byLook.includes(k))].slice(0, 4)
    const cur = pyr.slice(1)
    this.relocTries = [`${this.keyframes.length}kf ${byLook.length} near`]
    for (const k of ranked) {
      const kfGray: Gray = { width: k.w, height: k.h, data: Float32Array.from(k.img) }
      const kfPyr = buildPyramid(kfGray, cur.length)
      const matches: Track[] = []
      for (const p of k.pts) {
        if (!this.landmarks.has(p.lm)) continue
        const p1: Vec2 = [(p.u[0] + 0.5) / 2 - 0.5, (p.u[1] + 0.5) / 2 - 0.5]
        // Start where the gyro guess puts the landmark (else where the keyframe saw it).
        let g1 = p1
        if (guess) {
          const lm = this.landmarks.get(p.lm)!
          const Xc = toCamera(guess, lm.X)
          if (Xc[2] < 0.1) continue
          const u = [(K.fx * Xc[0]) / Xc[2] + K.cx, (K.fy * Xc[1]) / Xc[2] + K.cy]
          if (u[0] < 4 || u[1] < 4 || u[0] > K.width - 5 || u[1] > K.height - 5) continue
          g1 = [(u[0] + 0.5) / 2 - 0.5, (u[1] + 0.5) / 2 - 0.5]
        }
        const q1 = lkTrackFB(kfPyr, cur, p1, g1, 0.8, 18)
        if (!q1) continue
        matches.push({ u: [2 * (q1[0] + 0.5) - 0.5, 2 * (q1[1] + 0.5) - 0.5], lm: p.lm, obs: [] })
      }
      if (matches.length < this.cfg.minInliers + 3) { this.relocTries.push(`${(viewAngle(k) * 180 / Math.PI).toFixed(0)}deg ${matches.length}m`); continue }
      // With the gyro's rotation, only the position is unknown: 2-point RANSAC on it, so wrong
      // matches (repeated texture) cannot drag the solve.
      let use = matches
      let init: Pose = guess ?? k.pose
      if (guess) {
        const best = this.translationRansac(matches, guess.R)
        if (!best || best.inliers.length < this.cfg.minInliers) { this.relocTries.push(`${(viewAngle(k) * 180 / Math.PI).toFixed(0)}deg ${matches.length}m ransac ${best?.inliers.length ?? 0}`); continue }
        use = best.inliers
        init = { R: guess.R, t: best.t }
      }
      const prevSaved = this.prev
      this.prev = { pose: k.pose, anchor: k.anchor }
      // A match against a keyframe seen from elsewhere is good to 1-2 px (the patch warps).
      const r = this.solveFromLandmarks(use, init, gravity, null, Math.max(2, 2 * this.cfg.pixelSigma))
      this.prev = prevSaved
      this.relocTries.push(`${(viewAngle(k) * 180 / Math.PI).toFixed(0)}deg ${matches.length}m ${r ? r.inliers : this.why}`)
      if (!r || r.inliers < this.cfg.minInliers + 3) continue
      // The gyro knows the rotation well: a solve that disagrees by more than 2 deg matched the
      // wrong copy of a repeated texture.
      if (guess && v3.norm(logSO3(m3.mul(r.sol.pose.R, m3.transpose(guess.R)))) > (2 * Math.PI) / 180) { this.relocTries.push('gyro gate'); continue }
      // Continue tracking from the matches that agreed.
      const have = new Set(this.tracks.map((t) => t.lm))
      for (const m of use) if (m.lm >= 0 && !have.has(m.lm)) this.tracks.push(m)
      return r
    }
    return null
  }

  /**
   * Camera translation t for a known rotation R from 2D-3D matches: each match gives two linear
   * equations (the ray through the pixel is parallel to R X + t). RANSAC over pairs, inliers
   * within 10 px; then least squares on the inliers. Deterministic (fixed sample order).
   */
  private translationRansac(matches: Track[], R: Mat3): { t: Vec3; inliers: Track[] } | null {
    const K = this.K
    const rows = matches.map((m) => {
      const X = this.landmarks.get(m.lm)!.X
      const Y = m3.mulVec(R, X)
      const x = (m.u[0] - K.cx) / K.fx, y = (m.u[1] - K.cy) / K.fy
      // t_x - x t_z = x Y_z - Y_x ; t_y - y t_z = y Y_z - Y_y
      return { m, Y, a: [[1, 0, -x], [0, 1, -y]], b: [x * Y[2] - Y[0], y * Y[2] - Y[1]] }
    })
    const solve = (rs: typeof rows): Vec3 | null => {
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], g = [0, 0, 0]
      for (const r of rs) for (let e = 0; e < 2; e++) for (let i = 0; i < 3; i++) { g[i] += r.a[e][i] * r.b[e]; for (let j = 0; j < 3; j++) A[i][j] += r.a[e][i] * r.a[e][j] }
      const Ai = invSym(A)
      const t = [0, 1, 2].map((i) => Ai[i][0] * g[0] + Ai[i][1] * g[1] + Ai[i][2] * g[2]) as Vec3
      return t.every(Number.isFinite) ? t : null
    }
    const fits = (t: Vec3) => rows.filter((r) => {
      const z = r.Y[2] + t[2]
      if (z < 0.1) return false
      // Wide enough for the guess's own rotation error (~0.5 deg); LM then refines R and t.
      return Math.hypot((K.fx * (r.Y[0] + t[0])) / z + K.cx - r.m.u[0], (K.fy * (r.Y[1] + t[1])) / z + K.cy - r.m.u[1]) < 10
    })
    let best: typeof rows = []
    let s = 12345
    const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296 }
    for (let it = 0; it < 80 && rows.length >= 2; it++) {
      const i = Math.floor(rnd() * rows.length)
      let j = Math.floor(rnd() * (rows.length - 1)); if (j >= i) j++
      const t = solve([rows[i], rows[j]])
      if (!t) continue
      const f = fits(t)
      if (f.length > best.length) best = f
    }
    if (best.length < 3) return null
    const t = solve(best)
    if (!t) return null
    return { t, inliers: fits(t).map((r) => r.m) }
  }
}
