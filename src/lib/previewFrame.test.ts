import { expect, test } from 'vitest'
import { Vector3 } from 'three'
import { previewFrame } from './previewFrame'
import type { ScanMeta } from './session'

const fixture: Pick<ScanMeta, 'keyFit' | 'toKey'> = {
  toKey: [0, 0, -1, 3, 0, 1, 0, -1.5, 1, 0, 0, 1, 0, 0, 0, 1],
  keyFit: { floorY: -1.4, center: [-1, 1.5, 3], feature: 'rim', normal: [1, 0, 0], rmsM: .003, coverageDeg: 320, points: 80 },
}

test('the preview preserves horizontal orientation and separate shop and scan heights', () => {
  const { placement } = previewFrame(fixture, -1.75)
  expect(new Vector3(-1, 1.5, 3).applyMatrix4(placement).toArray()).toEqual([0, 1.4, 0])
  const floorPoint = new Vector3(1, .1, 4).applyMatrix4(placement)
  expect(floorPoint.x).toBe(-1)
  expect(floorPoint.y).toBeCloseTo(0)
  expect(floorPoint.z).toBe(2)
  expect(fixture.toKey![7]).toBe(-1.5)
})

test('a plumb measurement supersedes inferred height while wall alignment already uses the shop elevation', () => {
  const measured = previewFrame({ ...fixture, section: { sourceHeight: 1.48, cut: .0508 } }, -1.75)
  expect(new Vector3(-1, 1.5, 3).applyMatrix4(measured.placement).y).toBe(1.48)
  const wall = previewFrame({ toKey: fixture.toKey }, -1.5)
  expect(new Vector3(-1, 0, 3).applyMatrix4(wall.placement).y).toBe(0)
  expect(() => previewFrame({ toKey: [] }, -1.5)).toThrow('Unplaced scan')
})

test('a scaled wall in the raw preview frame stays on the floor at any destination height', () => {
  const meta: Pick<ScanMeta, 'wallFit' | 'toKey'> = {
    wallFit: { start:[0,1.998,0], end:[4,2.002,0], span:4 },
    toKey: [1.02,0,0,-2.04, 0,1.02,0,-3.24, 0,0,1.02,0, 0,0,0,1],
  }
  for (const shop of [-1.2, -1.8]) {
    const { placement, sourceFloor } = previewFrame(meta, shop)
    expect(sourceFloor).toBeCloseTo(-1.2)
    expect(new Vector3(2,2,0).applyMatrix4(placement).length()).toBeLessThan(1e-9)
    expect(new Vector3(4,2,0).applyMatrix4(placement).x).toBeCloseTo(2.04)
  }
})
