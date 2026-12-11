import { project, projectCam, toCamera, pixelToPlane, unproject, type Intrinsics, type Pose } from './camera'
import { expSO3, invSym, logSO3, m3, nearestRotation, solve, symEig, v3, type Mat3, type Vec2, type Vec3 } from './linalg'

// ---------------------------------------------------------------------------
// Homography (normalized DLT)
// ---------------------------------------------------------------------------

function normalizer(pts: Vec2[]): Mat3 {
  let mx = 0, my = 0
  for (const p of pts) { mx += p[0]; my += p[1] }
  mx /= pts.length; my /= pts.length
  let md = 0
  for (const p of pts) md += Math.hypot(p[0] - mx, p[1] - my)
  md /= pts.length
  const s = Math.SQRT2 / (md || 1)
  return [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1]
}

function applyH(H: Mat3, p: Vec2): Vec2 {
  const w = H[6] * p[0] + H[7] * p[1] + H[8]
  return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w]
}

/** Homography mapping src -> dst, at least 4 correspondences. */
export function homographyDLT(src: Vec2[], dst: Vec2[]): Mat3 {
  if (src.length < 4) throw new Error('homography needs 4 points')
  const Ts = normalizer(src), Td = normalizer(dst)
  const ATA = Array.from({ length: 9 }, () => new Array(9).fill(0))
  for (let i = 0; i < src.length; i++) {
    const [x, y] = applyH(Ts, src[i])
    const [u, v] = applyH(Td, dst[i])
    const r1 = [-x, -y, -1, 0, 0, 0, u * x, u * y, u]
    const r2 = [0, 0, 0, -x, -y, -1, v * x, v * y, v]
    for (const r of [r1, r2]) for (let a = 0; a < 9; a++) for (let b = 0; b < 9; b++) ATA[a][b] += r[a] * r[b]
  }
  const h = symEig(ATA).vectors[0]
  const Hn: Mat3 = h.slice()
  const H = m3.mul(m3.inverse(Td), m3.mul(Hn, Ts))
  const s = H[8] !== 0 ? 1 / H[8] : 1
  return H.map((x) => x * s)
}

/** Pose of a plane (model points (x, y, 0)) from the homography model->pixels. */
export function poseFromHomography(H: Mat3, K: Intrinsics): Pose {
  const Kinv = m3.inverse([K.fx, 0, K.cx, 0, K.fy, K.cy, 0, 0, 1])
  const B = m3.mul(Kinv, H)
  let b1 = m3.col(B, 0), b2 = m3.col(B, 1), b3 = m3.col(B, 2)
  let lam = 2 / (v3.norm(b1) + v3.norm(b2))
  if (b3[2] * lam < 0) lam = -lam
  b1 = v3.scale(b1, lam); b2 = v3.scale(b2, lam); b3 = v3.scale(b3, lam)
  const R = nearestRotation(m3.fromCols(b1, b2, v3.cross(b1, b2)))
  return { R, t: b3 }
}

/**
 * Planar pose from >= 4 coplanar correspondences, points given in the plane's own 2D coordinates.
 * The closed-form homography decomposition is algebraic, not least-squares in pixels: for a small
 * tag seen obliquely its depth came out 10-33 % off at 2.4-4.4 m. It is refined on the points'
 * reprojection error, which is what every caller actually wants.
 */
export function planarPose(model2D: Vec2[], pixels: Vec2[], K: Intrinsics): Pose {
  // Work in undistorted pixel coordinates.
  const und = pixels.map((u) => {
    const r = unproject(K, u)
    return [r[0] * K.fx + K.cx, r[1] * K.fy + K.cy] as Vec2
  })
  const closed = poseFromHomography(homographyDLT(model2D, und), K)
  if (!(closed.t[2] > 0.02)) return closed
  const obs: Observation[] = model2D.map((q, i) => ({ kind: 'point', X: [q[0], q[1], 0], u: pixels[i], sigma: 0.5 }))
  const refined = refinePose(obs, K, closed, { iterations: 10, nuisance: false })?.pose
  return refined && refined.t[2] > 0.02 ? refined : closed
}

/** Compose: pose of plane frame P (X_cam = Rp X_p + tp) with X_p = A X_key + b  ->  pose of key frame. */
export function composePose(posePlane: Pose, A: Mat3, b: Vec3): Pose {
  return { R: m3.mul(posePlane.R, A), t: v3.add(m3.mulVec(posePlane.R, b), posePlane.t) }
}

// ---------------------------------------------------------------------------
// Observations and robust Levenberg-Marquardt refinement
// ---------------------------------------------------------------------------

export type Observation =
  | { kind: 'point'; X: Vec3; u: Vec2; sigma: number; group?: string }
  | { kind: 'edge'; X: Vec3; u: Vec2; n: Vec2; sigma: number; group?: string }
  /**
   * Gravity: measured "down" in camera coordinates; world down is [0,-1,0] in key coordinates, or
   * `world` (unit) in another frame (the free camera's map). sigma in radians.
   */
  | { kind: 'gravity'; down: Vec3; sigma: number; group?: string; world?: Vec3 }
  /**
   * Rotation prior (free camera): the predicted camera rotation, e.g. the last pose turned by the
   * gyro. Residual log(R Rprior^T) / sigma, 3 rows; sigma in radians.
   */
  | { kind: 'rotation'; R: Mat3; sigma: number; group?: string }

export interface Solution {
  pose: Pose
  /** 6x6 covariance of the pose perturbation [omega, tau]; R' = exp(omega) R, t' = t + tau. */
  cov: number[][]
  /** d(pose)/d(focal) at the optimum; lets focal-length uncertainty propagate. */
  dPoseDf?: number[]
  /**
   * d(pose)/d(intrinsic) at the optimum for each intrinsic the solver takes as known: focal (px),
   * principal point cx, cy (px) and radial k1. A wrong intrinsic is partly absorbed by a wrong
   * pose that still fits the key; these let that propagate to points far from the key.
   */
  dPoseDk?: Record<IntrinsicKey, number[]>
  /**
   * What this view says about the intrinsics with its own pose profiled out: information S
   * (Schur complement) and gradient g of chi2/2, over [focal (relative), cx (px), cy (px), k1].
   * Summed over views, -(sum S)^-1 (sum g) is a Gauss-Newton step for shared intrinsics.
   */
  intrinsicInfo?: { S: number[][]; g: number[] }
  chi2: number
  dof: number
  /** a posteriori variance factor (>= 1 is applied to cov) */
  s0: number
  rmsPx: number
  inliers: boolean[]
  normalized: number[] // per-observation normalized residual magnitude
  iterations: number
}

export type IntrinsicKey = 'f' | 'cx' | 'cy' | 'k1'

/** Intrinsics nudged by e along one parameter, with the central-difference step for it. */
const INTRINSIC: Record<IntrinsicKey, { step: (K: Intrinsics) => number; nudge: (K: Intrinsics, e: number) => Intrinsics }> = {
  f: { step: (K) => K.fx * 1e-5, nudge: (K, e) => ({ ...K, fx: K.fx + e, fy: K.fy + e }) },
  cx: { step: () => 1e-3, nudge: (K, e) => ({ ...K, cx: K.cx + e }) },
  cy: { step: () => 1e-3, nudge: (K, e) => ({ ...K, cy: K.cy + e }) },
  k1: { step: () => 1e-5, nudge: (K, e) => ({ ...K, k1: K.k1 + e }) },
}

/** 1-sigma uncertainty of intrinsics the solver treats as known (beyond focal length). */
export interface IntrinsicSigmas {
  /** Principal point, px (each axis). */
  principalPx?: number
  /** Radial distortion k1 (normalized coordinates). */
  k1?: number
}

function perturb(pose: Pose, d: number[]): Pose {
  const dR = expSO3([d[0], d[1], d[2]])
  return { R: m3.mul(dR, pose.R), t: [pose.t[0] + d[3], pose.t[1] + d[4], pose.t[2] + d[5]] }
}

function residualsOf(o: Observation, K: Intrinsics, pose: Pose): number[] | null {
  if (o.kind === 'rotation') {
    const e = logSO3(m3.mul(pose.R, m3.transpose(o.R)))
    return [e[0] / o.sigma, e[1] / o.sigma, e[2] / o.sigma]
  }
  if (o.kind === 'gravity') {
    const downPred = m3.mulVec(pose.R, o.world ?? [0, -1, 0])
    const c = v3.cross(downPred, v3.normalize(o.down))
    // Only the components perpendicular to the measured down carry information; use all 3, small.
    return [c[0] / o.sigma, c[1] / o.sigma, c[2] / o.sigma]
  }
  const p = project(K, pose, o.X)
  if (!p) return null
  if (o.kind === 'point') return [(p[0] - o.u[0]) / o.sigma, (p[1] - o.u[1]) / o.sigma]
  return [((p[0] - o.u[0]) * o.n[0] + (p[1] - o.u[1]) * o.n[1]) / o.sigma]
}

function stack(obs: Observation[], K: Intrinsics, pose: Pose): { r: number[]; owner: number[] } | null {
  const r: number[] = [], owner: number[] = []
  for (let i = 0; i < obs.length; i++) {
    const ri = residualsOf(obs[i], K, pose)
    if (!ri) return null
    for (const x of ri) { r.push(x); owner.push(i) }
  }
  return { r, owner }
}

const HUBER = 1.345

function huberWeights(r: number[], owner: number[], nObs: number): number[] {
  // Weight per observation from its combined normalized residual, applied to all its rows.
  const mag = new Array(nObs).fill(0)
  for (let k = 0; k < r.length; k++) mag[owner[k]] += r[k] * r[k]
  const wObs = mag.map((m) => {
    const a = Math.sqrt(m)
    return a <= HUBER ? 1 : HUBER / a
  })
  return owner.map((o) => wObs[o])
}

function robustCost(r: number[], w: number[]) {
  let c = 0
  for (let k = 0; k < r.length; k++) c += w[k] * r[k] * r[k]
  return c
}

function jacobian(obs: Observation[], K: Intrinsics, pose: Pose, m: number): number[][] | null {
  const J = Array.from({ length: m }, () => new Array(6).fill(0))
  const steps = [1e-6, 1e-6, 1e-6, 1e-6, 1e-6, 1e-6]
  for (let j = 0; j < 6; j++) {
    const d = [0, 0, 0, 0, 0, 0]
    d[j] = steps[j]
    const a = stack(obs, K, perturb(pose, d))
    d[j] = -steps[j]
    const b = stack(obs, K, perturb(pose, d))
    if (!a || !b) return null
    for (let k = 0; k < m; k++) J[k][j] = (a.r[k] - b.r[k]) / (2 * steps[j])
  }
  return J
}

export interface RefineOptions {
  iterations?: number
  /**
   * Floor on the a posteriori noise factor s0. The covariance is scaled by max(s0, s0Min)^2, so the
   * measured residuals set the noise level, but never below s0Min times the modelled sigmas.
   */
  s0Min?: number
  /** Extra multiplier on the covariance (learned from shop checks; 1 = trust the model). */
  trust?: number
  /** Compute intrinsic sensitivities and information (default true). Off for quick sub-solves. */
  nuisance?: boolean
}

export function refinePose(obs: Observation[], K: Intrinsics, init: Pose, opts: RefineOptions = {}): Solution | null {
  const maxIt = opts.iterations ?? 30
  let pose = init
  let st = stack(obs, K, pose)
  if (!st) return null
  let w = huberWeights(st.r, st.owner, obs.length)
  let cost = robustCost(st.r, w)
  let lambda = 1e-3
  let it = 0
  for (; it < maxIt; it++) {
    const J = jacobian(obs, K, pose, st.r.length)
    if (!J) return null
    const H = Array.from({ length: 6 }, () => new Array(6).fill(0))
    const g = new Array(6).fill(0)
    for (let k = 0; k < st.r.length; k++) {
      const Jk = J[k], wk = w[k]
      for (let a = 0; a < 6; a++) {
        g[a] += wk * Jk[a] * st.r[k]
        for (let b = a; b < 6; b++) H[a][b] += wk * Jk[a] * Jk[b]
      }
    }
    for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a]
    let improved = false
    for (let tries = 0; tries < 10; tries++) {
      const A = H.map((row, a) => row.map((x, b) => (a === b ? x + lambda * Math.max(x, 1e-9) : x)))
      const d = solve(A, g.map((x) => -x))
      if (!d) { lambda *= 10; continue }
      const cand = perturb(pose, d)
      const s2 = stack(obs, K, cand)
      if (s2) {
        const c2 = robustCost(s2.r, w)
        if (c2 < cost) {
          const rel = (cost - c2) / Math.max(cost, 1e-12)
          pose = cand
          st = s2
          w = huberWeights(st.r, st.owner, obs.length)
          cost = robustCost(st.r, w)
          lambda = Math.max(lambda / 3, 1e-9)
          improved = true
          if (rel < 1e-7 || Math.hypot(...d) < 1e-9) it = maxIt
          break
        }
      }
      lambda *= 10
    }
    if (!improved) break
  }
  // Re-orthonormalize.
  pose = { R: nearestRotation(pose.R), t: pose.t }
  st = stack(obs, K, pose)!
  w = huberWeights(st.r, st.owner, obs.length)
  const J = jacobian(obs, K, pose, st.r.length)!
  const H = Array.from({ length: 6 }, () => new Array(6).fill(0))
  for (let k = 0; k < st.r.length; k++) for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) H[a][b] += w[k] * J[k][a] * J[k][b]
  const chi2 = robustCost(st.r, w)
  const dof = Math.max(1, st.r.length - 6)
  const s0 = chi2 / dof
  const s0Min = opts.s0Min ?? 0.35
  const scale = Math.max(s0, s0Min * s0Min) * (opts.trust ?? 1) ** 2
  const cov = invSym(H).map((row) => row.map((x) => x * scale))

  // Sensitivity to each intrinsic, from dr/dθ by central differences:
  //   dPose/dθ = -H^-1 J'W dr/dθ   (how the pose absorbs a wrong intrinsic), and
  //   S = C - B'H^-1 B, g = J_θ'W r - B'H^-1 J'W r   (this view's information about the
  //   intrinsics with the pose profiled out), for self-calibration across views.
  const keys: IntrinsicKey[] = ['f', 'cx', 'cy', 'k1']
  const nuis = opts.nuisance !== false
  const dr = keys.map((key) => {
    if (!nuis) return st.r.map(() => 0)
    const { step, nudge } = INTRINSIC[key]
    const e = step(K)
    const a = stack(obs, nudge(K, e), pose), b = stack(obs, nudge(K, -e), pose)
    // Focal in relative units for the information (px for dPose/df below).
    const unit = key === 'f' ? K.fx : 1
    return a && b ? st.r.map((_, k) => ((a.r[k] - b.r[k]) / (2 * e)) * unit) : st.r.map(() => 0)
  })
  const Bm = dr.map((d) => {
    const v = new Array(6).fill(0)
    for (let k = 0; k < st.r.length; k++) for (let j = 0; j < 6; j++) v[j] += w[k] * J[k][j] * d[k]
    return v
  })
  const dP = Bm.map((v) => solve(H, v.map((x) => -x)) ?? new Array(6).fill(0))
  const dPoseDk = {
    f: dP[0].map((x) => x / K.fx),
    cx: dP[1],
    cy: dP[2],
    k1: dP[3],
  }
  const dPoseDf = dPoseDk.f
  const gp = new Array(6).fill(0)
  for (let k = 0; k < st.r.length; k++) for (let j = 0; j < 6; j++) gp[j] += w[k] * J[k][j] * st.r[k]
  const Hgp = solve(H, gp) ?? new Array(6).fill(0)
  const infoS = keys.map((_, i) => keys.map((_, l) => {
    let c = 0
    for (let k = 0; k < st.r.length; k++) c += w[k] * dr[i][k] * dr[l][k]
    return c + Bm[i].reduce((s, x, j) => s + x * dP[l][j], 0)
  }))
  const infoG = keys.map((_, i) => {
    let c = 0
    for (let k = 0; k < st.r.length; k++) c += w[k] * dr[i][k] * st.r[k]
    return c - Bm[i].reduce((s, x, j) => s + x * Hgp[j], 0)
  })

  // Per-observation diagnostics.
  const mag = new Array(obs.length).fill(0)
  for (let k = 0; k < st.r.length; k++) mag[st.owner[k]] += st.r[k] * st.r[k]
  const normalized = mag.map(Math.sqrt)
  let pxSum = 0, pxN = 0
  obs.forEach((o, i) => {
    if (o.kind === 'gravity' || o.kind === 'rotation') return
    pxSum += (normalized[i] * o.sigma) ** 2
    pxN += o.kind === 'point' ? 2 : 1
  })
  return {
    pose,
    cov,
    dPoseDf: nuis ? dPoseDf : undefined,
    dPoseDk: nuis ? dPoseDk : undefined,
    intrinsicInfo: nuis ? { S: infoS, g: infoG } : undefined,
    chi2,
    dof,
    s0: Math.sqrt(s0),
    rmsPx: Math.sqrt(pxSum / Math.max(1, pxN)),
    inliers: normalized.map((x) => x < 3.5),
    normalized,
    iterations: it,
  }
}

/** The mirrored solution of a planar target about the line of sight (the classic planar flip ambiguity). */
export function flippedPose(pose: Pose, planeCenter: Vec3): Pose {
  const n = v3.normalize(m3.mulVec(pose.R, [0, 0, 1]))
  const pc = toCamera(pose, planeCenter)
  const v = v3.normalize(pc)
  const n2 = v3.sub(v3.scale(v, 2 * v3.dot(n, v)), n)
  const axis = v3.cross(n, n2)
  const s = v3.norm(axis)
  if (s < 1e-9) return pose
  const ang = Math.atan2(s, v3.dot(n, n2))
  const Q = expSO3(v3.scale(axis, ang / s))
  const R = m3.mul(Q, pose.R)
  return { R, t: v3.sub(pc, m3.mulVec(R, planeCenter)) }
}

// ---------------------------------------------------------------------------
// Uncertainty propagation to a point on a physical surface
// ---------------------------------------------------------------------------

export interface PointUncertainty {
  /** 95% error radius on the surface, metres (major axis, conservative). */
  r95: number
  /** 1-sigma along the major axis, metres. */
  sigmaMajor: number
  sigmaMinor: number
  /** Breakdown in metres (1 sigma, major axis): pose, focal length, other intrinsics. */
  parts: { pose: number; focal: number; intrinsics?: number }
  pixel: Vec2 | null
}

const CHI2_2D_95 = 2.4477

/**
 * Error, on the physical surface (plane through X with normal n), between where the overlay
 * draws X and where X really is, from pose covariance and focal-length uncertainty.
 */
export function surfaceUncertainty(
  K: Intrinsics,
  sol: Pick<Solution, 'pose' | 'cov' | 'dPoseDf' | 'dPoseDk'>,
  X: Vec3,
  n: Vec3,
  sigmaFocalRel = 0,
  more: IntrinsicSigmas = {},
): PointUncertainty {
  const u = project(K, sol.pose, X)
  if (!u) return { r95: Infinity, sigmaMajor: Infinity, sigmaMinor: Infinity, parts: { pose: Infinity, focal: Infinity }, pixel: null }
  // d u / d pose (2x6)
  const Ju: number[][] = [new Array(6).fill(0), new Array(6).fill(0)]
  for (let j = 0; j < 6; j++) {
    const d = [0, 0, 0, 0, 0, 0]
    d[j] = 1e-6
    const a = project(K, perturb(sol.pose, d), X)
    d[j] = -1e-6
    const b = project(K, perturb(sol.pose, d), X)
    if (!a || !b) continue
    Ju[0][j] = (a[0] - b[0]) / 2e-6
    Ju[1][j] = (a[1] - b[1]) / 2e-6
  }
  const Su = [[0, 0], [0, 0]]
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
    let s = 0
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) s += Ju[a][i] * sol.cov[i][j] * Ju[b][j]
    Su[a][b] = s
  }
  // Each intrinsic: direct effect on the projection plus the pose shift it induces. The sum is
  // how far the drawn pixel is from where the point really appears if that intrinsic is off.
  const Xc = toCamera(sol.pose, X)
  const nuisance = (key: IntrinsicKey, sigma: number) => {
    const S = [[0, 0], [0, 0]]
    if (!(sigma > 0)) return S
    const { step, nudge } = INTRINSIC[key]
    const e = step(K)
    const up = projectCam(nudge(K, e), Xc), um = projectCam(nudge(K, -e), Xc)
    if (!up || !um) return S
    const dP = sol.dPoseDk?.[key] ?? (key === 'f' ? sol.dPoseDf : null)
    const gx = (up[0] - um[0]) / (2 * e) + (dP ? Ju[0].reduce((s, v, j) => s + v * dP[j], 0) : 0)
    const gy = (up[1] - um[1]) / (2 * e) + (dP ? Ju[1].reduce((s, v, j) => s + v * dP[j], 0) : 0)
    const s2 = sigma * sigma
    S[0][0] = gx * gx * s2; S[0][1] = gx * gy * s2; S[1][0] = S[0][1]; S[1][1] = gy * gy * s2
    return S
  }
  const add2 = (A: number[][], B: number[][]) => A.map((row, i) => row.map((x, j) => x + B[i][j]))
  const Sf = nuisance('f', sigmaFocalRel * K.fx)
  const Si = add2(add2(nuisance('cx', more.principalPx ?? 0), nuisance('cy', more.principalPx ?? 0)), nuisance('k1', more.k1 ?? 0))
  // Pixel -> surface Jacobian (3x2) through the estimated pose.
  const d = v3.dot(n, X)
  const Js: number[][] = [[0, 0], [0, 0], [0, 0]]
  const h = 0.25
  for (let c = 0; c < 2; c++) {
    const up: Vec2 = [u[0] + (c === 0 ? h : 0), u[1] + (c === 1 ? h : 0)]
    const um: Vec2 = [u[0] - (c === 0 ? h : 0), u[1] - (c === 1 ? h : 0)]
    const a = pixelToPlane(K, sol.pose, up, n, d), b = pixelToPlane(K, sol.pose, um, n, d)
    if (!a || !b) return { r95: Infinity, sigmaMajor: Infinity, sigmaMinor: Infinity, parts: { pose: Infinity, focal: Infinity }, pixel: u }
    for (let r = 0; r < 3; r++) Js[r][c] = (a[r] - b[r]) / (2 * h)
  }
  const toSurface = (S: number[][]) => {
    const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      let s = 0
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) s += Js[a][i] * S[i][j] * Js[b][j]
      out[a][b] = s
    }
    return out
  }
  const major = (S: number[][]) => {
    const e = symEig(S).values
    return { major: Math.sqrt(Math.max(0, e[2])), minor: Math.sqrt(Math.max(0, e[1])) }
  }
  const Sp = toSurface(Su), Sff = toSurface(Sf), Sii = toSurface(Si)
  const total = Sp.map((row, a) => row.map((x, b) => x + Sff[a][b] + Sii[a][b]))
  const t = major(total)
  return {
    r95: CHI2_2D_95 * t.major,
    sigmaMajor: t.major,
    sigmaMinor: t.minor,
    parts: { pose: major(Sp).major, focal: major(Sff).major, intrinsics: major(Sii).major },
    pixel: u,
  }
}

/** Combine independent 1-sigma error sources (metres) with a propagated one into a 95% radius. */
export function combine95(sigmaMajor: number, ...others: number[]) {
  const s2 = sigmaMajor * sigmaMajor + others.reduce((s, x) => s + x * x, 0)
  return CHI2_2D_95 * Math.sqrt(s2)
}

export { CHI2_2D_95 }
