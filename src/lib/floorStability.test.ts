import { describe, expect, it } from 'vitest'
import { floorFromTriangles, floorLevel } from './twinfit'

type Patch = [height: number, area: number, up?: number]

function estimate(rows: Patch[], origin = 0, minArea?: number) {
  const points = rows.flatMap(([h]) => [0, h + origin, 0])
  const normals = rows.flatMap(([, , up = 1]) => [0, up, 0])
  const result = floorLevel(points, normals, rows.map(([, a]) => a), { below: origin - .3, minArea })
  return result && { y: result.y - origin, area: result.area }
}

function ramp(start: number, end: number, strips = 1, depth = 1) {
  const points: number[] = []
  const point = (i: number, z: number) => [i / strips, start + (end-start)*i/strips, z]
  for (let i = 0; i < strips; i++) {
    const a = point(i, 0), b = point(i+1, 0), c = point(i+1, depth), d = point(i, depth)
    points.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  return points
}

describe('floor elevation from scanned patches', () => {
  it('keeps the physical level and supporting area fixed through a change of origin', () => {
    // Uneven tessellation and a low fringe near the edge of the search band.
    const rows: Patch[] = [[-1.544, .05], [-1.528, .15], [-1.513, .4], [-1.5, .8], [-1.487, .4], [-1.472, .15]]
    for (const origin of [-2.037, -.001, 0, .001, .0045, .008, .023, 5.604, 100.001]) {
      const floor = estimate(rows, origin)!
      expect(floor.y).toBeCloseTo(-1.5, 9)
      expect(floor.area).toBeCloseTo(1.9, 9)
    }
  })

  it('treats observations exactly on the 25 and 30 mm boundaries consistently after Float32 rounding', () => {
    for (const offset of [0, .0003, .001, .006, .013, .12]) {
      const patches = (gap: number, weights: number[]) => {
        const points = Float32Array.of(0, -1.5 + offset, 0, 0, -1.5 - gap + offset, 0)
        return floorLevel(points, [0, 1, 0, 0, 1, 0], weights)
      }
      expect(patches(.025, [.2, .2])?.area).toBeCloseTo(.4, 7)
      expect(patches(.02501, [.2, .2])).toBeNull()
      expect(patches(.03, [.5, .1])?.area).toBeCloseTo(.6, 7)
      expect(patches(.03001, [.5, .1])?.area).toBeCloseTo(.5, 7)
    }
  })

  it('resists small outliers and resolves separated levels by surface area, not triangle count', () => {
    const low: Patch[] = Array.from({ length: 500 }, () => [-1.8, .0006])
    const rows: Patch[] = [...low, [-1.6, .49], [-1.43, 1.2], [-.7, .5]]
    expect(estimate(rows)!.y).toBeCloseTo(-1.6, 9)
    expect(estimate(rows.reverse())!.y).toBeCloseTo(-1.6, 9)
    expect(estimate([...low, [-1.6, .47], [-1.43, 1.2]])!.y).toBeCloseTo(-1.43, 9)
  })

  it('uses area for refinement, accepts reversed winding and excludes steep and high surfaces', () => {
    const rows: Patch[] = [[-1.52, .1, -1], [-1.5, .4], [-1.3, .2], [-1.6, 4, .895], [-.2, 10]]
    expect(estimate(rows)!.y).toBeCloseTo(-1.504, 9)
    expect(estimate(rows)!.area).toBeCloseTo(.5, 9)
    expect(estimate(rows, 0, .51)).toBeNull()
  })

  it('withholds an estimate when the lowest competitive level has insufficient area', () => {
    expect(estimate([])).toBeNull()
    expect(estimate([[-1.65, .25], [-1.4, .55]])).toBeNull()
    expect(estimate([[-1.5, 0], [-1.5, -.2], [-1.5, .29]])).toBeNull()
    expect(estimate([[-1.5, Infinity], [-1.5, 1, NaN], [NaN, 1], [-Infinity, 1]])).toBeNull()
  })

  it('preserves the spread of the observed surface in the triangle import path', () => {
    const triangles = (offset: number) => new Float32Array([-.012, -.004, .004, .012].flatMap(h => {
      const y = h - 1.5 + offset
      return [0, y, 0, 1, y, 0, 0, y, 1]
    }))
    for (const offset of [0, .006, .021]) {
      const floor = floorFromTriangles(triangles(offset))!
      expect(floor.y - offset).toBeCloseTo(-1.5, 6)
      expect(floor.spread).toBeCloseTo(.024, 6)
    }
  })

  it('measures a shallow ramp continuously across coarse and fine triangulations', () => {
    for (const strips of [1, 7, 128]) {
      const mesh = Float32Array.from(ramp(-1.5, -1.484, strips))
      const original = mesh.slice()
      const floor = floorFromTriangles(mesh, { below: -1.2 })!
      expect(floor.y).toBeCloseTo(-1.492, 6)
      // With only two triangles their centroids differ by just 5.33 mm.
      expect(floor.spread).toBeCloseTo(.8 * .016, 7)
      expect(mesh).toEqual(original)
    }
  })

  it('clips both ends of the band even when all ramp centroids fall outside it', () => {
    const mesh = Float32Array.from([
      ...ramp(-1.5, -1.5),
      ...ramp(-1.44, -1.29, 1, .7),
      ...ramp(-1.56, -1.71, 1, .7),
    ])
    // Each slope contributes 40 mm of a 150 mm rise. Remove one
    // tenth of the combined surface area from each outer end.
    const perMeter = .7 * Math.hypot(1, .15) / .15
    const mass = 1 + 2 * .04 * perMeter
    const level = floorFromTriangles(mesh)!
    expect(level.y).toBe(-1.5)
    expect(level.area).toBe(1)
    expect(level.spread).toBeCloseTo(2 * (.1 - .1 * mass / perMeter), 6)
  })

  it('uses only the clipped area for support and handles three distinct vertex heights', () => {
    const triangle = Float32Array.of(0,-1.8,0, 2,-1.5,.5, 4,-1.2,0)
    // The middle ±100 mm contains 5/9 of this triangle. Its two
    // outer tails have a quadratic area distribution.
    const level = floorFromTriangles(triangle)!
    expect(level.spread).toBeCloseTo(2 * (.3 - Math.sqrt(.18 * (2/9 + .1 * 5/9))), 6)
    expect(floorFromTriangles(triangle, { minArea: .8 })).toEqual({ y: level.y, area: level.area })
  })

  it('keeps flat faces and discrete steps intact and ignores degenerate triangles', () => {
    const zero = [0,-1.6,0, 1,-1.6,0, 2,-1.6,0]
    const slab = ramp(-1.5, -1.5)
    expect(floorFromTriangles(Float32Array.from([...zero, ...slab]))?.spread).toBe(0)
    const step = Float32Array.from([...slab, ...ramp(-1.46, -1.46, 32), ...zero])
    expect(floorFromTriangles(step)?.spread).toBeCloseTo(.04, 7)
    expect(floorFromTriangles(Float32Array.from(zero))).toBeNull()
    expect(floorFromTriangles(new Float32Array())).toBeNull()
  })
})
