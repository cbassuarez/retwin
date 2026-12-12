// The keying engine: turns a camera frame into a registered pose with honest uncertainty.
//   tags (printed, auto-detected)  -> coarse lock, identity, clocking
//   tape edges (model-based)       -> long-baseline accuracy
//   gravity (phone IMU)            -> breaks planar flip and circle clocking
//   held-out recheck               -> catches bumped tags and bad locks
//   survey                         -> new tags join the marker map in key coordinates
import { fitFieldView } from './fieldFit'
import { cameraCenter, pixelToPlane, project, projectCam, toCamera, type Intrinsics, type Pose } from './camera'
import { expSO3, logSO3, m3, solve as solveLinear, v3, type Vec2, type Vec3 } from './linalg'
import { composePose, flippedPose, planarPose, refinePose, surfaceUncertainty, combine95, type Observation, type Solution } from './pose'
import { EDGE_KAPPA, edgeSamples, nominalPolygon, outlineSamples, tagCorners, tagRotation, type EdgeRef, type EdgeSample, type KeyScene, type TagPlacement, type TapeShape } from './scene'
import { blur, detectTags, searchEdge, toGray, type DetectedTag, type Gray } from './vision'
import { measure, type Units } from './units'

export interface KeyingConfig {
  /** Corner noise (px, 1 sigma) after sub-pixel refinement. */
  cornerSigma: number
  /** Edge sample noise (px, 1 sigma). Calibrated by the Monte Carlo test. */
  edgeSigma: number
  /** Edge sample spacing along shapes (m). */
  edgeSpacing: number
  /** Relative focal length uncertainty (1 sigma). */
  focalSigma: number
  /**
   * Principal-point uncertainty, as a fraction of the image's long side (1 sigma, each axis).
   * Phone cameras are not centred exactly, and optical stabilisation moves the centre. A pose
   * solved from the key absorbs the offset, so it shows up only away from the key.
   */
  principalSigma: number
  /** Residual radial distortion k1 after the phone's own correction (1 sigma). */
  k1Sigma: number
  /** Physical accuracy of the taped key shape itself (m, 1 sigma). */
  keySigma: number
  /** Gravity measurement noise (rad, 1 sigma). */
  gravitySigma: number
  /** Default hand-placement wobble of a taped reference edge (m, 1 sigma) when a shape does not say. */
  handSigma: number
  /** Correlation length (m) of that wobble along the edge. */
  handCorr: number
  /** Floor (m) on the accumulated tape-width estimate: edge-location biases that never average out. */
  widthFloor: number
  /** Frames of accumulated evidence before the engine says the taped edge is not the declared one. */
  edgeVerdictFrames: number
  /** Per-frame decay of the accumulated edge evidence, so it keeps rechecking. */
  edgeDecay: number
  /** Sample spacing (m) of the band analysis along the nominal outline. */
  bandSpacing: number
  /** Systematic floor (m, 1 sigma) on a frame's mean band-edge offsets. */
  bandFloor: number
  /** Relative scale error of printed tags (printer scaling; check the 100 mm bar). */
  tagPrintSigma: number
}

/** Principal-point (px) and k1 uncertainty for an image of this size. */
export function intrinsicSigmas(cfg: Pick<KeyingConfig, 'principalSigma' | 'k1Sigma'>, K: Pick<Intrinsics, 'width' | 'height'>) {
  return { principalPx: cfg.principalSigma * Math.max(K.width, K.height), k1: cfg.k1Sigma }
}

export const DEFAULT_CONFIG: KeyingConfig = {
  cornerSigma: 0.35,
  edgeSigma: 0.6,
  edgeSpacing: 0.012,
  focalSigma: 0.005,
  principalSigma: 0.004,
  k1Sigma: 0.005,
  keySigma: 0.0015,
  gravitySigma: 0.006,
  handSigma: 0,
  handCorr: 0.1,
  widthFloor: 0.00015,
  edgeVerdictFrames: 5,
  edgeDecay: 0.9,
  bandSpacing: 0.015,
  bandFloor: 0.00025,
  tagPrintSigma: 0.002,
}

export interface Frame {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface TagReport {
  id: number
  corners: Vec2[]
  known: boolean
  status: TagPlacement['status'] | 'new'
  /** Normalized residual (sigmas) of this tag in the final solve; > 4 means it disagrees. */
  residual: number
  rejected: boolean
}

export interface EdgeReport {
  shapeId: string
  sampled: number
  found: number
  rmsPx: number
  /** Measured edge points (for drawing). */
  hits: Vec2[]
}

/** What the band analysis saw for one key shape this frame. */
export interface BandReport {
  shapeId: string
  style: 'taped' | 'exact'
  /** Edge samples used (pairs for taped keys). */
  samples: number
  /** Mean normal offsets (m) of the tape's inner and outer edges from the nominal outline, this pose. */
  dInner: number
  dOuter: number
  sigmaD: number
  /** Printed-tag scale relative to this pose (1 = agrees) and its sigma; NaN without known tags. */
  tagScale: number
  tagScaleSigma: number
  /** Width measured this frame under the declared edge (m) and sigma; NaN when not measurable. */
  width: number
  widthSigma: number
  /** Accumulated width estimate the solver uses for the far edge (m), and its sigma. */
  widthEst: number
  widthEstSigma: number
  declared: EdgeRef
  /** Which edge is on the mark: this frame, and accumulated over recent frames. */
  posterior: Record<EdgeRef, number>
  accumulated: Record<EdgeRef, number>
  best: EdgeRef
  frames: number
  /** Accumulated evidence says the declared edge is wrong (`best` is the fix). */
  mismatch: boolean
  /** Tape darker or lighter than the surface, as seen. */
  contrastSeen: 'darker' | 'lighter' | 'unknown'
  /** Exact keys: measured size / nominal size (needs printed tags for scale), sigma, verdict. */
  scaleRatio?: number
  scaleRatioSigma?: number
  measuredSize?: number
  sizeCheck?: 'ok' | 'off-nominal' | 'off-twin' | 'no-scale'
}

// Dynamic warnings keep their display arguments separate from field notes and shape names.
// Worker messages remain serializable and retain the original English diagnostic in flags.
export interface KeyWarning {
  template: string
  values: Record<string, string | number>
  remeasure?: number
}

export interface KeyResult {
  ok: boolean
  sol: Solution | null
  view?: { K: Intrinsics; pose: Pose }
  tags: TagReport[]
  edges: EdgeReport[]
  /** Held-out residual / expected (~1 when the solution is honest). */
  consistency: number
  /** Cost ratio of the planar-flip alternative (high = unambiguous). */
  flipRatio: number
  usedGravity: boolean
  flags: string[]
  flagMessages?: Record<number, KeyWarning>
  /** Unrounded measurements in metres, keyed by the warning's position. */
  flagSizes?: Record<number, { measured: number; declared?: number }>
  /** Reason when not ok. */
  reason?: string
  /** Tape-band analysis per key shape (taped: width and which edge is on the mark; exact: size). */
  bands?: BandReport[]
}

/** Format at display time so changing units never restarts the camera or the solve. */
export function keyWarnings(result: Pick<KeyResult, 'flags' | 'flagSizes'>, units: Units) {
  const { flags, flagSizes } = result
  if (!flagSizes) return flags
  return flags.map((message, i) => {
    const size = flagSizes[i]
    if (!size) return message
    const expected = size.declared == null ? '' : `, expected ${measure(size.declared, units)}`
    return `${message} Measured ${measure(size.measured, units)}${expected}.`
  })
}

interface SurveyAccum {
  id: number
  /** Known printed size, or null for a new tag (measured from its corners). */
  size: number | null
  plane: 'wall' | 'floor'
  centers: Vec3[]
  angles: number[]
  sides: number[]
  views: Vec3[]
  /** Pose uncertainty (1 sigma, m) at the tag in each view: the key's own reach limits the survey. */
  poseSig: number[]
  /** Relative scale uncertainty of the key pose in each view (depth sigma / depth). */
  scaleSig: number[]
}

export class KeyTracker {
  K: Intrinsics
  scene: KeyScene
  cfg: KeyingConfig
  prev: Solution | null = null
  survey = new Map<number, SurveyAccum>()
  /** Size (m) assumed for newly seen tags. */
  newTagSize = 0.15
  private gravityClocked = false
  /** Recent solutions while the phone is still; fused into one settled pose. */
  private still: Solution[] = []
  /** Assumed frame-to-frame error correlation when settling (static tape raggedness, lighting). */
  settleRho = 0.6
  settleMax = 20
  private samples: EdgeSample[]
  /** Observations of the last good solve (for focal probing). */
  lastObs: Observation[] = []
  private shapeById = new Map<string, TapeShape>()
  private widths = new Map<string, { sum: number; info: number; frames: number; sig: string }>()
  private evidence = new Map<string, { acc: Record<EdgeRef, number>; frames: number; sig: string }>()
  private outlines = new Map<string, ReturnType<typeof outlineSamples>>()

  constructor(K: Intrinsics, scene: KeyScene, cfg: Partial<KeyingConfig> = {}) {
    this.K = K
    this.scene = scene
    this.cfg = { ...DEFAULT_CONFIG, ...cfg }
    this.samples = []
    this.setScene(scene)
  }

  setScene(scene: KeyScene) {
    this.still = []
    this.scene = scene
    this.samples = scene.shapes.filter((s) => s.key).flatMap((s) => edgeSamples(s, this.cfg.edgeSpacing))
    this.shapeById = new Map(scene.shapes.map((s) => [s.id, s]))
    this.outlines.clear()
    // Tape-model state survives tracking loss, but not a change of tape, edge or style.
    for (const sh of scene.shapes) {
      const sig = shapeSignature(sh)
      if (this.widths.get(sh.id)?.sig !== sig) this.widths.set(sh.id, { sum: 0, info: 0, frames: 0, sig })
      if (this.evidence.get(sh.id)?.sig !== sig) this.evidence.set(sh.id, { acc: { inner: 0, center: 0, outer: 0 }, frames: 0, sig })
    }
  }

  /** Forget the learned tape width and edge evidence (new roll, re-taped key). */
  resetTapeModel() {
    this.widths.clear()
    this.evidence.clear()
    this.setScene(this.scene)
  }

  /** Posterior real tape width for a taped shape: stock prior combined with what the frames measured. */
  widthEstimate(shape: TapeShape): { w: number; sigma: number } {
    const w0 = shape.tapeWidth
    const s0 = shape.tapeWidthSigma ?? 0.0006
    const st = this.widths.get(shape.id)
    if (!st || st.info <= 0) return { w: w0, sigma: s0 }
    const info = Math.min(st.info, 1 / this.cfg.widthFloor ** 2)
    const mean = st.sum / st.info
    const tot = 1 / (s0 * s0) + info
    return { w: (w0 / (s0 * s0) + mean * info) / tot, sigma: Math.sqrt(1 / tot) }
  }

  reset() {
    this.prev = null
    this.still = []
  }

  /**
   * Fuse consecutive solutions while the camera is still. Returns the settled solution and how many
   * frames went into it. Motion (pose jump or gyro) clears the buffer.
   */
  settle(sol: Solution, moving: boolean): { sol: Solution; frames: number } {
    const last = this.still[this.still.length - 1]
    if (moving || (last && poseDelta(last.pose, sol.pose) > 0.004)) this.still = []
    this.still.push(sol)
    if (this.still.length > this.settleMax) this.still.shift()
    const n = this.still.length
    if (n === 1) return { sol, frames: 1 }
    const R0 = this.still[n - 1].pose.R
    let w: Vec3 = [0, 0, 0], t: Vec3 = [0, 0, 0]
    for (const s of this.still) {
      w = v3.add(w, logSO3(m3.mul(s.pose.R, m3.transpose(R0))))
      t = v3.add(t, s.pose.t)
    }
    const R = m3.mul(expSO3(v3.scale(w, 1 / n)), R0)
    // Multiple still images of one plane cannot resolve a shared depth
    // or gravity error. Keep the single-frame budget until we see a tag
    // on the floor as well as the wall.
    const hasDepth = this.lastObs.some(o => o.kind === 'point' && Math.abs(o.X[2]) > 1e-6)
    const f = hasDepth && !this.scene.floorOnly ? 1 / n + this.settleRho * (1 - 1 / n) : 1
    const cov = sol.cov.map((row) => row.map((x) => x * f))
    const fused: Solution = { ...sol, pose: { R, t: v3.scale(t, 1 / n) }, cov }
    this.prev = fused
    return { sol: fused, frames: n }
  }

  /** Finalize a frame for the worker and the reference-room runner. Invalid
   * frames cannot bridge a gap in the still-camera observations. Free tracking
   * uses its own map and must keep its original projection. */
  settleField(result: KeyResult, moving: boolean, free = false) {
    result.view = undefined
    if (!result.ok || !result.sol || result.flags.length || !(result.consistency < 2)) {
      this.still = []
      return 0
    }
    const { sol, frames } = this.settle(result.sol, moving)
    result.sol = sol
    if (!free && !moving) result.view = fitFieldView(this.K, sol, this.still, this.cfg, result.tags, this.scene.tags)
    return frames
  }

  /** The last frame, lightly smoothed (free-camera tracking reuses it). */
  lastFine: Gray | null = null

  process(frame: Frame, gravityDown?: Vec3): KeyResult {
    const gray = toGray(frame.data, frame.width, frame.height)
    const fine = blur(gray, 0.8)
    this.lastFine = fine
    const smooth = blur(gray, 1.2)
    const detected = detectTags(frame.data, frame.width, frame.height, fine, gray)
    return this.solve(detected, smooth, gravityDown)
  }

  /** Separate from process() so a worker or a test can feed detections directly. */
  solve(detected: DetectedTag[], smooth: Gray, gravityDown?: Vec3): KeyResult {
    const K = this.K
    const flags: string[] = []
    let flagSizes: KeyResult['flagSizes']
    let flagMessages: KeyResult['flagMessages']
    function warn(template: string, values: KeyWarning['values'], remeasure?: number) {
      flagMessages ??= {}
      flagMessages[flags.length] = { template, values, remeasure }
      flags.push(template.replace(/\{(\w+)\}/g, (_, key) => String(values[key])))
    }
    const known = new Map(this.scene.tags.map((t) => [t.id, t]))
    // A round key has no clocking edge. With gravity available, approximate wall
    // tags provide a starting pose only. Fitting their guessed centres as four
    // independent corners rotates the wall frame, then bakes that rotation into
    // every subsequently surveyed floor tag.
    const keys = this.keyShapes()
    const clockFromGravity = !!gravityDown && keys.length === 1 && keys[0].kind === 'circle'
    // FieldStage first checks the sensor sign without gravity. Keep those
    // provisional coordinates out of the map measured with gravity, and vice versa.
    if (this.gravityClocked !== clockFromGravity) {
      this.survey.clear()
      this.still = []
      this.gravityClocked = clockFromGravity
    }
    // Preserve the calibrated per-corner weighting for the wall-only
    // focal sweep. When tying floor controls to the wall, four corners
    // share a centre error. Inflate its contribution by sqrt(4) so that
    // averaging the corners does not divide the map variance by four.
    const mapFactor = this.scene.tags.some(t => t.plane === 'floor' && t.status === 'surveyed') ? 2 : 1
    const tagObs: { id: number; obs: Observation[] }[] = []
    for (const d of detected) {
      const t = known.get(d.id)
      if (!t || (clockFromGravity && t.status === 'approx' && t.plane === 'wall')) continue
      const X = tagCorners(t)
      const placeSigma = t.status === 'surveyed' ? mapFactor * t.sigma : 0.02
      const obs: Observation[] = X.map((Xi, i) => {
        const Xc = this.prev ? toCamera(this.prev.pose, Xi) : null
        const placePx = Xc ? (K.fx * placeSigma) / Math.max(0.2, Xc[2]) : (K.fx * placeSigma) / 1.5
        return { kind: 'point', X: Xi, u: d.corners[i], sigma: Math.hypot(this.cfg.cornerSigma, placePx), group: `tag:${d.id}` }
      })
      tagObs.push({ id: d.id, obs })
    }

    if (this.scene.floorOnly) {
      if (tagObs.length<4 || new Set(tagObs.map(t=>t.id)).size!==tagObs.length)
        return this.fail('Keep four different measured floor tags in view',detected)
    }
    // ---- initial pose -------------------------------------------------------------
    let init: Pose | null = this.prev?.pose ?? null
    let searchRange = 6
    if (!init) {
      if(this.scene.floorOnly) {
        // Initialize across the entire floor span, not one small oblique square.
        const corners=detected.filter(d=>known.has(d.id))
        const src=corners.flatMap(d=>tagCorners(known.get(d.id)!).map(([x,,z]):Vec2=>[x,-z]))
        const plane=planarPose(src,corners.flatMap(d=>d.corners),K)
        init=composePose(plane,[1,0,0,0,0,-1,0,1,0],[0,0,this.scene.floorToCenter])
      } else {
        const seeds = detected
          .filter((d) => known.has(d.id))
          .map((d) => ({ d, t: known.get(d.id)!, area: quadArea(d.corners) }))
          .sort((a, b) => (b.t.status === 'surveyed' ? 1 : 0) - (a.t.status === 'surveyed' ? 1 : 0) || b.area - a.area)
        const seed = seeds[0]
        if (!seed) return this.fail('No tag with a known position is in view', detected)
        const h = seed.t.size / 2
        const tagPose = planarPose([[-h, h], [h, h], [h, -h], [-h, -h]], seed.d.corners, K)
        // X_tag = Rt^T (X_key - c)  ->  key pose = tagPose composed with that map
        const RtT = m3.transpose(tagRotation(seed.t))
        init = composePose(tagPose, RtT, v3.scale(m3.mulVec(RtT, seed.t.center), -1))
        searchRange = 10
        // A hand-placed seed tag can be several cm off: find the shape by a coarse in-plane search.
        if (seed.t.status !== 'surveyed' && this.samples.length) init = this.coarseAlign(smooth, init)
      }
    }

    const gravityObs: Observation[] = gravityDown ? [{ kind: 'gravity', down: gravityDown, sigma: this.cfg.gravitySigma, group: 'gravity' }] : []
    let pointObs = tagObs.flatMap((t) => t.obs)

    // Start the edge search from the tracked (or coarse-aligned) pose. A tags-only refine first would
    // drag it toward a hand-placed tag, a few cm off, and out of the edge search range.
    const tagsExact = tagObs.every((t) => known.get(t.id)?.status === 'surveyed')
    let sol = pointObs.length >= 4 && (tagsExact || !this.samples.length) ? refinePose([...pointObs, ...gravityObs], K, init) : null
    // Surveyed tags alone: the reference the edge lock must agree with.
    const tagsOnly = tagsExact && sol ? sol : null
    let pose = sol?.pose ?? init
    let edgeObs: Observation[] = []
    let edgeReports: EdgeReport[] = []
    for (let pass = 0; pass < 3; pass++) {
      const e = this.measureEdges(smooth, pose, pass === 0 ? searchRange : pass === 1 ? 4 : 2.5)
      edgeObs = e.obs
      edgeReports = e.reports
      const all = [...pointObs, ...edgeObs, ...gravityObs]
      if (all.length < 6) break
      const s = refinePose(all, K, pose)
      if (!s) break
      sol = s
      pose = s.pose
    }
    if (!sol) return this.fail('Too few measurements for alignment', detected)

    // ---- tape bands: real width (far edge) and which edge is on the mark -----------------------
    // A wrong declared edge drags the edge lock toward the real edges (iterative closest point), so
    // it ends up scaled or shifted away from the surveyed tags and finds few edges. Then read the
    // bands from the tags' pose instead, and if they say the declared edge is wrong, hold the lock
    // on the tags until the user fixes it.
    let bandPose = sol.pose
    let edgesSuspect = false
    if (tagsOnly && edgeObs.length && sol !== tagsOnly) {
      const found = edgeReports.reduce((a, r) => a + r.found, 0), sampled = edgeReports.reduce((a, r) => a + r.sampled, 0)
      const d2 = poseDistance2(sol, tagsOnly)
      if (d2 > 16.8 || found < 0.3 * sampled) { edgesSuspect = true; bandPose = tagsOnly.pose }
    }
    const widthsBefore = this.keyShapes().map((sh) => this.widthEstimate(sh).w)
    const bands = this.analyzeBands(smooth, bandPose, detected, known)
    let heldOnTags = false
    // Hold only on the accumulated verdict: one frame's band posterior is not enough to overrule the
    // edges (a large key's band reads wrong from a single frame now and then).
    if (edgesSuspect && bands.some((b) => b.style === 'taped' && b.mismatch)) {
      sol = tagsOnly!
      edgeObs = []
      heldOnTags = true
      flags.push('The tape edges do not agree with the key edge setting, so the app aligns on the tags only. Check which tape edge is on the mark.')
    }
    const moved = this.keyShapes().some((sh, i) => Math.abs(this.widthEstimate(sh).w - widthsBefore[i]) > 0.0001)
    if (moved && edgeObs.length && !heldOnTags) {
      const e = this.measureEdges(smooth, sol.pose, 2.5)
      const s = refinePose([...pointObs, ...e.obs, ...gravityObs], K, sol.pose)
      if (s) { sol = s; edgeObs = e.obs; edgeReports = e.reports }
    }
    for (const b of bands) {
      const sh = this.shapeById.get(b.shapeId)
      const name = sh?.label ?? b.shapeId
      if (b.mismatch) {
        warn('{name}: the setting is {declared}, but the camera sees {seen} ({pct}%). Change the key edge setting, or tape the key again.',
          { name, declared: edgeWords(b.declared), seen: edgeWords(b.best), pct: (b.accumulated[b.best] * 100).toFixed(0) })
      }
      const declaredContrast = sh?.contrast ?? 'darker'
      if (b.style === 'taped' && b.contrastSeen !== 'unknown' && b.contrastSeen !== declaredContrast) {
        warn('{name}: the tape is {seen} than the surface, not {declared}. Change the contrast setting.',
          { name, seen: b.contrastSeen, declared: declaredContrast })
      }
      if (b.sizeCheck === 'off-nominal' || b.sizeCheck === 'off-twin') {
        if (b.measuredSize != null) {
          flagSizes ??= {}
          flagSizes[flags.length] = { measured: b.measuredSize, declared: b.sizeCheck === 'off-twin' ? sh?.twinSize : sh?.size }
        }
        warn(b.sizeCheck === 'off-twin'
          ? '{name} differs from the twin. Check the key size and the print scale of the tags.'
          : '{name} differs from the design size. Check the key size and the print scale of the tags.', { name })
      }
    }

    // ---- recheck: reject tags that disagree with everything else (bumped / moved) ------------
    const all0 = [...pointObs, ...edgeObs, ...gravityObs]
    const tagResid = new Map<number, number>()
    for (const t of tagObs) {
      const idx = t.obs.map((o) => all0.indexOf(o))
      const r = Math.sqrt(idx.reduce((s, i) => s + (sol!.normalized[i] ?? 0) ** 2, 0) / idx.length)
      tagResid.set(t.id, r)
    }
    const rejected = new Set<number>()
    const hasOtherEvidence = edgeObs.length > 20 || tagObs.length > 2
    if (hasOtherEvidence) {
      for (const [id, r] of tagResid) if (r > 4) rejected.add(id)
      if (rejected.size) {
        pointObs = tagObs.filter((t) => !rejected.has(t.id)).flatMap((t) => t.obs)
        const s = refinePose([...pointObs, ...edgeObs, ...gravityObs], K, sol.pose)
        if (s) sol = s
        for (const id of rejected) warn('Tag {id} does not agree with the key (more than 4σ). The app does not use this tag. If the tag moved, measure it again.', { id }, id)
      }
    }

    if (this.scene.floorOnly && rejected.size)
      return this.fail('The floor map has changed. Check the prints and measure the span again',detected)
    // ---- planar flip ambiguity --------------------------------------------------------------
    let flipRatio = Infinity
    // Gravity settles a flip about a horizontal axis but not one about the vertical: an oblique,
    // distant view of a wall-only key can still lock mirrored. Test the flip with gravity included.
    const allPlanar = this.allOnWall(pointObs, edgeObs)
    if (allPlanar) {
      const alt0 = refinePose([...pointObs, ...edgeObs, ...gravityObs], K, flippedPose(sol.pose, [0, 0, 0]))
      // An alternative that relaxed back onto this pose is no alternative.
      const alt = alt0 && v3.norm(logSO3(m3.mul(alt0.pose.R, m3.transpose(sol.pose.R)))) > 0.01 ? alt0 : null
      if (alt) {
        flipRatio = alt.chi2 / Math.max(sol.chi2, 1e-9)
        if (flipRatio < 1) { sol = alt; flipRatio = 1 / flipRatio }
        if (flipRatio < 1.5) flags.push(gravityDown ? 'Two alignments fit almost equally (planar flip). Move to one side.' : 'Two alignments fit almost equally (planar flip). Move to one side, or use the motion sensors.')
      }
    }

    // ---- held-out consistency -----------------------------------------------------------------
    const consistency = this.holdout([...pointObs, ...edgeObs], gravityObs, sol.pose)
    if (consistency > 2) flags.push('The measurements that the app did not use do not agree with the alignment. Check the tape and the tag sizes.')

    // ---- sanity: the key must be in front of the camera and the wall facing it ---------------
    const C = cameraCenter(sol.pose)
    if (this.scene.floorOnly) {
      if (!(C[1]+this.scene.floorToCenter>.08) || !Number.isFinite(consistency) ||
          pointObs.some(o=>o.kind==='point' && !(toCamera(sol!.pose,o.X)[2]>.05)))
        return this.fail('Look down at the measured floor tags from another position',detected)
    } else if (C[2] <= 0.05) return this.fail('The calculated camera position is behind the wall', detected)

    const edgeFound = edgeReports.reduce((s, r) => s + r.found, 0)
    const edgeSampled = edgeReports.reduce((s, r) => s + r.sampled, 0)
    if (this.samples.length && edgeFound < 0.25 * edgeSampled) flags.push('The app found less than 25% of the key edge. Put all of the key in the camera view.')

    // The far tape edge is only as good as the width estimate: fold that into the pose covariance.
    // Hand first: it reads the solver's own covariance (its a posteriori factor undone).
    sol = this.marginalizeHand(sol, edgeObs)
    sol = this.marginalizeWidth(sol, pointObs, edgeObs, gravityObs)
    if (clockFromGravity && !pointObs.length) {
      // A good circle fit says nothing about rotation around its normal.
      // Many precise edge samples must not shrink the IMU's uncertainty.
      const n = m3.col(sol.pose.R, 2)
      let variance = 0
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) variance += n[i] * sol.cov[i][j] * n[j]
      const missing = Math.max(0, this.cfg.gravitySigma ** 2 - variance)
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) sol.cov[i][j] += missing * n[i] * n[j]
    }
    this.prev = sol
    const tagsOut: TagReport[] = detected.map((d) => {
      const t = known.get(d.id)
      return {
        id: d.id,
        corners: d.corners,
        known: !!t,
        status: t ? t.status : 'new',
        residual: tagResid.get(d.id) ?? 0,
        rejected: rejected.has(d.id),
      }
    })
    const good = consistency < 2 && flipRatio >= 1.5 && (edgeFound >= 0.25 * edgeSampled || !this.samples.length)
    if (good) {
      if (!this.scene.floorOnly) this.accumulateSurvey(detected, sol, known)
      for (const d of detected) {
        const acc = this.survey.get(d.id)
        const chk = acc && acc.centers.length >= 10 ? this.sizeCheck(acc) : null
        if (chk?.off) {
          flagSizes ??= {}
          flagSizes[flags.length] = { measured: chk.measured, declared: chk.declared }
          warn('Tag {id} is the wrong size. Check the print scale.', { id: d.id })
        }
      }
      this.lastObs = [...pointObs, ...edgeObs, ...gravityObs]
    } else this.lastObs = []
    return { ok: true, sol, tags: tagsOut, edges: edgeReports, consistency, flipRatio, usedGravity: !!gravityDown, flags, flagSizes, flagMessages, bands }
  }

  private keyShapes() {
    return this.scene.shapes.filter((s) => s.key)
  }

  private fail(reason: string, detected: DetectedTag[]): KeyResult {
    this.prev = null
    const known = new Map(this.scene.tags.map((t) => [t.id, t]))
    return {
      ok: false,
      sol: null,
      tags: detected.map((d) => ({ id: d.id, corners: d.corners, known: known.has(d.id), status: known.get(d.id)?.status ?? 'new', residual: 0, rejected: false })),
      edges: [],
      consistency: NaN,
      flipRatio: NaN,
      usedGravity: false,
      flags: [],
      reason,
    }
  }

  private allOnWall(points: Observation[], edges: Observation[]) {
    for (const o of [...points, ...edges]) if ((o.kind === 'point' || o.kind === 'edge') && Math.abs(o.X[2]) > 1e-6) return false
    return true
  }

  measureEdges(smooth: Gray, pose: Pose, range: number): { obs: Observation[]; reports: EdgeReport[]; used: EdgeSample[] } {
    const K = this.K
    const obs: Observation[] = []
    const used: EdgeSample[] = []
    const reports = new Map<string, EdgeReport>()
    const C = cameraCenter(pose)
    // Far edges sit at the estimated real width, not the label width.
    const shift = new Map<string, number>()
    for (const sh of this.keyShapes()) shift.set(sh.id, sh.style === 'exact' ? 0 : this.widthEstimate(sh).w - sh.tapeWidth)
    for (const s0 of this.samples) {
      const dShift = s0.dw * (shift.get(s0.shapeId) ?? 0)
      const s = dShift ? { ...s0, X: v3.add(s0.X, v3.scale(s0.N, dShift)) } : s0
      let rep = reports.get(s.shapeId)
      if (!rep) { rep = { shapeId: s.shapeId, sampled: 0, found: 0, rmsPx: 0, hits: [] }; reports.set(s.shapeId, rep) }
      // Tag paper is a strong edge of either polarity: never search where it can be reached.
      const sh0 = this.shapeById.get(s.shapeId)
      const reach = 0.45 * (sh0?.style === 'exact' ? 0.025 : sh0?.tapeWidth ?? 0.05) + 0.004
      if (this.nearWallTag(s.X, 0.004) || this.nearWallTag(v3.add(s.X, v3.scale(s.N, reach)), 0.004) || this.nearWallTag(v3.add(s.X, v3.scale(s.N, -reach)), 0.004)) continue
      rep.sampled++
      // Skip grazing views of the wall.
      const view = v3.normalize(v3.sub(C, s.X))
      if (view[2] < 0.25) continue
      const u = project(K, pose, s.X)
      const u2 = project(K, pose, v3.add(s.X, v3.scale(s.N, 0.004)))
      if (!u || !u2) continue
      if (u[0] < 8 || u[1] < 8 || u[0] > K.width - 9 || u[1] > K.height - 9) continue
      let n: Vec2 = [u2[0] - u[0], u2[1] - u[1]]
      const L = Math.hypot(n[0], n[1])
      if (L < 1e-6) continue
      n = [n[0] / L, n[1] / L]
      // Do not let the search reach across the tape to the other edge.
      const shape = this.shapeById.get(s.shapeId)!
      const tapePx = L * ((shape.style === 'exact' ? 0.025 : shape.tapeWidth) / 0.004)
      const r = Math.min(range, Math.max(1.5, tapePx * 0.45))
      let hit = searchEdge(smooth, u, n, r, s.polarity, 5)
      if (s.anyPolarity) {
        const other = searchEdge(smooth, u, n, r, (-s.polarity) as 1 | -1, 5)
        if (other && (!hit || other.strength > hit.strength)) hit = other
      }
      if (!hit) continue
      rep.found++
      rep.rmsPx += hit.offset * hit.offset
      const um: Vec2 = [u[0] + n[0] * hit.offset, u[1] + n[1] * hit.offset]
      rep.hits.push(um)
      // Independent noise only: localisation and edge rag. Hand wobble is correlated along the edge
      // and is added to the pose covariance in marginalizeHand().
      const ragPx = ((shape.edgeRag ?? 0) * L) / 0.004
      const o: Observation = { kind: 'edge', X: s.X, u: um, n, sigma: Math.hypot(this.cfg.edgeSigma, ragPx), group: `edge:${s.shapeId}` }
      obs.push(o)
      used.push(s)
      this.obsSample.set(o, s)
    }
    for (const rep of reports.values()) rep.rmsPx = rep.found ? Math.sqrt(rep.rmsPx / rep.found) : 0
    return { obs, reports: [...reports.values()], used }
  }

  /**
   * Is P on (or within `margin` of) a wall tag's paper? Hand-placed tags get 3 cm more, as they
   * may be that far off their map position.
   */
  private nearWallTag(P: Vec3, margin: number) {
    for (const t of this.scene.tags) {
      if (t.plane !== 'wall') continue
      const l = m3.mulVec(m3.transpose(tagRotation(t)), v3.sub(P, t.center))
      const half = (t.size * 1.45) / 2 + margin + (t.status === 'surveyed' ? 0 : 0.03)
      if (Math.abs(l[0]) <= half && Math.abs(l[1]) <= half) return true
    }
    return false
  }

  /** Which model sample each edge observation came from (for the width marginalisation). */
  private obsSample = new WeakMap<object, EdgeSample>()

  /**
   * Hand wobble of the taped reference edge, folded into the pose covariance as a correlated error.
   * Each edge sample moves along its normal by delta(s) ~ N(0, handSigma^2), where s is arc length
   * along the outline. Both tape edges at one s ride the same wobble. The correlation between two
   * samples is exp(-d^2 / 2l^2), d their arc distance, with l = handCorr / sqrt(2 pi) so that
   * handCorr is the integrated correlation length. With v_i the sample's pull on the normal
   * equations per unit delta:
   *   cov += handSigma^2 H^-1 (sum_ij r_ij v_i v_j^T) H^-1.
   * This cannot go into the edge observations' sigmas: the solver rescales its covariance by the
   * residual scatter (a posteriori factor), and a correlated error never shows in that scatter.
   */
  private marginalizeHand(sol: Solution, edgeObs: Observation[]): Solution {
    if (!edgeObs.length) return sol
    // Undo the solver's a posteriori factor to get H^-1 in the units of the modelled sigmas.
    const s0 = Math.max(sol.chi2 / Math.max(1, sol.dof), 0.35 * 0.35)
    const Hinv = sol.cov.map((row) => row.map((x) => x / s0))
    const K = this.K
    const pose = sol.pose
    const h = 1e-6
    const poses: [Pose, Pose][] = []
    for (let k = 0; k < 6; k++) {
      const d = [0, 0, 0, 0, 0, 0]
      d[k] = h
      const pert = (v: number[]): Pose => ({ R: m3.mul(expSO3([v[0], v[1], v[2]]), pose.R), t: v3.add(pose.t, [v[3], v[4], v[5]]) })
      poses.push([pert(d), pert(d.map((x) => -x))])
    }
    const ell = Math.max(0.005, this.cfg.handCorr) / Math.sqrt(2 * Math.PI)
    const byShape = new Map<string, { s2: number; perim: number; arc: number[]; v: number[][] }>()
    for (const o of edgeObs) {
      if (o.kind !== 'edge') continue
      const smp = this.obsSample.get(o)
      const sh = smp && this.shapeById.get(smp.shapeId)
      if (!smp || !sh) continue
      const hand = sh.handSigma ?? this.cfg.handSigma
      if (!(hand > 0)) continue
      const r = (P: Pose, X: Vec3) => {
        const u = project(K, P, X)
        return u ? (u[0] - o.u[0]) * o.n[0] + (u[1] - o.u[1]) * o.n[1] : NaN
      }
      const eps = 0.0005
      const a = (r(pose, v3.add(o.X, v3.scale(smp.N, eps))) - r(pose, o.X)) / eps
      const J = poses.map(([p, m]) => (r(p, o.X) - r(m, o.X)) / (2 * h))
      if (!Number.isFinite(a) || J.some((x) => !Number.isFinite(x))) continue
      let acc = byShape.get(sh.id)
      if (!acc) byShape.set(sh.id, (acc = { s2: hand * hand, perim: 0, arc: [], v: [] }))
      const { s, perim } = outlineArc(sh, smp.X)
      acc.perim = perim
      acc.arc.push(s)
      const w = a / (o.sigma * o.sigma)
      acc.v.push(J.map((x) => x * w))
    }
    if (!byShape.size) return sol
    const G = Array.from({ length: 6 }, () => new Array(6).fill(0))
    for (const { s2, perim, arc, v } of byShape.values()) {
      for (let i = 0; i < v.length; i++) {
        const u = [0, 0, 0, 0, 0, 0]
        for (let j = 0; j < v.length; j++) {
          let d = Math.abs(arc[i] - arc[j])
          d = Math.min(d, perim - d)
          if (d > 5 * ell) continue
          const c = Math.exp(-(d * d) / (2 * ell * ell))
          for (let k = 0; k < 6; k++) u[k] += c * v[j][k]
        }
        for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) G[a][b] += s2 * v[i][a] * u[b]
      }
    }
    const HG = Hinv.map((row) => G[0].map((_, b) => row.reduce((q, x, k) => q + x * G[k][b], 0)))
    const add = HG.map((row) => Hinv[0].map((_, b) => row.reduce((q, x, k) => q + x * Hinv[k][b], 0)))
    const cov = sol.cov.map((row, i) => row.map((x, j) => x + 0.5 * (add[i][j] + add[j][i])))
    return { ...sol, cov }
  }

  /**
   * Fold the tape-width uncertainty into the pose covariance: cov += B sigma_w^2 B^T, where B is how
   * the best pose moves per metre of real-width error (marginalising the width nuisance parameter).
   */
  private marginalizeWidth(sol: Solution, pointObs: Observation[], edgeObs: Observation[], gravityObs: Observation[]): Solution {
    if (!edgeObs.length) return sol
    const eps = 0.0005
    let cov = sol.cov
    for (const sh of this.keyShapes()) {
      if (sh.style === 'exact') continue
      const { sigma } = this.widthEstimate(sh)
      let any = false
      const shifted = edgeObs.map((o) => {
        const smp = this.obsSample.get(o)
        if (o.kind !== 'edge' || !smp || smp.shapeId !== sh.id || !smp.dw) return o
        any = true
        return { ...o, X: v3.add(o.X, v3.scale(smp.N, smp.dw * eps)) }
      })
      if (!any) continue
      const moved = refinePose([...pointObs, ...shifted, ...gravityObs], this.K, sol.pose, { iterations: 8 })
      if (!moved) continue
      const w = logSO3(m3.mul(moved.pose.R, m3.transpose(sol.pose.R)))
      const B = [w[0], w[1], w[2], moved.pose.t[0] - sol.pose.t[0], moved.pose.t[1] - sol.pose.t[1], moved.pose.t[2] - sol.pose.t[2]].map((x) => x / eps)
      const s2 = sigma * sigma
      cov = cov.map((row, i) => row.map((x, j) => x + B[i] * B[j] * s2))
    }
    return cov === sol.cov ? sol : { ...sol, cov }
  }

  private outline(sh: TapeShape) {
    let o = this.outlines.get(sh.id)
    if (!o) {
      o = outlineSamples(sh, this.cfg.bandSpacing, sh.style === 'exact' ? 0.01 : sh.tapeWidth * 1.5)
      this.outlines.set(sh.id, o)
    }
    return o
  }

  /** Scale of the world under `pose` relative to the printed tags (1 = agrees), from tag size alone. */
  private tagScale(pose: Pose, detected: DetectedTag[], known: Map<number, TagPlacement>): { scale: number; sigma: number } {
    let sw = 0, swx = 0
    for (const d of detected) {
      const t = known.get(d.id)
      if (!t) continue
      const h = t.size / 2
      const local: Vec2[] = [[-h, h], [h, h], [h, -h], [-h, -h]]
      const tp0 = planarPose(local, d.corners, this.K)
      // The closed-form planar pose is biased for a small tag seen obliquely (its depth came out
      // 10-30 % off at 3-4 m): refine it on the corners before trusting its depth.
      const cornerObs: Observation[] = local.map((q, i) => ({ kind: 'point', X: [q[0], q[1], 0], u: d.corners[i], sigma: this.cfg.cornerSigma }))
      const tp = (tp0.t[2] > 0.05 ? refinePose(cornerObs, this.K, tp0, { iterations: 10 })?.pose : null) ?? tp0
      if (!(tp.t[2] > 0.05)) continue
      const uc = projectCam(this.K, tp.t)
      if (!uc) continue
      const plane = t.plane === 'wall' ? { n: [0, 0, 1] as Vec3, d: 0 } : { n: [0, 1, 0] as Vec3, d: -this.scene.floorToCenter }
      const Xp = pixelToPlane(this.K, pose, uc, plane.n, plane.d)
      if (!Xp) continue
      const zP = toCamera(pose, Xp)[2]
      const side = d.corners.reduce((s, c, i) => s + Math.hypot(c[0] - d.corners[(i + 1) % 4][0], c[1] - d.corners[(i + 1) % 4][1]), 0) / 4
      const sr = (1.5 * this.cfg.cornerSigma) / Math.max(4, side)
      const wgt = 1 / (sr * sr)
      sw += wgt
      swx += wgt * (zP / tp.t[2])
    }
    if (!sw) return { scale: NaN, sigma: NaN }
    return { scale: swx / sw, sigma: Math.hypot(1 / Math.sqrt(sw), this.cfg.tagPrintSigma) }
  }

  /**
   * Measure both tape edges across the band (wide search either side of the nominal outline), then
   * ask which edge sits on the mark and how wide the tape really is. Exact keys get a size check.
   */
  analyzeBands(smooth: Gray, pose: Pose, detected: DetectedTag[], known: Map<number, TagPlacement>): BandReport[] {
    const K = this.K
    const C = cameraCenter(pose)
    const tags = this.tagScale(pose, detected, known)
    const nearTag = (P: Vec3) => this.nearWallTag(P, 0.006)
    const out: BandReport[] = []
    for (const sh of this.keyShapes()) {
      const exact = sh.style === 'exact'
      const est = exact ? { w: 0, sigma: 0 } : this.widthEstimate(sh)
      const wWin = exact ? 0.012 : 1.3 * Math.max(est.w, sh.tapeWidth) + 0.003
      const rows: { darker: BandRow[]; lighter: BandRow[] } = { darker: [], lighter: [] }
      for (const o of this.outline(sh)) {
        const view = v3.normalize(v3.sub(C, o.X))
        if (view[2] < 0.25) continue
        if (nearTag(v3.add(o.X, v3.scale(o.N, -wWin))) || nearTag(o.X) || nearTag(v3.add(o.X, v3.scale(o.N, wWin)))) continue
        const u = project(K, pose, o.X)
        const u2 = project(K, pose, v3.add(o.X, v3.scale(o.N, 0.004)))
        if (!u || !u2) continue
        let n: Vec2 = [u2[0] - u[0], u2[1] - u[1]]
        const L = Math.hypot(n[0], n[1])
        if (L < 1e-6) continue
        n = [n[0] / L, n[1] / L]
        const pxPerM = L / 0.004
        const range = Math.min(90, wWin * pxPerM)
        if (range < 3) continue
        const e0: Vec2 = [u[0] - n[0] * (range + 2), u[1] - n[1] * (range + 2)]
        const e1: Vec2 = [u[0] + n[0] * (range + 2), u[1] + n[1] * (range + 2)]
        if ([e0, e1].some((e) => e[0] < 2 || e[1] < 2 || e[0] > K.width - 3 || e[1] > K.height - 3)) continue
        if (exact) {
          const pol: 1 | -1 = sh.exactPolarity === 'lighter-inside' ? -1 : 1
          let hit = searchEdge(smooth, u, n, range, pol, 4)
          if ((sh.exactPolarity ?? 'unknown') === 'unknown') {
            const h2 = searchEdge(smooth, u, n, range, (-pol) as 1 | -1, 4)
            if (h2 && (!hit || h2.strength > hit.strength)) hit = h2
          }
          if (hit) rows.darker.push({ a: hit.offset / pxPerM, b: hit.offset / pxPerM, N: o.N, rho: o.rho, q: o.q, str: hit.strength })
          continue
        }
        for (const [name, c] of [['darker', 1], ['lighter', -1]] as const) {
          // Going outward: entering a darker band is a light-to-dark step (-1), leaving it dark-to-light (+1).
          const inner = searchEdge(smooth, u, n, range, (-c) as 1 | -1, 4)
          const outer = searchEdge(smooth, u, n, range, c as 1 | -1, 4)
          if (!inner || !outer) continue
          const a = inner.offset / pxPerM, b = outer.offset / pxPerM
          if (!(b - a > 0.5 * sh.tapeWidth && b - a < 1.6 * sh.tapeWidth)) continue
          rows[name].push({ a, b, N: o.N, rho: o.rho, q: o.q, str: inner.strength + outer.strength })
        }
      }
      const strength = (r: BandRow[]) => r.reduce((s, x) => s + x.str, 0)
      let contrastSeen: BandReport['contrastSeen'] = 'unknown'
      const sd = strength(rows.darker), sl = strength(rows.lighter)
      if (!exact && Math.max(rows.darker.length, rows.lighter.length) >= 8) {
        if (sd > 1.5 * sl) contrastSeen = 'darker'
        else if (sl > 1.5 * sd) contrastSeen = 'lighter'
      }
      const useLighter = !exact && (contrastSeen === 'lighter' || (contrastSeen === 'unknown' && sh.contrast === 'lighter'))
      const fit = fitBand(useLighter ? rows.lighter : rows.darker, exact)
      const ev = this.evidence.get(sh.id)!
      const base: BandReport = {
        shapeId: sh.id,
        style: exact ? 'exact' : 'taped',
        samples: fit ? fit.n : 0,
        dInner: fit?.A ?? NaN,
        dOuter: fit?.B ?? NaN,
        sigmaD: NaN,
        tagScale: tags.scale,
        tagScaleSigma: tags.sigma,
        width: NaN,
        widthSigma: NaN,
        widthEst: est.w,
        widthEstSigma: est.sigma,
        declared: sh.edge,
        posterior: { inner: NaN, center: NaN, outer: NaN },
        accumulated: accPosterior(ev.acc, sh.edge),
        best: sh.edge,
        frames: ev.frames,
        mismatch: false,
        contrastSeen,
      }
      if (!fit || fit.n < 8) { out.push(base); continue }
      // Hand wobble is correlated over handCorr: at most that many independent pieces.
      const nEff = Math.max(2, Math.min(fit.n, (fit.n * this.cfg.bandSpacing) / Math.max(this.cfg.handCorr, this.cfg.bandSpacing)))
      const sigmaD = Math.sqrt((fit.rms * fit.rms) / nEff + this.cfg.bandFloor ** 2)
      base.sigmaD = sigmaD
      if (exact) {
        if (!Number.isFinite(tags.scale)) { base.sizeCheck = 'no-scale'; out.push(base); continue }
        const ratio = (1 + fit.A / fit.rho) / tags.scale
        const rs = Math.hypot(sigmaD / fit.rho, tags.sigma)
        base.scaleRatio = ratio
        base.scaleRatioSigma = rs
        base.measuredSize = sh.size * ratio
        const fab = (sh.handSigma ?? this.cfg.handSigma) / fit.rho
        let check: BandReport['sizeCheck'] = Math.abs(ratio - 1) > 3 * Math.hypot(rs, fab) ? 'off-nominal' : 'ok'
        if (sh.twinSize) {
          const st = Math.hypot(rs * sh.size, sh.twinSizeSigma ?? 0.003)
          if (Math.abs(base.measuredSize - sh.twinSize) > 3 * st) check = 'off-twin'
        }
        base.sizeCheck = check
        out.push(base)
        continue
      }
      const hyp = scoreEdgeHypotheses({
        dInner: fit.A,
        dOuter: fit.B,
        sigmaD,
        rho: fit.rho,
        w0: sh.tapeWidth,
        sigmaW0: sh.tapeWidthSigma ?? 0.0006,
        tagScale: tags.scale,
        tagScaleSigma: tags.sigma,
        declared: sh.edge,
      })
      base.posterior = hyp.posterior
      // Accumulate relative evidence with decay; cap what one frame can say.
      const mn = Math.min(...EDGES.map((e) => hyp.chi2[e]))
      for (const e of EDGES) ev.acc[e] = this.cfg.edgeDecay * ev.acc[e] + Math.min(50, hyp.chi2[e] - mn)
      ev.frames++
      base.frames = ev.frames
      base.accumulated = accPosterior(ev.acc, sh.edge)
      const best = EDGES.reduce((b, e) => (base.accumulated[e] > base.accumulated[b] ? e : b), sh.edge)
      base.best = best
      base.mismatch = ev.frames >= this.cfg.edgeVerdictFrames && best !== sh.edge && base.accumulated[sh.edge] < 0.02 && base.accumulated[best] > 0.98
      // Width: learn it only while the declared edge is plausible.
      const wd = hyp.widthData
      if (Number.isFinite(wd.w) && Number.isFinite(wd.sigma) && wd.sigma > 0) {
        base.width = wd.w
        base.widthSigma = wd.sigma
        const st = this.widths.get(sh.id)!
        if (hyp.posterior[sh.edge] > 0.2 && Math.abs(wd.w - sh.tapeWidth) < 0.25 * sh.tapeWidth) {
          st.sum += wd.w / (wd.sigma * wd.sigma)
          st.info += 1 / (wd.sigma * wd.sigma)
          st.frames++
        }
        const e2 = this.widthEstimate(sh)
        base.widthEst = e2.w
        base.widthEstSigma = e2.sigma
      }
      out.push(base)
    }
    return out
  }


  /** Grid search over an in-plane offset (dx, dy, dtheta) of the key that best explains the tape edges. */
  coarseAlign(smooth: Gray, pose: Pose, reach = 0.09, step = 0.006, maxAngle = 0.1): Pose {
    const K = this.K
    const stride = Math.max(1, Math.floor(this.samples.length / 120))
    const pts = this.samples.filter((_, i) => i % stride === 0)
    // Reacquisition examines over a million sample pairs. Rotate once per
    // angle, then sample the wall directly without allocating temporary
    // vectors at each offset. Keep project()'s distortion and pixel rounding.
    const { R, t } = pose
    const read = (x: number, y: number) => {
      const z = R[6] * x + R[7] * y + t[2]
      if (z <= 1e-6) return NaN
      const u = (R[0] * x + R[1] * y + t[0]) / z
      const v = (R[3] * x + R[4] * y + t[1]) / z
      const r2 = u * u + v * v
      const d = 1 + K.k1 * r2 + K.k2 * r2 * r2
      const col = Math.round(K.fx * u * d + K.cx)
      const row = Math.round(K.fy * v * d + K.cy)
      if (col < 1 || row < 1 || col >= smooth.width - 1 || row >= smooth.height - 1) return NaN
      return smooth.data[row * smooth.width + col]
    }
    const rotated = new Float64Array(pts.length * 5)
    let angle = NaN
    const score = (dx: number, dy: number, th: number) => {
      if (angle !== th) {
        angle = th
        const c = Math.cos(th), s = Math.sin(th)
        let i = 0
        for (const p of pts) {
          rotated[i++] = c * p.X[0] - s * p.X[1]
          rotated[i++] = s * p.X[0] + c * p.X[1]
          rotated[i++] = (c * p.N[0] - s * p.N[1]) * .003
          rotated[i++] = (s * p.N[0] + c * p.N[1]) * .003
          rotated[i++] = p.anyPolarity ? 0 : p.polarity
        }
      }
      let sc = 0
      for (let i = 0; i < rotated.length; i += 5) {
        const x = rotated[i] + dx, y = rotated[i + 1] + dy
        const nx = rotated[i + 2], ny = rotated[i + 3], sign = rotated[i + 4]
        const diff = read(x + nx, y + ny) - read(x - nx, y - ny)
        if (Number.isFinite(diff)) sc += sign === 0 ? Math.abs(diff) : sign * diff
      }
      return sc
    }
    let best = { dx: 0, dy: 0, th: 0, s: -Infinity }
    for (let th = -maxAngle; th <= maxAngle + 1e-9; th += maxAngle / 4)
      for (let dx = -reach; dx <= reach + 1e-9; dx += step)
        for (let dy = -reach; dy <= reach + 1e-9; dy += step) {
          const s = score(dx, dy, th)
          if (s > best.s) best = { dx, dy, th, s }
        }
    // Local refinement at a finer step.
    const fine = step / 4
    const b0 = { ...best }
    for (let th = b0.th - maxAngle / 8; th <= b0.th + maxAngle / 8 + 1e-9; th += maxAngle / 32)
      for (let dx = b0.dx - step; dx <= b0.dx + step + 1e-9; dx += fine)
        for (let dy = b0.dy - step; dy <= b0.dy + step + 1e-9; dy += fine) {
          const s = score(dx, dy, th)
          if (s > best.s) best = { dx, dy, th, s }
        }
    const c = Math.cos(best.th), s = Math.sin(best.th)
    return composePose(pose, [c, -s, 0, s, c, 0, 0, 0, 1], [best.dx, best.dy, 0])
  }

  /** Two-fold cross-validation: solve on half, score the other half. Returns RMS normalized residual. */
  private holdout(obs: Observation[], gravityObs: Observation[], pose: Pose): number {
    if (obs.length < 16) return NaN
    const A = obs.filter((_, i) => i % 2 === 0), B = obs.filter((_, i) => i % 2 === 1)
    let s2 = 0, n = 0
    for (const [fit, test] of [[A, B], [B, A]] as const) {
      const sol = refinePose([...fit, ...gravityObs], this.K, pose, { iterations: 8 })
      if (!sol) return NaN
      for (const o of test) {
        if (o.kind === 'gravity' || o.kind === 'rotation') continue
        const p = project(this.K, sol.pose, o.X)
        if (!p) continue
        if (o.kind === 'point') { s2 += ((p[0] - o.u[0]) ** 2 + (p[1] - o.u[1]) ** 2) / (o.sigma * o.sigma); n += 2 }
        else { s2 += (((p[0] - o.u[0]) * o.n[0] + (p[1] - o.u[1]) * o.n[1]) / o.sigma) ** 2; n += 1 }
      }
    }
    return Math.sqrt(s2 / Math.max(1, n))
  }

  /**
   * Survey a tag into key coordinates. Each corner's ray is intersected with the tag's plane (wall
   * z = 0, or the floor) under the solved key pose, so the tag's own depth (about 1 cm off for a
   * 150 mm tag at 2 m) never enters. The tag's own PnP only decides the plane of a new tag.
   */
  private accumulateSurvey(detected: DetectedTag[], sol: Solution, known: Map<number, TagPlacement>) {
    const pose = sol.pose
    const C = cameraCenter(pose)
    for (const d of detected) {
      const k = known.get(d.id)
      if (k && k.status === 'surveyed') continue
      let acc = this.survey.get(d.id)
      let plane: 'wall' | 'floor'
      if (k) plane = k.plane
      else if (acc) plane = acc.plane
      else {
        const h = this.newTagSize / 2
        const tp = planarPose([[-h, h], [h, h], [h, -h], [-h, -h]], d.corners, this.K)
        const nz = m3.col(m3.mul(m3.transpose(pose.R), tp.R), 2)
        plane = Math.abs(nz[2]) > Math.abs(nz[1]) ? 'wall' : 'floor'
      }
      const pl = plane === 'wall' ? { n: [0, 0, 1] as Vec3, d: 0 } : { n: [0, 1, 0] as Vec3, d: -this.scene.floorToCenter }
      const P = d.corners.map((c) => pixelToPlane(this.K, pose, c, pl.n, pl.d))
      if (P.some((p) => !p)) continue
      const Q = P as Vec3[]
      const center = v3.scale(Q.reduce((a, b) => v3.add(a, b), [0, 0, 0] as Vec3), 1 / 4)
      // TL -> TR is the tag's +x. Wall: (cos a, sin a, 0). Floor: (cos a, 0, -sin a).
      const ex = v3.add(v3.sub(Q[1], Q[0]), v3.sub(Q[2], Q[3]))
      const angle = plane === 'wall' ? Math.atan2(ex[1], ex[0]) : Math.atan2(-ex[2], ex[0])
      const side = Q.reduce((s, q, i) => s + v3.norm(v3.sub(Q[(i + 1) % 4], q)), 0) / 4
      if (!acc) {
        acc = { id: d.id, size: k ? k.size : null, plane, centers: [], angles: [], sides: [], views: [], poseSig: [], scaleSig: [] }
        this.survey.set(d.id, acc)
      }
      acc.centers.push(center)
      acc.angles.push(angle)
      acc.sides.push(side)
      acc.views.push(C)
      acc.poseSig.push(surfaceUncertainty(this.K, sol, center, pl.n, this.cfg.focalSigma, this.intrinsicSigmas()).sigmaMajor)
      acc.scaleSig.push(Math.sqrt(Math.max(0, sol.cov[5][5])) / Math.max(0.2, Math.abs(pose.t[2])))
      if (acc.centers.length > 60) for (const a of [acc.centers, acc.angles, acc.sides, acc.views, acc.poseSig, acc.scaleSig]) a.shift()
    }
  }

  /**
   * The tag's side measured from its corners on the plane (mean of the four edges, over views)
   * against its declared print size. Off: more than 3 sigma and more than 1% apart.
   */
  private sizeCheck(acc: SurveyAccum) {
    const n = acc.sides.length
    const mean = acc.sides.reduce((a, b) => a + b, 0) / Math.max(1, n)
    const sd = Math.sqrt(acc.sides.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1))
    // The key pose's scale error repeats across views: it does not average down.
    const sc = [...acc.scaleSig].sort((a, b) => a - b)[Math.floor(n / 2)] ?? 0
    const sigma = Math.hypot(sd / Math.sqrt(Math.max(1, n)), sc * mean, 0.0002)
    const declared = acc.size ?? this.newTagSize
    const off = n >= 2 && Math.abs(mean - declared) > 3 * sigma && Math.abs(mean - declared) > 0.01 * declared
    return { measured: mean, sigma, declared, off }
  }

  /** Tags with enough consistent observations to join the marker map. */
  surveyReady(minObs = 10, maxSpread = 0.004, minBaseline = 0.1): TagPlacement[] {
    const out: TagPlacement[] = []
    for (const acc of this.survey.values()) {
      if (acc.centers.length < minObs) continue
      if (spread(acc.views).max < minBaseline / 2) continue
      const med0 = medianVec(acc.centers)
      // Weighted mean: views where the key's pose is tighter at this tag count more; outliers out.
      let sw = 0
      let acc3: Vec3 = [0, 0, 0]
      acc.centers.forEach((c, i) => {
        const sg = Math.max(0.0005, acc.poseSig[i])
        if (v3.norm(v3.sub(c, med0)) > 3 * Math.max(sg, 0.001)) return
        const w = 1 / (sg * sg)
        sw += w
        acc3 = v3.add(acc3, v3.scale(c, w))
      })
      const med = sw > 0 ? v3.scale(acc3, 1 / sw) : med0
      // Centres lie on the plane, so this is the in-plane spread.
      const sp = Math.sqrt(acc.centers.reduce((s, c) => s + v3.norm(v3.sub(c, med)) ** 2, 0) / acc.centers.length)
      // The gate catches a tag that moved or a bad detection: scatter beyond what the pose explains.
      const poseSig = [...acc.poseSig].sort((a, b) => a - b)[Math.floor(acc.poseSig.length / 2)]
      if (sp > Math.max(maxSpread, 1.5 * poseSig)) continue
      // Circular mean of the in-plane angle.
      const sx = acc.angles.reduce((s, a) => s + Math.cos(a), 0), sy = acc.angles.reduce((s, a) => s + Math.sin(a), 0)
      const angle = Math.atan2(sy, sx)
      const center: Vec3 = acc.plane === 'wall' ? [med[0], med[1], 0] : [med[0], -this.scene.floorToCenter, med[2]]
      // Declared (printed) size, unless the corners say otherwise beyond doubt: then the measured one.
      const chk = this.sizeCheck(acc)
      const size = chk.off ? Math.round(chk.measured / 0.0005) * 0.0005 : chk.declared
      // Pose errors at the tag mostly repeat across views (tape wobble, focal, the key's own bias), so
      // count at most two independent looks, from viewpoints at least 0.5 m apart.
      const looks = Math.min(2, distinctViews(acc.views, 0.5))
      const sigma = Math.max(0.0008, Math.hypot(sp / Math.sqrt(acc.centers.length), poseSig / Math.sqrt(looks)))
      out.push({ id: acc.id, size, plane: acc.plane, center, angle, status: 'surveyed', sigma, measuredSize: chk.measured, measuredSizeSigma: chk.sigma })
    }
    return out
  }

  /**
   * Profile likelihood of the focal length on the last good frame: chi2 of the best pose for each
   * focal scale. Summed over many viewpoints it pins the focal length (frontal views add a flat
   * curve, oblique views add curvature). Returns null when there is nothing to probe.
   */
  focalProbe(scales: number[]): number[] | null {
    if (!this.prev || this.lastObs.length < 12) return null
    const out: number[] = []
    for (const s of scales) {
      const K = { ...this.K, fx: this.K.fx * s, fy: this.K.fy * s }
      const sol = refinePose(this.lastObs, K, this.prev.pose, { iterations: 12 })
      if (!sol) return null
      out.push(sol.chi2)
    }
    return out
  }

  /** Intrinsics the solver takes as known, with their uncertainty at this image size. */
  intrinsicSigmas() {
    return intrinsicSigmas(this.cfg, this.K)
  }

  /** 95% error radius (m) at a key-frame point on a surface, all budget terms included. */
  errorAt(X: Vec3, n: Vec3, extraSigma = 0, view?: KeyResult['view']) {
    if (!this.prev) return null
    const sol = view ? { ...this.prev, pose: view.pose } : this.prev
    const u = surfaceUncertainty(view?.K ?? this.K, sol, X, n, this.cfg.focalSigma, this.intrinsicSigmas())
    return { ...u, r95: combine95(u.sigmaMajor, this.cfg.keySigma, extraSigma) }
  }
}

/** Pose change as metres-equivalent at 1 m (translation + rotation). */
function poseDelta(a: Pose, b: Pose) {
  const dw = v3.norm(logSO3(m3.mul(a.R, m3.transpose(b.R))))
  return v3.norm(v3.sub(a.t, b.t)) + dw
}

function quadArea(c: Vec2[]) {
  let a = 0
  for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return Math.abs(a) / 2
}

function medianVec(v: Vec3[]): Vec3 {
  const m = (k: number) => {
    const s = v.map((x) => x[k]).sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]
  }
  return [m(0), m(1), m(2)]
}

function spread(v: Vec3[]) {
  const c = medianVec(v)
  return { max: Math.max(...v.map((x) => v3.norm(v3.sub(x, c)))) }
}

// ---------------------------------------------------------------------------
// Tape band model
// ---------------------------------------------------------------------------

const EDGES: EdgeRef[] = ['inner', 'center', 'outer']

interface BandRow { a: number; b: number; N: Vec3; rho: number; q: number; str: number }

function shapeSignature(s: TapeShape) {
  // A different roll of the same nominal width is a different real width: the stock is in here.
  return [s.style ?? 'taped', s.edge, s.tapeWidth.toFixed(5), (s.tapeWidthSigma ?? 0).toFixed(6), s.stockId ?? '', s.contrast ?? 'darker', s.size.toFixed(5), s.kind].join('|')
}

/** Plain words for which edge is on the mark (UI and flags). */
export function edgeWords(e: EdgeRef) {
  return e === 'inner' ? 'tape outside the mark' : e === 'outer' ? 'tape inside the mark' : 'tape centered on the mark'
}

function accPosterior(acc: Record<EdgeRef, number>, declared: EdgeRef, priorDeclared = 0.8): Record<EdgeRef, number> {
  const prior = (e: EdgeRef) => (e === declared ? priorDeclared : (1 - priorDeclared) / 2)
  const mn = Math.min(...EDGES.map((e) => acc[e]))
  const w = EDGES.map((e) => prior(e) * Math.exp(-(acc[e] - mn) / 2))
  const z = w.reduce((a, b) => a + b, 0)
  return { inner: w[0] / z, center: w[1] / z, outer: w[2] / z }
}

interface BandFit { A: number; B: number; rho: number; rms: number; n: number }

/**
 * Least squares on the per-sample band offsets: a_k = A + D.N_k + phi q_k (+ mu (rho_k - mean)),
 * b_k the same with B. D, phi and mu soak up in-plane pose error; A and B are what is left.
 */
function fitBand(rows: BandRow[], exact: boolean): BandFit | null {
  if (rows.length < 8) return null
  let keep = rows
  let res: BandFit | null = null
  for (let iter = 0; iter < 3; iter++) {
    const rhoMean = keep.reduce((s, r) => s + r.rho, 0) / keep.length
    const qs = keep.map((r) => r.q), rs = keep.map((r) => r.rho)
    const useQ = Math.max(...qs) - Math.min(...qs) > 0.005
    const useMu = Math.max(...rs) - Math.min(...rs) > 0.01
    const nConst = exact ? 1 : 2
    const cols = nConst + 2 + (useQ ? 1 : 0) + (useMu ? 1 : 0)
    const H = Array.from({ length: cols }, () => new Array(cols).fill(0))
    const g = new Array(cols).fill(0)
    const eqs: { x: number[]; y: number }[] = []
    for (const r of keep) {
      const common = [r.N[0], r.N[1], ...(useQ ? [r.q] : []), ...(useMu ? [r.rho - rhoMean] : [])]
      eqs.push({ x: exact ? [1, ...common] : [1, 0, ...common], y: r.a })
      if (!exact) eqs.push({ x: [0, 1, ...common], y: r.b })
    }
    for (const { x, y } of eqs) for (let i = 0; i < cols; i++) {
      g[i] += x[i] * y
      for (let j = 0; j < cols; j++) H[i][j] += x[i] * x[j]
    }
    const p = solveLinear(H, g)
    if (!p) return res
    const resid = eqs.map(({ x, y }) => y - x.reduce((s, v, i) => s + v * p[i], 0))
    const rms = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - cols))
    res = { A: p[0], B: exact ? p[0] : p[1], rho: rhoMean, rms: Math.max(rms, 0.0001), n: keep.length }
    // Robust pass: drop samples far off the fit (tag shadows, scuffs, crossing tape).
    const sorted = resid.map(Math.abs).sort((a, b) => a - b)
    const lim = Math.max(3 * 1.4826 * sorted[Math.floor(sorted.length / 2)], 0.0005)
    const per = exact ? 1 : 2
    const next = keep.filter((_, i) => resid.slice(i * per, i * per + per).every((r) => Math.abs(r) <= lim))
    if (next.length === keep.length || next.length < 8) break
    keep = next
  }
  return res
}

export interface EdgeHypothesisInput {
  /** Mean normal offsets (m) of the tape's inner and outer edges from the nominal outline. */
  dInner: number
  dOuter: number
  sigmaD: number
  /** Mean support distance (m) of the outline from the shape centre (radius, half-side). */
  rho: number
  /** Stock width (m) and its 1-sigma. */
  w0: number
  sigmaW0: number
  /** Printed-tag scale relative to the pose, if tags were seen. */
  tagScale?: number
  tagScaleSigma?: number
  declared: EdgeRef
  priorDeclared?: number
}

export interface EdgeHypothesisResult {
  chi2: Record<EdgeRef, number>
  posterior: Record<EdgeRef, number>
  best: EdgeRef
  /** Fitted pose scale and tape width per hypothesis. */
  scale: Record<EdgeRef, number>
  width: Record<EdgeRef, number>
  /** Width from the data alone (no stock prior) under the declared edge. */
  widthData: { w: number; sigma: number }
}

/**
 * Which tape edge is on the mark? Under hypothesis kappa (inner 0, centre -1/2, outer -1) and a pose
 * whose world is scaled by lambda relative to the real one, the mean edge offsets are
 *   dInner = (lambda - 1) rho + lambda kappa w,   dOuter = (lambda - 1) rho + lambda (kappa + 1) w.
 * The stock width prior and the printed tags' scale pin lambda and w; a wrong hypothesis needs an
 * impossible width or scale. Each hypothesis is fitted by Gauss-Newton on (lambda, w).
 */
export function scoreEdgeHypotheses(inp: EdgeHypothesisInput): EdgeHypothesisResult {
  const ts = inp.tagScale, tss = inp.tagScaleSigma
  const hasTag = ts !== undefined && tss !== undefined && Number.isFinite(ts) && Number.isFinite(tss) && tss > 0
  const fitH = (kappa: number, usePrior: boolean) => {
    let lam = 1, w = inp.w0
    let cov: number[][] | null = null
    const evalR = () => {
      const r: number[] = [], J: number[][] = []
      const pa = (lam - 1) * inp.rho + lam * kappa * w
      const pb = (lam - 1) * inp.rho + lam * (kappa + 1) * w
      r.push((inp.dInner - pa) / inp.sigmaD)
      J.push([-(inp.rho + kappa * w) / inp.sigmaD, -(lam * kappa) / inp.sigmaD])
      r.push((inp.dOuter - pb) / inp.sigmaD)
      J.push([-(inp.rho + (kappa + 1) * w) / inp.sigmaD, -(lam * (kappa + 1)) / inp.sigmaD])
      if (usePrior) { r.push((w - inp.w0) / inp.sigmaW0); J.push([0, 1 / inp.sigmaW0]) }
      if (hasTag) { r.push((lam - ts!) / tss!); J.push([1 / tss!, 0]) }
      return { r, J }
    }
    for (let it = 0; it < 10; it++) {
      const { r, J } = evalR()
      const H = [[0, 0], [0, 0]], g = [0, 0]
      for (let k = 0; k < r.length; k++) for (let i = 0; i < 2; i++) {
        g[i] += J[k][i] * r[k]
        for (let j = 0; j < 2; j++) H[i][j] += J[k][i] * J[k][j]
      }
      const det = H[0][0] * H[1][1] - H[0][1] * H[1][0]
      if (Math.abs(det) < 1e-30) break
      cov = [[H[1][1] / det, -H[0][1] / det], [-H[1][0] / det, H[0][0] / det]]
      const dl = -(cov[0][0] * g[0] + cov[0][1] * g[1]), dw = -(cov[1][0] * g[0] + cov[1][1] * g[1])
      lam += dl
      w += dw
      if (Math.abs(dl) < 1e-12 && Math.abs(dw) < 1e-11) break
    }
    const { r } = evalR()
    return { lam, w, chi2: r.reduce((s, x) => s + x * x, 0), cov }
  }
  const chi2 = {} as Record<EdgeRef, number>, scale = {} as Record<EdgeRef, number>, width = {} as Record<EdgeRef, number>
  for (const e of EDGES) {
    const f = fitH(EDGE_KAPPA[e], true)
    chi2[e] = f.chi2
    scale[e] = f.lam
    width[e] = f.w
  }
  const posterior = accPosterior(chi2, inp.declared, inp.priorDeclared ?? 0.8)
  const best = EDGES.reduce((b, e) => (posterior[e] > posterior[b] ? e : b), inp.declared)
  const d = fitH(EDGE_KAPPA[inp.declared], false)
  const widthData = { w: d.w, sigma: d.cov ? Math.sqrt(Math.max(0, d.cov[1][1])) : NaN }
  return { chi2, posterior, best, scale, width, widthData }
}

/** Number of viewpoints at least `minDist` apart (greedy). */
/** Arc length along a shape's nominal outline of the point nearest X (wall x/y), and the perimeter. */
function outlineArc(sh: TapeShape, X: Vec3): { s: number; perim: number } {
  if (sh.kind === 'circle') {
    const r = sh.size / 2
    const th = Math.atan2(X[1] - sh.center[1], X[0] - sh.center[0])
    return { s: (((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * r, perim: 2 * Math.PI * r }
  }
  const poly = nominalPolygon(sh)
  let best = Infinity, bestS = 0, acc = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const ex = b[0] - a[0], ey = b[1] - a[1]
    const L = Math.hypot(ex, ey)
    const t = Math.max(0, Math.min(1, ((X[0] - a[0]) * ex + (X[1] - a[1]) * ey) / (L * L || 1)))
    const d = Math.hypot(X[0] - a[0] - t * ex, X[1] - a[1] - t * ey)
    if (d < best) { best = d; bestS = acc + t * L }
    acc += L
  }
  return { s: bestS, perim: acc }
}

function distinctViews(views: Vec3[], minDist: number) {
  const picked: Vec3[] = []
  for (const v of views) if (picked.every((p) => v3.norm(v3.sub(p, v)) >= minDist)) picked.push(v)
  return Math.max(1, picked.length)
}

/** Squared Mahalanobis distance between two pose solutions (covariances summed). */
function poseDistance2(a: Solution, b: Solution): number {
  const w = logSO3(m3.mul(a.pose.R, m3.transpose(b.pose.R)))
  const d = [w[0], w[1], w[2], a.pose.t[0] - b.pose.t[0], a.pose.t[1] - b.pose.t[1], a.pose.t[2] - b.pose.t[2]]
  const S = a.cov.map((r, i) => r.map((x, j) => x + b.cov[i][j]))
  const x = solveLinear(S, d)
  if (!x) return 0
  return d.reduce((s, v, i) => s + v * x[i], 0)
}
