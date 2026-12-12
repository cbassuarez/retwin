import { describe, expect, it } from 'vitest'
import type { TagPlacement } from './scene'
import { MAX_CENTER_SHIFT, MIN_CENTER_SIGMA, measuredCenter, unsignedDistance, type CenterReading } from './tagCenter'

const floor: TagPlacement = {
  id: 10, status: 'surveyed', angle: .4, sigma: .004, plane: 'floor',
  center: [-.849, -1.55, .501], size: .15, measuredSize: .1502, measuredSizeSigma: .0003,
}
const wall: TagPlacement = { ...floor, id: 1, plane: 'wall', center: [.49, -.291, 0] }
const input: CenterReading = { horizontal: .85, left: true, verticalOrDepth: .5, below: false, sigma: .002 }

describe('independent tag centres', () => {
  it('updates floor X/Z at the shop height and preserves the survey angle and size', () => {
    const result = measuredCenter(floor, 1.55, input)
    if (!result.ok) throw Error(result.issue)
    expect(result.tag).toEqual({ ...floor, center: [-.85, -1.55, .5], sigma: .002, centerSource: 'manual' })
    expect(result.shift).toBeCloseTo(Math.SQRT2 * .001)
    expect(floor.center).toEqual([-.849, -1.55, .501])
    expect(floor.centerSource).toBeUndefined()
  })

  it('applies signed offsets right and below on the wall without moving off-plane', () => {
    const result = measuredCenter(wall, 1.55, { ...input, left: false, horizontal: .5, verticalOrDepth: .3, below: true })
    expect(result).toMatchObject({ ok: true, tag: { center: [.5, -.3, 0], angle: .4, centerSource: 'manual' } })
  })

  it('rejects seeds, incorrect directions, metric/inch mixups, large changes and uncertain readings', () => {
    expect(measuredCenter({ ...floor, status: 'approx' }, 1.55, input)).toEqual({ ok: false, issue: 'survey' })
    for (const change of [
      { left: false }, { horizontal: .85 * 25.4 }, { horizontal: .85 / 25.4 },
      { horizontal: .849 + MAX_CENTER_SHIFT + .001 }, { verticalOrDepth: -.5 },
      { horizontal: NaN }, { verticalOrDepth: Infinity }, { sigma: NaN }, { sigma: MIN_CENTER_SIGMA - 1e-6 },
    ]) expect(measuredCenter(floor, 1.55, { ...input, ...change }).ok).toBe(false)
    expect(measuredCenter(floor, 1.55, { ...input, sigma: MIN_CENTER_SIGMA }).ok).toBe(true)
  })

  it('rejects a rotated square crossing the wall', () => {
    const near: TagPlacement = { ...floor, center: [-.85, -1.55, .11] }
    expect(measuredCenter(near, 1.55, { ...input, verticalOrDepth: .09 })).toEqual({ ok: false, issue: 'surface' })
  })

  it('keeps explicit zero and decimal values but rejects partial, signed and compound inputs', () => {
    expect(unsignedDistance('0')).toBe(0)
    expect(unsignedDistance(' .125 ')).toBe(.125)
    for (const text of ['', ' ', '-', '+2', '-2', '1,500', '2e2', '1/8', '1.2.3', '6 mm', '3.']) {
      expect(unsignedDistance(text)).toBeNaN()
    }
  })
})
