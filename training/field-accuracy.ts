// Reproduce the controlled camera comparison in docs/reference-room.md.
// Supply the exported reference plan after the seed for the printed kit.
// Draw its actual corners and compare against the independent drawing.
import { readFileSync } from 'node:fs'
import { parseSession } from '../src/lib/session'
import { stableLock } from '../src/lib/fieldFrames'
import { greenCutoff } from '../src/lib/layout'
import { intrinsicsFromHfov, pixelToPlane, project } from '../src/lib/camera'
import { KeyTracker } from '../src/lib/keying'
import { m3, rng, v3, type Vec3 } from '../src/lib/linalg'
import { profileById } from '../src/lib/profiles'
import { renderScene, withNoise } from '../src/lib/render'
import { lookAt } from '../src/test/lookAt'

// Optional independent sequence for map and image noise, common to paired runs.
const noiseSeed = Number(process.argv[7] || 0)
const landscape = process.argv[4] === 'landscape'
const N = Number(process.argv[2] || 20), W = landscape ? 960 : 540, H = landscape ? 540 : 960
const frames = 6, K0 = intrinsicsFromHfov(W, H, 68)
const profile = profileById('rim'), Y = -profile.scene.floorToCenter, n: Vec3 = [0, 1, 0]
const xzIn = [[-54,96],[-54,0],[66,0],[66,64],[48,64],[48,96],[-37,62],[-37,46],[-21,46],[-21,62]]
const corners = xzIn.map(([x,z]) => [x*.0254, Y, z*.0254] as Vec3)
if (Math.abs(Y + 61*.0254) > 1e-8) throw Error('Requires shop height 61 in')
const file = process.argv[6]
function loadPlan(file: string) {
  const plan = parseSession(readFileSync(file, 'utf8'))
  const marks = plan.features.layout.properties.lines.flatMap(l => l.pts)
  return corners.map(p => {
    const q = marks.find(q => v3.norm(v3.sub(q,p)) < .0001)
    if (!q) throw Error('Use the unmodified reference room with a 2 in cut and 61 in destination height.')
    return q
  })
}
const targets = file ? loadPlan(file) : corners
type Hit = { view: number; corner: number; mm: number; bound: number }
type Run = { label: string, f: number, p: number, radial: number, tag: number, close?: boolean }
// Base and tight bracket the initial and minimum allowed camera uncertainties
// in session.ts and intrinsics.ts. Tight assumes the limit is achieved.
// f = relative focal sigma, p = principal sigma / long side, radial = k1 sigma.
// tag = floor tag centre error sigma (m). The shop height is exact.
const base = { f: .02, p: .004, radial: .005, tag: 0 }, tight = { f: .003, p: .0005, radial: .005, tag: 0 }
const cases: Run[] = [
  { label: 'initial', ...base },
  { label: 'tight', ...tight },
  { label: 'tight-close', ...tight, tag: .0008, close: true },
  { label: 'tight-close-coarse', ...tight, tag: .003, close: true },
  { label: 'spread', ...tight, tag: .0008 },
  { label: 'spread-coarse', ...tight, tag: .003 },
]
const quant = (a: number[], p: number) => a.length ? +a.slice().sort((x, y) => x - y)[Math.ceil(p * a.length) - 1].toFixed(2) : null
for (const c of cases.filter(c => !process.argv[3] || new RegExp(process.argv[3]).test(c.label))) {
  // Reset for common random numbers across scenarios.
  const g = rng(Number(process.argv[5]||8340))
  let graded = 0
  const hits: Hit[] = []
  for (let i = 0; i < N; i++) {
    const model = structuredClone(profile.scene)
    const eye: Vec3 = [g.range(-.72, .72), Y + g.range(1.25, 1.7), landscape ? g.range(4.4,4.85) : g.range(3.8, 4.65)]
    const truth = lookAt(eye, [g.range(-.08, .08), landscape ? g.range(Y+.12,Y+.24) : g.range(-.57, -.42), 0])
    const K = { ...K0, cx: K0.cx + c.p * Math.max(W,H) * g.gauss(), cy: K0.cy + c.p * Math.max(W,H) * g.gauss(), k1: c.radial * g.gauss() }
    const fe = 1 + c.f * g.gauss()
    const assumed = { ...K0, fx: K0.fx * fe, fy: K0.fy * fe }
    model.tags.forEach(t => { t.status = 'surveyed'; t.sigma = .0008 })
    const marks = c.label.startsWith('spread') ? [[-.85,.50],[.85,.50],[-.65,2.1],[.65,2.1]] : c.close ? [[-.30, 1.7], [.30, 1.7], [-.30, 2.22], [.30, 2.22]] : [[-.65, .88], [.65, .88], [-.65, 1.84], [.65, 1.84]]
    if (c.tag) for (const [j, [x, z]] of marks.entries()) {
      model.tags.push({ id: j + (file ? 10 : 2), plane: 'floor', center: [x, Y, z], size: .15, angle: 0, sigma: c.tag, status: 'surveyed' })
    }
    const map = structuredClone(model)
    const jitter = rng(noiseSeed + i + 99233)
    for (const tag of map.tags) {
      tag.center[0] += tag.sigma * jitter.gauss()
      tag.center[tag.plane === 'wall' ? 1 : 2] += tag.sigma * jitter.gauss()
    }
    const clean = renderScene(model, K, truth, { supersample: 2, noise: 0, seed: i * 7919 + 37 })
    // Mirror key.worker.ts and FieldStage.tsx for a still, keyed camera.
    const tracker = new KeyTracker(assumed, map, { focalSigma: c.f, principalSigma: c.p, k1Sigma: c.radial })
    let streak = 0, sol, settled = 0, view
    for (let j = 0; j < frames; j++) {
      const down = v3.normalize(v3.add(m3.mulVec(truth.R, [0, -1, 0]), [.006 * g.gauss(), .006 * g.gauss(), .006 * g.gauss()]))
      const r = tracker.process(withNoise(clean, 2.5, noiseSeed + i * 7919 + j + 1), down)
      settled = tracker.settleField(r, false)
      sol = r.sol
      view = r.view
      streak = r.ok && sol && !r.flags.length && r.consistency < 2 ? streak + 1 : 0
    }
    if (!sol || !stableLock(streak,settled)) continue
    graded++
    for (const [corner,p] of corners.entries()) {
      const u = project(view?.K ?? assumed, view?.pose ?? sol.pose, targets[corner])
      if (!u || u[0] < 0 || u[1] < 0 || u[0] >= W || u[1] >= H) continue
      const actual = pixelToPlane(K, truth, u, n, Y)
      if (!actual) continue
      const mm = v3.norm(v3.sub(actual, p)) * 1000
      const bound = tracker.errorAt(targets[corner], n, 0, view)!.r95 * 1000
      hits.push({view:i,corner,mm,bound})
    }
  }
  const limit = 1000*profile.tolerance.green
  function check(cutoff:number) {
    const accepted = hits.filter(h => h.bound <= cutoff)
    return { count:accepted.length, misses:accepted.filter(h=>h.mm>limit).length }
  }
  console.log(JSON.stringify({
    name:c.label, noiseSeed, printedKit:!!file, seed:Number(process.argv[5]||8340), N, W, H, graded,
    distinctCorners: new Set(hits.map(h=>h.corner)).size, visible:hits.length,
    mm:[quant(hits.map(h=>h.mm),.5),quant(hits.map(h=>h.mm),.95)],
    ...(process.env.RETWIN_DETAILS ? { observations:hits } : {}),
    previousGreen:check(limit), green:check(greenCutoff(limit)),
  }))
}
