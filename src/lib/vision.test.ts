import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, project } from './camera'
import { lookAt } from '../test/lookAt'
import { renderScene } from './render'
import { tagCorners, type KeyScene } from './scene'
import { detectTags } from './vision'


const scene: KeyScene = {
  floorToCenter: 1.2,
  shapes: [],
  tags: [
    { id: 3, size: 0.15, plane: 'wall', center: [0.0, 0.0, 0], angle: 0, status: 'surveyed', sigma: 0 },
    { id: 17, size: 0.15, plane: 'wall', center: [0.35, 0.05, 0], angle: 0.4, status: 'surveyed', sigma: 0 },
  ],
}

describe('tag detection', () => {
  it('finds tags with correct ids, corner order and sub-pixel corners', () => {
    const K = intrinsicsFromHfov(960, 540, 68)
    const pose = lookAt([0.3, 0.15, 1.1], [0.15, 0, 0])
    const frame = renderScene(scene, K, pose, { supersample: 3, noise: 1.5, seed: 5 })
    const found = detectTags(frame.data, frame.width, frame.height)
    const ids = found.map((f) => f.id).sort((a, b) => a - b)
    expect(ids).toEqual([3, 17])
    for (const f of found) {
      const tag = scene.tags.find((t) => t.id === f.id)!
      const truth = tagCorners(tag).map((X) => project(K, pose, X)!)
      const err = f.corners.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))
      console.log(f.id, err.map((e) => e.toFixed(3)).join(" "), f.refined)
      expect(Math.max(...err)).toBeLessThan(0.35)
      expect(f.refined).toBe(true)
    }
  })
})
