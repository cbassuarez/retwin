// Monte Carlo for taped keys: the real tape is 47.2 mm on a "48 mm" label, its edges are ragged,
// and the hand that laid it wobbles. The engine must
//   1. stay honest (95% radii cover the true error in 90-98% of cases) for every taped edge choice,
//   2. tell which tape edge is on the mark (>= 95%), and
//   3. flag a wrong declared edge (>= 95%) without crying wolf on a right one (<= 5%).
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Pose } from './camera'
import { KeyTracker, type KeyResult } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { INCH, tutorialSquare } from './profiles'
import { renderScene, withNoise, wobbleAt, type TapeWobble } from './render'
import type { EdgeRef, KeyScene, TapeShape } from './scene'
import { lookAt } from '../test/lookAt'

// Replay every camera path against every edge. These are the original
// inner, center and outer paths, including each path's original image noise.
const CAMERA_SEEDS = [11, 12, 13]
const POSES_PER_PATH = 60
const SURVEY_SIGMA = 0.0008
const SURVEYS = ['exact', 'nominal', 'noisy'] as const
type Survey = typeof SURVEYS[number]

const TRUE_W = 0.0472
const LABEL_W = 0.048
const WOBBLE: TapeWobble[] = [
  { amp: 0.0008, wavelength: 0.15 }, // hand: both edges drift together along the run
  { amp: 0.00025, wavelength: 0.006 }, // ragged edge
]

/** RMS (per axis) of one wobble component: the hand-placement sigma (0) or the edge rag (1). */
function wobbleRms(k: number) {
  const g = rng(99)
  let s = 0
  const n = 4000
  for (let i = 0; i < n; i++) {
    const d = wobbleAt(g.range(-1, 1), g.range(-1, 1), [WOBBLE[k]], Math.floor(g.range(0, 1000)))
    s += d[0] * d[0]
  }
  return Math.sqrt(s / n)
}

/** Tutorial square taped with `edge` on the mark; the tag sits clear above the band. */
function sceneFor(edge: EdgeRef, w: number, extra: Partial<TapeShape> = {}): KeyScene {
  const sq: TapeShape = { ...tutorialSquare(), edge, tapeWidth: w, ...extra }
  const top = edge === 'inner' ? LABEL_W : edge === 'center' ? LABEL_W / 2 : 0
  const paper = 0.15 * 1.45
  return {
    floorToCenter: 1.2,
    shapes: [sq],
    tags: [{ id: 0, size: 0.15, plane: 'wall', center: [0, 6 * INCH + top + 0.03 + paper / 2, 0], angle: 0, status: 'surveyed', sigma: 0 }],
  }
}

interface Sample { err: number; r95: number; far: boolean }
interface Trial { res: KeyResult; samples: Sample[] }

function run(opts: { truth: EdgeRef; declared: EdgeRef; trials: number; seed: number; frames: number; trustWidth?: boolean; surveys?: readonly Survey[] }) {
  const truthScene = sceneFor(opts.truth, TRUE_W)
  const shape = {
    tapeWidthSigma: opts.trustWidth ? 1e-6 : 0.0006,
    handSigma: wobbleRms(0),
    edgeRag: wobbleRms(1),
  }
  // Preserve the original nominal case (a surveyed tag happens to be
  // exactly on target), and also test an independently known exact map.
  // Only the noisy case perturbs the center, once per job on its own stream.
  const survey = rng(0x51a7 + opts.seed)
  const surveys: readonly Survey[] = opts.surveys ?? ['nominal']
  const cases = surveys.map(mode => {
    const scene = sceneFor(opts.declared, LABEL_W, shape)
    scene.tags = truthScene.tags.map(t => ({ ...t, sigma: mode === 'exact' ? 0 : SURVEY_SIGMA }))
    return { mode, scene, out: [] as Trial[] }
  })
  const g = rng(opts.seed)
  const W = 960, H = 540
  const Ktrue = intrinsicsFromHfov(W, H, 68)
  const floorY = -truthScene.floorToCenter
  const pts: { X: Vec3; n: Vec3 }[] = [
    { X: [0.6, 0, 0], n: [0, 0, 1] },
    { X: [-1.2, 0.3, 0], n: [0, 0, 1] },
    { X: [2.44, 0, 0], n: [0, 0, 1] },
    { X: [0.5, floorY, 0.5], n: [0, 1, 0] },
    { X: [-1.2, floorY, 0.6], n: [0, 1, 0] },
    { X: [2.3, floorY, 0.8], n: [0, 1, 0] },
    { X: [-2.3, floorY, 0.8], n: [0, 1, 0] },
  ]
  for (let i = 0; i < opts.trials; i++) {
    const d = g.range(1.4, 3.2)
    const yaw = g.range(-0.6, 0.6), pitch = g.range(-0.25, 0.3)
    const target: Vec3 = [g.range(-0.08, 0.08), g.range(-0.05, 0.12), 0]
    const eye: Vec3 = [target[0] + d * Math.sin(yaw) * Math.cos(pitch), target[1] + d * Math.sin(pitch), d * Math.cos(yaw) * Math.cos(pitch)]
    eye[1] = Math.max(eye[1], floorY + 0.5)
    const roll = g.range(-0.08, 0.08)
    const truth: Pose = lookAt(eye, target, [Math.sin(roll), Math.cos(roll), 0])
    const clean = renderScene(truthScene, Ktrue, truth, { supersample: 2, noise: 0, seed: opts.seed * 1000 + i, tapeWobble: WOBBLE })
    const Kest = { ...Ktrue }
    const fe = 1 + 0.005 * g.gauss()
    Kest.fx *= fe; Kest.fy *= fe
    // Render and sample the sensors just once. Each survey has a fresh
    // tracker and sees identical pixels, focal error and gravity readings.
    const frames = Array.from({ length: opts.frames }, (_, f) => ({
      down: v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()])),
      image: withNoise(clean, 2.5, i * 7919 + 1 + f),
    }))
    for (const { mode, scene, out } of cases) {
      if (mode === 'noisy') {
        const tag = scene.tags[0], [x, y, z] = truthScene.tags[0].center
        tag.center = [x + tag.sigma * survey.gauss(), y + tag.sigma * survey.gauss(), z]
      }
      const tracker = new KeyTracker(Kest, scene, { keySigma: 0, focalSigma: 0.005, principalSigma: 0, k1Sigma: 0, handCorr: WOBBLE[0].wavelength, edgeVerdictFrames: opts.frames })
      let res: KeyResult | undefined
      for (const { image, down } of frames) res = tracker.process(image, down)
      if (!res) throw new Error('A trial needs at least one frame')
      const samples: Sample[] = []
      out.push({ res, samples })
      if (!res.ok || !res.sol) continue
      for (const p of pts) {
        const u = project(Kest, res.sol.pose, p.X)
        if (!u) continue
        const phys = pixelToPlane(Ktrue, truth, u, p.n, v3.dot(p.n, p.X))
        if (!phys) continue
        samples.push({
          err: v3.norm(v3.sub(phys, p.X)),
          r95: tracker.errorAt(p.X, p.n)!.r95,
          far: p.n[1] === 1 && Math.hypot(p.X[0], p.X[2]) > 2.3,
        })
      }
    }
  }
  return cases
}

function coverage(trials: Trial[]) {
  const samples = trials.flatMap(t => t.samples)
  const inside = samples.filter(p => p.err <= p.r95).length
  const far = samples.filter(p => p.far).map(p => p.err).sort((a, b) => a - b)
  return { cov: inside / samples.length, inside, n: samples.length, farMed: far[Math.floor(far.length / 2)] ?? NaN }
}

const mm = (m: number) => (m * 1000).toFixed(2)

describe('taped key Monte Carlo (47.2 mm tape on a 48 mm label, ragged, hand wobble)', () => {
  const refs: EdgeRef[] = ['inner', 'center', 'outer']

  // Seven points in a view share one pose error. A different camera
  // path per edge confounds edge choice with viewpoint. Use a balanced
  // comparison, keeping every original view and scoring each survey alone.
  it.each(refs)('declared = truth = %s', (ref) => {
    const results: Record<Survey, Trial[]> = { exact: [], nominal: [], noisy: [] }
    for (const seed of CAMERA_SEEDS) {
      const cases = run({ truth: ref, declared: ref, trials: POSES_PER_PATH, seed, frames: 3, surveys: SURVEYS })
      for (const { mode, out } of cases) {
        const label = `${ref} ${mode} seed ${seed}`
        const locked = out.filter(t => t.res.ok)
        const bands = locked.map(t => t.res.bands?.[0]).filter(b => !!b)
        const stats = coverage(locked)
        console.log(label, { first30: coverage(out.slice(0, 30)).cov, ...stats })
        // A single block must also clear the safety floor. Undercoverage
        // on a difficult path cannot be offset by a conservative path.
        expect.soft(stats.cov, label).toBeGreaterThanOrEqual(0.9)
        // Keep the operational checks on each original 60-pose block.
        // A missing verdict cannot count as a correctly identified edge.
        expect.soft(locked.length, label).toBeGreaterThanOrEqual(POSES_PER_PATH * 0.9)
        expect.soft(bands.filter(b => b.best === ref).length / locked.length, label).toBeGreaterThanOrEqual(0.95)
        expect.soft(bands.filter(b => b.mismatch).length / bands.length, label).toBeLessThanOrEqual(0.05)
        expect.soft(locked.every(t => t.samples.length > 0 && t.samples.every(p =>
          Number.isFinite(p.err) && Number.isFinite(p.r95) && p.r95 > 0)), label).toBe(true)
        results[mode].push(...out)
      }
    }
    const trials = POSES_PER_PATH * CAMERA_SEEDS.length
    for (const mode of SURVEYS) {
      const locked = results[mode].filter(t => t.res.ok)
      const c = coverage(locked)
      const bands = locked.map(t => t.res.bands?.[0]).filter(b => !!b)
      const right = bands.filter(b => b.best === ref).length
      const alarms = bands.filter(b => b.mismatch).length
      const widths = bands.map(b => b.widthEst).filter(Number.isFinite)
      const wMean = widths.reduce((a, b) => a + b, 0) / Math.max(1, widths.length)
      console.log(
        `${ref} ${mode}: locks ${locked.length}/${trials}, coverage ${c.inside}/${c.n} (${(c.cov * 100).toFixed(2)}%), floor@8ft median ${(c.farMed / INCH).toFixed(3)} in, ` +
        `edge right ${right}/${bands.length}, false alarms ${alarms}, width est ${mm(wMean)} mm (true ${mm(TRUE_W)})`,
      )
      expect.soft(c.cov, mode).toBeGreaterThanOrEqual(0.9)
      expect.soft(c.cov, mode).toBeLessThanOrEqual(0.98)
    }
  }, 900_000)

  it('wrong declared edge: the engine names the real one and flags it', () => {
    let right = 0, flagged = 0, total = 0
    const rows: string[] = []
    for (const truth of refs) for (const declared of refs) {
      if (truth === declared) continue
      const [{ out }] = run({ truth, declared, trials: 6, seed: 31 + refs.indexOf(truth) * 3 + refs.indexOf(declared), frames: 3 })
      let r = 0, f = 0
      for (const t of out) {
        total++
        const b = t.res.bands?.[0]
        if (b?.best === truth) { right++; r++ }
        if (b?.mismatch) { flagged++; f++ }
      }
      rows.push(`truth ${truth} / declared ${declared}: right ${r}/${out.length}, flagged ${f}/${out.length}`)
    }
    console.log(rows.join('\n') + `\nwrong-declared total: right ${right}/${total}, flagged ${flagged}/${total}`)
    expect(right / total).toBeGreaterThanOrEqual(0.95)
    expect(flagged / total).toBeGreaterThanOrEqual(0.95)
  }, 900_000)

  it('reference: trusting the label width instead (the old model)', () => {
    const [{ out }] = run({ truth: 'outer', declared: 'outer', trials: 12, seed: 71, frames: 3, trustWidth: true })
    const c = coverage(out.filter((t) => t.res.ok))
    console.log(`label width trusted (outer): coverage ${(c.cov * 100).toFixed(1)}% (n=${c.n}), floor@8ft median ${(c.farMed / INCH).toFixed(3)} in`)
    expect(c.n).toBeGreaterThan(0)
  }, 600_000)
})
