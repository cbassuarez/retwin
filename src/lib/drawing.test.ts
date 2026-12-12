import { describe, expect, it } from 'vitest'
import { distance, footprintBounds, pickPoint, fractionAt } from './drawing'
import { floorContours, sourceLevel } from './footprint'
import { fieldCopy, newSession, parseSession, serializeSession, setFloor, type LayoutLine } from './session'

const lines: LayoutLine[] = [
  { id: 'a', source: 'manual', plane: 'floor', label: 'east', pts: [[0,-2,0],[3,-2,0],[3,-2,4]] },
  { id: 'b', source: 'manual', plane: 'floor', label: 'west', pts: [[-1,-2,1],[-1,-2,1],[-1,-2,4]] },
  { id: 'c', source: 'manual', plane: 'wall', label: 'wall', pts: [[-6,1,0],[6,1,0]] },
]
describe('plan tools', () => {
  it('snaps to simple corners and the origin, keeping free taps distinct', () => {
    const a = pickPoint(lines, { x: .03, z: 0 }, .08, true)
    const b = pickPoint(lines, { x: 2.98, z: 3.99 }, .08, true)
    expect(a.snap).toBe('centre')
    expect(b.snap).toBe('corner')
    expect(distance(a, b)).toBe(5)
    expect(pickPoint(lines, { x: .8, z: 1 }, .08, true).snap).toBe('free')
  })
  it('projects onto segments without extending beyond their ends or picking hidden runs', () => {
    expect(pickPoint(lines, { x: -1.02, z: 2 }, .1)).toEqual({ x: -1, z: 2, line: 1, snap: 'line' })
    expect(pickPoint(lines, { x: -1, z: .5 }, .1).line).toBe(-1)
    expect(pickPoint(lines, { x: -1, z: 1 }, .1, false, [1]).line).toBe(-1)
    expect(footprintBounds(lines)).toMatchObject({ width: 4, depth: 4 })
    expect(footprintBounds([])).toBeNull()
    expect(footprintBounds([lines[1]])).toMatchObject({ width: 1, depth: 4 })
  })
  it('locates a tapped point by distance along a run in plan and elevation', () => {
    expect(fractionAt(lines[0].pts, [3,-2,1])).toBeCloseTo(4/7)
    expect(fractionAt(lines[1].pts, [-1,-2,2])).toBeCloseTo(1/3)
    expect(fractionAt([[0,0,0], [0,3,0]], [0,1,0])).toBeCloseTo(1/3)
    expect(fractionAt([[0,0,0], [0,0,0]], [1,0,0])).toBe(0)
  })
  it('recuts the original sloping wall at a measured level independently of shop height', () => {
    const s = newSession('rim')
    const fit = { center: [0,0,0] as [number,number,number], normal: [0,0,1] as [number,number,number], feature: 'rim', floorY: -1.5, rmsM: .002, coverageDeg: 340, points: 100 }
    const m = { id: 'a', name: 'Room', blobs: [], triangles: 1, visible: true, keyFit: fit, section: { sourceHeight: 1.6, cut: .1 } }
    s.features.twin.properties.scans.push(m)
    const pos = new Float32Array([0,-2,0, 2,-2,0, 0,0,2])
    const contours = floorContours(pos, sourceLevel(m, -2)!, -2, m.section.cut)
    expect(contours[0][0][2]).toBeCloseTo(.5)
    s.features.layout.properties.lines = [{ ...lines[0], pts: contours[0] }]
    setFloor(s, 1.8)
    const f = parseSession(serializeSession(fieldCopy(s))).features
    const scan = f.twin.properties.scans[0]
    expect(scan.section).toEqual(m.section)
    expect(scan.keyFit?.floorY).toBe(-1.5)
    expect(sourceLevel(scan, -1.8)).toBe(-1.6)
    expect(f.layout.properties.lines[0].pts[0][1]).toBe(-1.8)
    expect(f.layout.properties.lines[0].pts[0][2]).toBeCloseTo(.5)
    expect(sourceLevel({ keyFit: fit }, -1.8)).toBe(-1.5)
    expect(sourceLevel({ wallFit: { start: [0,0,0], end: [1,0,0], span: 1 } }, -1.8)).toBe(-1.8)
    m.section.sourceHeight = -1
    expect(() => parseSession(serializeSession(s))).toThrow()
  })
})
