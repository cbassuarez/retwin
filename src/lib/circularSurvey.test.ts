// Hold the camera and shop geometry fixed. Let the phone learn the entire tag map
// from printed markers whose positions differ from the startup diagram.
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project } from './camera'
import { measuredCenter } from './tagCenter'
import { stableLock } from './fieldFrames'
import { KeyTracker } from './keying'
import { greenCutoff } from './layout'
import { m3, rng, v3, type Vec3 } from './linalg'
import { profileById } from './profiles'
import { renderScene, withNoise } from './render'
import type { TagPlacement } from './scene'
import { lookAt } from '../test/lookAt'

function walk(sign: number, seed: number) {
  const { scene, tolerance } = profileById('rim')
  const map = structuredClone(scene)
  const y = -scene.floorToCenter
  const wall = map.tags.map((t, i) => ({
    ...t, angle: i ? -0.014 : 0.023,
    center: v3.add(t.center, v3.scale(i ? [0.012, -0.016, 0] : [0.019, 0.011, 0], sign)),
  }))
  const floor = [[-.68, .45], [.68, .45], [-.68, 1.18], [.68, 1.18]].map(([x, z], i): TagPlacement => ({
    id: i + 10, size: .15, plane: 'floor', center: [x, y, z], angle: i % 2 ? -.06 : .14, status: 'surveyed', sigma: 0,
  }))
  const world = { ...scene, tags: [...wall, ...floor] }
  const K = intrinsicsFromHfov(960, 720, 68)
  const tracker = new KeyTracker(K, map, { focalSigma: .005, principalSigma: .001 })
  let g = rng(seed)
  function image(yaw: number, distance: number, target: Vec3, height: number) {
    const eye: Vec3 = [distance * Math.sin(yaw), height, distance * Math.cos(yaw)]
    const pose = lookAt(eye, target, [0, -1, 0])
    const clean = renderScene(world, K, pose, { supersample: 1, noise: 0 })
    const observe = (gravity = true) => {
      const frame = withNoise(clean, 2.5, Math.round(g.range(1, 100000)))
      const down = v3.normalize(v3.add(m3.mulVec(pose.R, [0, -1, 0]), [.003 * g.gauss(), .003 * g.gauss(), .003 * g.gauss()]))
      return tracker.process(frame, gravity ? down : undefined)
    }
    return { pose, observe }
  }

  // FieldStage checks the sign of the motion sensor over the first five solves.
  for (let i = 0; i < 36; i++) {
    const r = (i < 17
      ? image(-.38 + .76 * i / 19, 3.55, [0, -.02, 0], .15)
      : image(.38 - .76 * (i - 17) / 18, 3.05, [0, -.94, .3], .15)
    ).observe(i >= 5)
    if (i === 5) {
      expect(tracker.survey.get(0)?.centers).toHaveLength(1)
      const { pose, cov } = r.sol!
      const n = m3.col(pose.R, 2)
      let variance = 0
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) variance += n[j] * cov[j][k] * n[k]
      expect(variance).toBeGreaterThanOrEqual(tracker.cfg.gravitySigma ** 2 - 1e-12)
    }
    if (r.sol) tracker.settle(r.sol, true)
    // App.onSurveyed accepts the first ready estimate and sends the map back.
    for (const t of tracker.surveyReady()) {
      const k = map.tags.findIndex((a) => a.id === t.id)
      if (k < 0) map.tags.push(t)
      else if (map.tags[k].status !== 'surveyed') map.tags[k] = { ...t, size: map.tags[k].size }
      else continue
      tracker.setScene(map)
    }
  }
  const errors = (truth: TagPlacement[]) => truth.flatMap((t) => {
    const learned = map.tags.find((a) => a.id === t.id && a.status === 'surveyed')
    return learned ? [v3.norm(v3.sub(learned.center, t.center)) * 1000] : []
  })

  // Fresh poses and independent check marks, never the controls themselves.
  function checkMarks() {
    const mm: number[] = [], green: number[] = []
    for (const yaw of [-.28, 0, .28]) {
      tracker.reset()
      const { pose, observe } = image(yaw, 3.15, [0, -.91, .35], .25)
      let streak = 0, settled = 0, view
      for (let j = 0; j < 6; j++) {
        const r = observe()
        settled = tracker.settleField(r, false)
        view = r.view
        streak = r.ok && !r.flags.length && r.consistency < 2 ? streak + 1 : 0
      }
      if (!stableLock(streak, settled) || !tracker.prev) continue
      for (const [x, z] of [[-.95, .65], [.1, .85], [1.15, .85], [.15, 1.55], [-1.15, 1.4], [.8, 1.4]]) {
        const p: Vec3 = [x, y, z]
        const u = project(view?.K ?? K, view?.pose ?? tracker.prev.pose, p)
        if (!u || u[0] < 0 || u[0] >= K.width || u[1] < 0 || u[1] >= K.height) continue
        const physical = pixelToPlane(K, pose, u, [0, 1, 0], y)!
        const miss = v3.norm(v3.sub(p, physical)) * 1000
        mm.push(miss)
        if (tracker.errorAt(p, [0, 1, 0], 0, view)!.r95 <= greenCutoff(tolerance.green)) green.push(miss)
      }
    }
    return { mm, green }
  }
  // Repeat identical poses and noise for independently measured centres.
  // Retain the angles from the walk. Neither pass uses the check marks.
  g = rng(seed + 1024)
  const auto = checkMarks()
  const learned = { wall: errors(wall), floor: errors(floor) }
  const tape = rng(seed + 2048)
  map.tags = map.tags.map(t => {
    if (t.status !== 'surveyed') return t
    const truth = world.tags.find(a => a.id === t.id)!
    const x = truth.center[0] + .001 * tape.gauss()
    const second = truth.center[t.plane === 'wall' ? 1 : 2] + .001 * tape.gauss()
    const result = measuredCenter(t, -y, {
      horizontal: Math.abs(x), left: x < 0, verticalOrDepth: Math.abs(second), below: second < 0, sigma: .0015,
    })
    if (!result.ok) throw Error(result.issue)
    return result.tag
  })
  tracker.setScene(map)
  g = rng(seed + 1024)
  return { ...learned, auto, measured: checkMarks() }
}

describe('circular key survey with gravity', () => {
  it.each([[1, 82], [-1, 410]])('learns the printed centres despite sign %i of the placement error, seed %i', (sign, seed) => {
    const { wall, floor, auto, measured } = walk(sign, seed)
    console.log(JSON.stringify({ wall, floor, auto, measured }))
    expect(wall).toHaveLength(2)
    expect(floor.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...wall)).toBeLessThan(4)
    expect(Math.max(...floor)).toBeLessThan(6.35)
    for (const reading of [auto, measured]) {
      expect(reading.mm.length).toBeGreaterThanOrEqual(10)
      expect(Math.max(...reading.mm)).toBeLessThan(6.35)
    }
    expect(measured.green.length).toBeGreaterThan(0)
  }, 240000)
})
