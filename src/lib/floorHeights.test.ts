import { describe, expect, it } from 'vitest'
import { floorDifference, floorHeights, outlineOffsets } from './floorHeights'
import type { Vec3 } from './linalg'

function slab(left: number, right: number, y: number, front = 0, back = 2) {
  return [left,y,front, right,y,front, right,y,back, left,y,front, right,y,back, left,y,back]
}
const contours: Vec3[][] = [[[0,-1,0], [4,-1,0], [4,-1,2], [0,-1,2], [0,-1,0]]]
const section = (points: number[], floor = 0) => floorHeights({ pos: Float32Array.from(points), floor, contours })

describe('floor inspection before transfer', () => {
  it('finds a supported height change across a step, even on two large triangles', () => {
    const grid = section([...slab(0,2,-1.31), ...slab(2,4,-1.27)], -1.3)!
    expect(grid.squares).toHaveLength(32)
    const [a,b] = grid.pair.map(i => grid.squares[i])
    expect(a.height).toBeCloseTo(-.01, 6)
    expect(b.height).toBeCloseTo(.03, 6)
    expect(Math.hypot(a.col-b.col,a.row-b.row)).toBeGreaterThanOrEqual(2)
  })

  it('ignores scan holes, conflicting layers and elevated tables regardless of triangle count', () => {
    const left = slab(0,1,.02), right = slab(2,4,-.01)
    const patch = slab(3,4,.03)
    const grid = section([...left,...right,...patch,...patch,...slab(0,4,.8)])!
    expect(grid.squares).toHaveLength(16)
    expect(grid.squares.every(s => s.col < 2 || s.col === 4 || s.col === 5)).toBe(true)
    expect(section([...patch,...left,...right])?.squares).toEqual(grid.squares)
    expect(section([...left,...slab(0,1,-.03)])).toBeNull()
  })

  it('keeps gaps and mixed heights at the sample center blank', () => {
    const grid = section([...slab(0,1.25,0),...slab(1.25,2.24,.025),...slab(2.26,4,.025)])!
    expect(grid.squares.some(s => s.col === 2 || s.col === 4)).toBe(false)
    expect(section(slab(0,.5,0,0,.5))).toBeNull()
    expect(section([], NaN)).toBeNull()
    expect(section([0,1,2])).toBeNull()
  })

  it('uses a finer grid on narrow strips without accepting a short baseline', () => {
    const strip = [[[0,0,0],[3,0,0],[3,0,.18],[0,0,.18]]] as Vec3[][]
    const inspect = (width: number) => floorHeights({
      contours: strip, floor: 0, pos: Float32Array.from(slab(0,width,0,0,.18)),
    })
    // The coarse 500 mm cells only have one row of support.
    const grid = inspect(3)!
    expect(grid.size).toBe(.3)
    const [a,b] = grid.pair.map(i => grid.squares[i])
    expect(Math.hypot(a.col-b.col,a.row-b.row)*grid.size).toBeGreaterThanOrEqual(1)
    expect(inspect(.9)).toBeNull()
  })

  it('evaluates a tilted face at actual square centers without rotating the section', () => {
    const points = slab(0,4,0)
    for (let i=0; i<points.length; i+=3) points[i+1] = points[i] * .01
    const grid = section(points)!
    for (const s of grid.squares) expect(s.height).toBeCloseTo((s.col+.5)*grid.size*.01, 6)
    for (let i=0; i<points.length; i+=3) points[i+1] = points[i] - 2
    expect(section(points)).toBeNull()
  })

  it('compares two drops from the same line, preserving the sign and canceling the datum', () => {
    expect(floorDifference(-.0166,.02975,1,.9929)).toBeCloseTo(.03925)
    expect(floorDifference(.02975,-.0166,1.9929,2)).toBeCloseTo(.03925)
    expect(floorDifference(0,.03,1,.97)).toBeCloseTo(0)
    expect(floorDifference(0,.03,.97,1)).toBeCloseTo(.06)
    for (const bad of [NaN,Infinity,-.1,0]) expect(floorDifference(0,.03,bad,1)).toBeUndefined()
  })

  it('locates a selected point by the nearest drawn edges and leaves open directions blank', () => {
    expect(outlineOffsets(contours, 1, 1.5)).toEqual({ across: -1, along: .5 })
    expect(outlineOffsets([contours[0].slice(0,2)], 1, .25)).toEqual({ across: undefined, along: -.25 })
    expect(outlineOffsets([[[0,0,0],[3,0,3]]], 1, 2)).toEqual({ across: 1, along: -1 })
  })
})
