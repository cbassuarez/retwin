import { readFileSync } from 'node:fs'
import { Matrix4 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { compareCuts, cutCoverage, floorProbe, recutSource } from './cutSensitivity'
import { floorContours, scaleByFace } from './footprint'
import type { Vec3 } from './linalg'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare } from './preparation'
import { INCH } from './profiles'

function line(x: number, z: number, length: number, height = 0): Vec3[] {
  return [[x, height, z], [x + length, height, z]]
}

describe('source cut sensitivity', () => {
  it('checks the finite segments at 6.35 mm in plan, weighting by length rather than line count', () => {
    const kept = [line(-.3, 0, 3), line(-.3, .2, 1)]
    const other = [line(-.3, .00635, 3, 10), line(-.3, .20636, 1)]
    const result = cutCoverage(kept, other)
    expect(result.retained).toBeCloseTo(.75)
    expect(result.lost).toBe(1)
    expect(cutCoverage([line(0, 0, 1)], [line(-.1, 0, .6)]).retained).toBeCloseTo(.505)
    expect(cutCoverage(kept, [])).toMatchObject({ runs: 0, lost: 2, retained: 0 })
  })

  it('covers a long diagonal crossing negative grid cells in either direction', () => {
    const diagonal: Vec3[] = [[-8.375, 4, -7.37], [3.58, 4, 12.2]]
    expect(cutCoverage([diagonal], [[...diagonal].reverse()]).retained).toBe(1)
  })

  it('uses the transformed wall foot even when the displayed floor is elsewhere', () => {
    const wallFit = { start: [0, 2, 0] as Vec3, end: [2, 2, 0] as Vec3, span: 2 }
    const toKey = [1,0,0,-1, 0,1,0,-3.3, 0,0,1,0, 0,0,0,1]
    const wall = { wallFit, toKey, contours: [line(0, 0, 2, -5)] }
    expect(floorProbe(wall, { cut: .02 }).floor).toBeCloseTo(-1.3)
  })

  it('cuts a tapered wall at its source midpoint independently of the shop floor', () => {
    // Both ends are within the wall alignment tolerance. The true seam lies halfway between them.
    const wallFit = { start: [0, 1.998, 0] as Vec3, end: [2, 2.002, 0] as Vec3, span: 2 }
    const toKey = [1,0,0,-1, 0,1,0,-3.2, 0,0,1,0, 0,0,0,1]
    const wall = { wallFit, toKey, contours: [] }
    const mesh = (frame: number[]) => {
      expect(frame).toEqual(toKey)
      return Float32Array.from([
        -1,-1.2,0, 1,-1.2,0, .8,-1,0,
        -1,-1.2,0, .8,-1,0, -.8,-1,0,
      ])
    }
    const section = (cut: number, shopY: number) => {
      const [points] = recutSource(wall, { cut }, shopY, mesh)
      expect(points.every(p => p[1] === shopY)).toBe(true)
      return points.map(p => p[0]).sort((a,b) => a-b)
    }
    expect(section(.05,-1.2)).toEqual(section(.05,-1.8))
    expect(section(.05,-1.8)[1]).toBeCloseTo(.95,6)
    expect(section(.08,-1.8)[1]).toBeCloseTo(.92,6)
  })

  it('re-cuts a scaled model, flags the taper, and honours omissions without altering the plan', async () => {
    const bytes = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    scene.scale.setScalar(1.02)
    const [choice] = prepare(trianglesInFrame(scene), meshSamples(scene))
    const frame = scaleByFace(choice.face!, 84 * INCH)
    const pos = trianglesInFrame(scene, frame.toKey)
    expect(pos).toEqual(trianglesInFrame(scene, new Matrix4().fromArray(frame.toKey).transpose()))
    const floor = frame.keyFit.floorY!, cut = 2 * INCH
    const contours = floorContours(pos, floor, -2, cut)
    const initial = structuredClone(contours)
    const probe = floorProbe({ ...frame, contours }, { cut })
    expect(probe.delta).toBe(.01)
    expect(probe.floor).toBeCloseTo(-60 * INCH)
    const input = { pos, ...probe, floor, contours, omit: [] }
    const both = compareCuts(input)
    expect(both.lower).toMatchObject({ lost: 1, runs: 2, changed: true })
    expect(both.higher.retained).toBeLessThan(1)
    const shell = compareCuts({ ...input, omit: [1] })
    expect(shell.lower).toEqual({ retained: 1, lost: 0, runs: 2, changed: false })
    expect(shell.higher).toEqual(shell.lower)
    expect(contours).toEqual(initial)
    const wide = { ...frame, keyFit: { ...frame.keyFit, floorSpread: .037 }, contours }
    expect(floorProbe(wide, { cut, sourceHeight: 1.5 })).toEqual({ cut, floor: -1.5, delta: .019 })
  })

  it('reports a new run even if every selected sample still has a match', () => {
    const pos = Float32Array.from([
      0,0,0, 1,0,0, 1,1,0, 0,0,0, 1,1,0, 0,1,0,
      0,.055,1, 1,.055,1, 1,1,1, 0,.055,1, 1,1,1, 0,1,1,
    ])
    const result = compareCuts({ pos, contours: [line(0, 0, 1)], omit: [], floor: 0, cut: .05, delta: .01 })
    expect(result.lower.changed).toBe(false)
    expect(result.higher).toEqual({ retained: 1, lost: 0, runs: 2, changed: true })
  })
})
