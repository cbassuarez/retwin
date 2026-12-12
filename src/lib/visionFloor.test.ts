import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, project } from './camera'
import { lookAt } from '../test/lookAt'
import { renderScene } from './render'
import { tagCorners, type KeyScene } from './scene'
import { tagBits } from './tags'
import { detectTags } from './vision'

describe('foreshortened floor tags', () => {
  it('recovers the printed kit near the wall with the printed corner order', () => {
    // About 12 pixels cover all eight cells on the short side.
    const scene: KeyScene = {
      floorToCenter: 1.5494,
      shapes: [],
      tags: [-.85, .85].map((x, i) => ({
        id: 10 + i, size: .15, plane: 'floor', center: [x, -1.5494, .5],
        angle: 0, status: 'surveyed', sigma: .0008,
      })),
    }
    const K = intrinsicsFromHfov(540, 960, 68)
    const pose = lookAt([-.20, -.003, 4.132], [-.023, -.535, 0])
    const frame = renderScene(scene, K, pose, { supersample: 2, noise: 2.5, seed: 43 })
    const found = detectTags(frame.data, frame.width, frame.height)
    expect(found.map(t => t.id).sort()).toEqual([10, 11])
    for (const f of found) {
      const tag = scene.tags.find(t => t.id === f.id)!
      expect(f.refined).toBe(true)
      tagCorners(tag).forEach((X, i) => {
        const [u,v] = project(K, pose, X)!
        expect(Math.hypot(f.corners[i][0] - u, f.corners[i][1] - v)).toBeLessThan(.6)
      })
    }
  })

  it('rejects a near match and a plain dark border at the same resolution', () => {
    const bytes = new Uint8ClampedArray(160 * 96 * 4).fill(255)
    const bits = tagBits(10)
    bits[2][3] ^= 1
    bits[4][1] ^= 1
    for (let y = 0; y < 16; y++) for (let x = 0; x < 24; x++) {
      const i = Math.floor(y / 2), j = Math.floor(x / 3)
      const border = i === 0 || j === 0 || i === 7 || j === 7
      const p = ((y + 30) * 160 + x + 15) * 4
      if (border || !bits[i - 1][j - 1]) bytes.fill(5, p, p + 3)
      if (border) bytes.fill(5, p + 240, p + 243)
    }
    expect(detectTags(bytes, 160, 96)).toEqual([])
  })
})
