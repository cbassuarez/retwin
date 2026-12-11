// The 3D twin overlay must draw each point where the solver projects it: same pose, same K.
import { describe, expect, it } from 'vitest'
import { project, type Intrinsics } from './camera'
import { glPixel } from './glcam'
import type { Vec3 } from './linalg'
import { lookAt } from '../test/lookAt'

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('three.js overlay camera', () => {
  it('lands on the solver projection to 1e-6 px for random cameras, points and off-centre K', () => {
    const r = rng(7)
    let worst = 0, n = 0
    for (let i = 0; i < 200; i++) {
      const K: Intrinsics = { fx: 700 + 300 * r(), fy: 700 + 300 * r(), cx: 480 + 20 * (r() - 0.5), cy: 270 + 20 * (r() - 0.5), k1: 0, k2: 0, width: 960, height: 540 }
      const eye: Vec3 = [4 * (r() - 0.5), 2 * (r() - 0.5), 1.5 + 3 * r()]
      const pose = lookAt(eye, [0.5 * (r() - 0.5), 0.5 * (r() - 0.5), 0])
      for (let j = 0; j < 20; j++) {
        const X: Vec3 = [2 * (r() - 0.5), 2 * (r() - 0.5), 0.6 * (r() - 0.5)]
        const a = project(K, pose, X), b = glPixel(K, pose, X)
        if (!a) { expect(b).toBeNull(); continue }
        expect(b).not.toBeNull()
        worst = Math.max(worst, Math.hypot(a[0] - b![0], a[1] - b![1]))
        n++
      }
    }
    expect(n).toBeGreaterThan(3000)
    expect(worst).toBeLessThan(1e-6)
  })
})
