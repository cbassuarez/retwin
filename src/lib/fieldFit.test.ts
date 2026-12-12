import { describe, expect, it } from 'vitest'
import { lookAt } from '../test/lookAt'
import { intrinsicsFromHfov, pixelToPlane, project } from './camera'
import { KeyTracker, type KeyResult } from './keying'
import { v3, type Vec3 } from './linalg'
import { refinePose, type Observation } from './pose'
import { tagCorners, type KeyScene } from './scene'

function example() {
  const K = intrinsicsFromHfov(960, 540, 68)
  const trueCamera = { ...K, fx: K.fx * 1.004, fy: K.fy * 1.004, cy: K.cy + .4, k1: .004 }
  const pose = lookAt([.24, 0, 4.5], [0, -.9, 0])
  const centres: Vec3[] = [[-1.1, 0, 0], [1.1, 0, 0], [-.65, -1.5, 2.1], [.65, -1.5, 2.1]]
  const scene: KeyScene = { shapes: [], floorToCenter: 1.5, tags: centres.map((center, id) => ({
    id, center, plane: id < 2 ? 'wall' : 'floor', angle: 0, size: .15, status: 'surveyed', sigma: .0008,
  })) }
  const tracker = new KeyTracker(K, scene, { principalSigma: .0005, focalSigma: .003 })
  const obs: Observation[] = scene.tags.flatMap(t => tagCorners(t).map(X => ({
    kind: 'point' as const, X, u: project(trueCamera, pose, X)!, sigma: .25,
  })))
  const sol = refinePose(obs, K, pose)!
  const next = (): KeyResult => ({
    ok: true, sol, flags: [], consistency: 1, edges: [], usedGravity: false, flipRatio: Infinity,
    tags: scene.tags.map(t => ({
      id: t.id, status: t.status, known: true, rejected: false, residual: .1,
      corners: tagCorners(t).map(X => project(trueCamera, pose, X)!),
    })),
  })
  const targets: Vec3[] = []
  for (const x of [-1.4, -.35, .35, 1.12]) {
    for (const z of [0, .8, 1.6, 2.3]) targets.push([x, -1.5, z])
  }
  function miss(r: KeyResult) {
    const misses = targets.map(target => {
      const u = project(r.view?.K ?? K, r.view?.pose ?? r.sol!.pose, target)!
      const actual = pixelToPlane(trueCamera, pose, u, [0, 1, 0], target[1])!
      return v3.norm(v3.sub(actual, target))
    })
    return Math.hypot(...misses) / Math.sqrt(misses.length)
  }
  return { tracker, next, miss, K, sol }
}

describe('camera fit for a still field view', () => {
  it('reduces RMS error across a held-out floor grid without feeding the fit back into the tracker', () => {
    const { tracker, next, miss, K, sol } = example()
    const before = structuredClone({ K, sol })
    const observed: number[] = []
    for (let i = 1; i <= 12; i++) {
      const r = next()
      expect(tracker.settleField(r, false)).toBe(i)
      if (i < 3) expect(r.view).toBeUndefined()
      else {
        expect(r.view).toBeDefined()
        expect(miss(r)).toBeLessThan(miss(next()) * .75)
        observed.push(r.view!.K.fx)
      }
      if (i > 1) expect(tracker.prev?.pose.t[2]).toBeCloseTo(before.sol.pose.t[2], 10)
    }
    expect(Math.max(...observed) - Math.min(...observed)).toBeLessThan(1e-8)
    expect({ K, sol }).toEqual(before)
  })

  it('requires both planes, fresh clean frames and a stationary keyed camera', () => {
    const { tracker, next } = example()
    for (let i = 0; i < 4; i++) tracker.settleField(next(), false)
    const wall = next()
    wall.tags = wall.tags.slice(0,2)
    tracker.settleField(wall, false)
    expect(wall.view).toBeUndefined()
    const free = next()
    tracker.settleField(free, false, true)
    expect(free.view).toBeUndefined()
    const bad = next()
    bad.flags = ['moved tag']
    expect(tracker.settleField(bad, false)).toBe(0)
    expect(tracker.settleField(next(), false)).toBe(1)
    const moving = next()
    expect(tracker.settleField(moving, true)).toBe(1)
    expect(moving.view).toBeUndefined()
  })
})
