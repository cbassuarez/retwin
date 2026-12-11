import { describe, expect, it } from 'vitest'
import { hfovDeg, intrinsicsFromHfov } from './camera'

describe('intrinsics are orientation-proof', () => {
  it('portrait and landscape frames of one camera share a focal length', () => {
    const land = intrinsicsFromHfov(960, 540, 66)
    const port = intrinsicsFromHfov(540, 960, 66)
    expect(port.fx).toBeCloseTo(land.fx, 9)
    expect(port.cx).toBe(270)
    expect(port.cy).toBe(480)
  })
  it('the narrow side of a portrait frame sees the narrow field of view', () => {
    const port = intrinsicsFromHfov(540, 960, 66)
    const narrow = (2 * Math.atan(port.width / 2 / port.fx) * 180) / Math.PI
    // 16:9 sensor, 66° across the long side: about 39.6° across the short side.
    expect(narrow).toBeCloseTo((2 * Math.atan(Math.tan((33 * Math.PI) / 180) * (9 / 16)) * 180) / Math.PI, 6)
  })
  it('hfovDeg inverts intrinsicsFromHfov in both orientations', () => {
    expect(hfovDeg(intrinsicsFromHfov(960, 540, 66))).toBeCloseTo(66, 9)
    expect(hfovDeg(intrinsicsFromHfov(540, 960, 66))).toBeCloseTo(66, 9)
  })
})
