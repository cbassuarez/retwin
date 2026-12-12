// Monte Carlo for taped keys: the real tape is 47.2 mm on a "48 mm" label, its edges are ragged,
// and the hand that laid it wobbles. The engine must
//   1. stay honest (95% radii cover the true error in 90-98% of cases) for every taped edge choice,
//   2. tell which tape edge is on the mark (>= 95%), and
//   3. flag a wrong declared edge (>= 95%) without crying wolf on a right one (<= 5%).
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Pose } from './camera'
import { KeyTracker, type KeyResult } from './keying'
import { m3, rng, v3, type Vec3 } from './linalg'
import { INCH } from './profiles'
import { renderScene, withNoise, wobbleAt, type TapeWobble } from './render'
import { tutorialSquare } from './profiles'
import type { EdgeRef, KeyScene, TapeShape } from './scene'
import { lookAt } from '../test/lookAt'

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
    tags: [{ id: 0, size: 0.15, plane: 'wall', center: [0, 6 * INCH + top + 0.03 + paper / 2, 0], angle: 0, status: 'surveyed', sigma: 0.0008 }],
  }
}

interface Trial { res: KeyResult; err: number[]; r95: number[] }

function run(opts: { truth: EdgeRef; declared: EdgeRef; trials: number; seed: number; frames: number; trustWidth?: boolean; survey?: boolean }) {
  const hand = wobbleRms(0)
  const truthScene = sceneFor(opts.truth, TRUE_W)
  const mapScene = sceneFor(opts.declared, LABEL_W, {
    tapeWidthSigma: opts.trustWidth ? 1e-6 : 0.0006,
    handSigma: hand,
    edgeRag: wobbleRms(1),
  })
  // A separate random stream leaves the images, poses, focal error and
  // gravity samples identical between the exact and noisy survey runs.
  const survey = rng(0x51a7 + opts.seed)
  mapScene.tags = truthScene.tags.map((t) => ({ ...t }))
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
  const out: Trial[] = []
  let ms = 0, frames = 0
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
    if (opts.survey) {
      const tag = mapScene.tags[0], [x,y,z] = truthScene.tags[0].center
      // One survey error per job, common to all four corners and all frames.
      tag.center = [x + tag.sigma * survey.gauss(), y + tag.sigma * survey.gauss(), z]
    }
    const tracker = new KeyTracker(Kest, mapScene, { keySigma: 0, focalSigma: 0.005, principalSigma: 0, k1Sigma: 0, handCorr: WOBBLE[0].wavelength, edgeVerdictFrames: opts.frames })
    let res: KeyResult | null = null
    for (let f = 0; f < opts.frames; f++) {
      const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [0.006 * g.gauss(), 0.006 * g.gauss(), 0.006 * g.gauss()]))
      const t0 = performance.now()
      res = tracker.process(withNoise(clean, 2.5, i * 7919 + 1 + f), down)
      ms += performance.now() - t0
      frames++
    }
    if (!res || !res.ok || !res.sol) { if (res) out.push({ res, err: [], r95: [] }); continue }
    const err: number[] = [], r95: number[] = []
    for (const p of pts) {
      const u = project(Kest, res.sol.pose, p.X)
      if (!u) continue
      const phys = pixelToPlane(Ktrue, truth, u, p.n, v3.dot(p.n, p.X))
      if (!phys) continue
      err.push(v3.norm(v3.sub(phys, p.X)))
      r95.push(tracker.errorAt(p.X, p.n)!.r95)
    }
    out.push({ res, err, r95 })
  }
  return { out, msPerFrame: ms / Math.max(1, frames) }
}

function coverage(tr: Trial[]) {
  let inside = 0, n = 0
  const far: number[] = []
  tr.forEach((t) => t.err.forEach((e, k) => { n++; if (e <= t.r95[k]) inside++; if (k >= 5) far.push(e) }))
  far.sort((a, b) => a - b)
  return { cov: inside / Math.max(1, n), n, farMed: far[Math.floor(far.length / 2)] ?? NaN }
}

const mm = (m: number) => (m * 1000).toFixed(2)

describe('taped key Monte Carlo (47.2 mm tape on a 48 mm label, ragged, hand wobble)', () => {
  const refs: EdgeRef[] = ['inner', 'center', 'outer']

  // Seven checks in one view share the same pose error. Keep the original
  // 30 poses and add 30 more for each edge. Enforce the same limits on
  // exact and uncertain surveyed centres separately, never pooled.
  const cases = refs.flatMap(ref => [false,true].map(survey => ({ref, survey})))
  it.each(cases)('declared = truth = $ref, survey noise = $survey', ({ref,survey}) => {
    const trials = 60
    const { out, msPerFrame } = run({ truth: ref, declared: ref, trials, seed: 11 + refs.indexOf(ref), frames: 3, survey })
    const locked = out.filter((t) => t.res.ok)
    const c = coverage(locked)
    const prefix = coverage(out.slice(0,30).filter(t=>t.res.ok))
    console.log('First 30 poses', { ref, survey, coverage:prefix.cov, points:prefix.n })
    const bands = locked.map((t) => t.res.bands?.[0]).filter((b) => !!b)
    const right = bands.filter((b) => b!.best === ref).length
    const alarms = bands.filter((b) => b!.mismatch).length
    const widths = bands.map((b) => b!.widthEst).filter(Number.isFinite)
    const wMean = widths.reduce((a, b) => a + b, 0) / Math.max(1, widths.length)
    const wSig = bands.map((b) => b!.widthEstSigma).filter(Number.isFinite)
    console.log(
      `${ref}: locks ${locked.length}/${trials}, coverage ${(c.cov * 100).toFixed(1)}% (n=${c.n}), floor@8ft median ${(c.farMed / INCH).toFixed(3)} in, ` +
        `edge right ${right}/${bands.length}, false alarms ${alarms}, width est ${mm(wMean)} mm (true ${mm(TRUE_W)}, sigma ~${mm(wSig[0] ?? NaN)}), ${msPerFrame.toFixed(0)} ms/frame`,
    )
    expect(locked.length).toBeGreaterThanOrEqual(trials * 0.9)
    expect(c.cov).toBeGreaterThanOrEqual(0.9)
    expect(c.cov).toBeLessThanOrEqual(0.98)
    expect(right / bands.length).toBeGreaterThanOrEqual(0.95)
    expect(alarms / bands.length).toBeLessThanOrEqual(0.05)
  }, 900_000)

  it('wrong declared edge: the engine names the real one and flags it', () => {
    let right = 0, flagged = 0, total = 0
    const rows: string[] = []
    for (const truth of refs) for (const declared of refs) {
      if (truth === declared) continue
      const { out } = run({ truth, declared, trials: 6, seed: 31 + refs.indexOf(truth) * 3 + refs.indexOf(declared), frames: 3 })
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
    const { out } = run({ truth: 'outer', declared: 'outer', trials: 12, seed: 71, frames: 3, trustWidth: true })
    const c = coverage(out.filter((t) => t.res.ok))
    console.log(`label width trusted (outer): coverage ${(c.cov * 100).toFixed(1)}% (n=${c.n}), floor@8ft median ${(c.farMed / INCH).toFixed(3)} in`)
    expect(c.n).toBeGreaterThan(0)
  }, 600_000)
})
