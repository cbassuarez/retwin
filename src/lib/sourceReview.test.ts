import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { meshSamples, trianglesInFrame } from './loaders'
import type { Vec3 } from './linalg'
import { prepare, type Placement } from './preparation'
import { compareSources, comparisonNeedsReview, groupReferences, limit, sameFootprint } from './sourceReview'
import { normalizeSourceFiles, unitlessOBJ } from './sourceFile'
import { referenceAudit } from './reference'
import { reviewGeometry } from './sourceGeometry'

function plan(contours: Vec3[][] = [[[-1, 0, 0], [1, 0, 0]]]): Placement {
  return {
    contours, wallFit: { start: [-1, 0, 0], end: [1, 0, 0], span: 2 },
    toKey: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    source: { alternatives: [], group: 0, unstable: [], secondary: [], runs: [], contactRuns: [], floorMissing: false, unitless: false }
  }
}

describe('questions about physical differences only', () => {
  it('suppresses all three equivalent references, reconstructs the independent CAD taper base and keeps the measured slice', async () => {
    const input = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(input).buffer, '')
    const choices = prepare(trianglesInFrame(scene), meshSamples(scene))
    expect(choices).toHaveLength(3)
    for (const choice of choices) {
      expect(choice.source).toMatchObject({ group: 0, alternatives: [], floorMissing: false, unstable: [], secondary: [1], contactRuns: [1] })
    }
    const [p] = choices
    expect(p.source?.rimSupport).toEqual(new Array(72).fill(true))
    expect(referenceAudit(p, .0508)!.worst).toBeLessThan(.0001)
    expect(p.source?.runs.map(r => r.kind)).toEqual(['structure', 'secondary'])
    const [walls, base] = p.source!.contact!
    expect(walls).toEqual(p.contours[0])
    const span = (line: Vec3[], axis: number) => Math.max(...line.map(p => p[axis])) - Math.min(...line.map(p => p[axis]))
    for (const axis of [0, 2]) {
      expect(span(p.contours[1], axis)).toBeCloseTo(16 * .0254, 5)
      expect(span(base, axis)).toBeCloseTo(20 * .0254, 5)
    }
    expect(base[0]).toEqual(base[base.length - 1])
  })
  it('accepts proper frame rotations and translations, rejects reflections, changed length, gaps and an added duplicate', () => {
    const a = plan(), b = plan([[[3, 0, 3], [3, 0, 5]]])
    b.toKey = [0, 0, -1, 3, 0, 1, 0, 0, 1, 0, 0, 4, 0, 0, 0, 1]
    expect(sameFootprint(a, b)).toBe(true)
    b.toKey[2] = 1
    expect(sameFootprint(a, b)).toBe(false)
    expect(sameFootprint(a, plan([[[-1.01, 0, 0], [1, 0, 0]]]))).toBe(false)
    expect(sameFootprint(a, plan([[[-1, 0, 0], [0, 0, .015], [1, 0, 0]]]))).toBe(false)
    expect(sameFootprint(a, plan([[[-1, 0, 0], [0, 0, 0]], [[.003, 0, 0], [1, 0, 0]]]))).toBe(false)
    expect(sameFootprint(a, plan([...a.contours, ...a.contours]))).toBe(false)
  })
  it('does not chain small pairwise movements into a silent large displacement', () => {
    const choices = [0, .005, .01].map(z => plan([[[-1, 0, z], [1, 0, z]]]))
    groupReferences(choices)
    expect(choices.map(p => p.source?.group)).toEqual([0, 0, 1])
    expect(choices.map(p => p.source?.alternatives)).toEqual([[2], [2], [0]])
  })
  it('reports disagreement against another observation without re-fitting it to the first', () => {
    const a = plan(), b = plan([[[-1, 0, .02], [1, 0, .02]]])
    expect(compareSources(a, a)).toMatchObject({ aligned: true, agreement: 1, different: [], other: [] })
    expect(compareSources(a, b)).toMatchObject({ aligned: true, agreement: 0, different: [0], other: [0] })
    expect(compareSources(a, plan([[[2, 0, 0], [4, 0, 0]]])).aligned).toBe(false)
    expect(compareSources(a, { ...b, wallFit: undefined }).aligned).toBe(false)
    b.source!.unitless = true
    expect(compareSources(a, b).aligned).toBe(false)
  })
  it('marks missing wall evidence by segment, keeps the short return and stops at a break before a floating shelf', () => {
    const p = plan([[[0, 0, 0], [1, 0, 0], [1, 0, .17]]])
    const wall = (y: number, h: number) => [0, y, 0, 1, y, 0, 1, h, 0, 0, y, 0, 1, h, 0, 0, h, 0]
    const triangles = Float32Array.from([...wall(0, .15), ...wall(.21, 1.9)])
    const s = reviewGeometry(triangles, p, 0, false, false)
    expect(s.runs[0].segments).toEqual([1])
    expect(s.runs[0].support).toBeLessThan(.21)
    expect(s.unstable).toEqual([0])
    expect(s.secondary).toEqual([])
    expect(s.contact).toBeUndefined()
    expect(p.contours[0]).toHaveLength(3)
  })
  it('isolates a short unsupported interval without clearing the run warning', () => {
    const wall = (x:number,u:number) => [x,0,0,u,0,0,u,1,0, x,0,0,u,1,0,x,1,0]
    const pos = Float32Array.from([...wall(-1,-.1), ...wall(.1,1)])
    const s = reviewGeometry(pos,plan(),0,false,false,.0324)
    expect(s.unstable).toEqual([0])
    expect(s.runs[0].segments).toEqual([0])
    const [[edge,start,end]] = s.runs[0].gaps!
    expect(edge).toBe(0)
    expect(start).toBeCloseTo(.45,2)
    expect(end).toBeCloseTo(.55,2)
    expect(end-start).toBeCloseTo(1-s.runs[0].stable)
  })
  it('leaves unsupported angular sectors open', () => {
    const p = plan()
    const pos = Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 0])
    p.keyFit = { feature: 'rim', center: [0, 0, 0], normal: [0, 0, 1], radius: 1, rmsM: 0, coverageDeg: 90, points: 3, floorY: -1, sideBalance: 1 }
    const s = reviewGeometry(pos, p, 0, false, false)
    expect(s.rimSupport?.filter(Boolean)).toHaveLength(2)
    expect(s.rimSupport?.[0]).toBe(true)
    expect(s.rimSupport?.[18]).toBe(true)
    expect(s.rimSupport?.[9]).toBe(false)
  })
})

describe('repeat scan diagnostics', () => {
  function room(depth: number) {
    const p = plan([[[-2, 0, depth], [-2, 0, 0], [2, 0, 0], [2, 0, depth]]])
    p.wallFit = { start: [-2, 0, 0], end: [2, 0, 0], span: 4 }
    return p
  }

  it('detects a 2% depth stretch in either order, even when the shorter scan has no missed samples', () => {
    const a = room(2.4), b = room(2.4 * 1.02)
    const ab = compareSources(a, b), ba = compareSources(b, a)
    expect(ab).toMatchObject({ aligned: true, different: [], other: [0] })
    expect(ba).toMatchObject({ aligned: true, different: [0], other: [] })
    for (const result of [ab, ba]) {
      expect(result.worstDistance).toBeCloseTo(.048, 9)
      expect(result.distanceCapped).toBe(false)
      expect(comparisonNeedsReview(result)).toBe(true)
    }
    expect(ab.agreement).toBe(ba.agreement)
    expect(comparisonNeedsReview(compareSources(b, b))).toBe(false)
    expect(comparisonNeedsReview()).toBe(false)
  })

  it('retains a short unmatched return even when agreement rounds to 100%', () => {
    const a = room(2.4), b = room(2.4)
    b.contours.push([[2, 0, 2.4], [1.988, 0, 2.4]])
    const result = compareSources(a, b)
    expect(result).toMatchObject({ aligned: true, different: [], other: [1], distanceCapped: false })
    expect(result.worstDistance).toBeCloseTo(.012, 9)
    expect(Math.round(100 * result.agreement)).toBe(100)
    expect(comparisonNeedsReview(result)).toBe(true)
  })

  it('reports a lower bound beyond the search radius without suppressing later missed runs', () => {
    const a = room(2.4), b = room(2.7)
    b.contours.push([[2, 0, 2.7], [1.95, 0, 2.7]])
    for (const [first, second] of [[a, b], [b, a]]) {
      const result = compareSources(first, second)
      expect(result).toMatchObject({ aligned: true, worstDistance: .1, distanceCapped: true })
      expect([...result.different, ...result.other]).toEqual([0, 1])
      expect(comparisonNeedsReview(result)).toBe(true)
    }
  })

  it('checks the interior of long edges, tolerates small gaps and rejects missing overlap', () => {
    const a = plan()
    const interrupted = plan([[[-1, 0, 0], [-.02, 0, 0]], [[.02, 0, 0], [1, 0, 0]]])
    const result = compareSources(a, interrupted)
    expect(result.worstDistance).toBeGreaterThan(.018)
    expect(result.worstDistance).toBeLessThanOrEqual(.02)
    expect(comparisonNeedsReview(result)).toBe(true)
    const close = compareSources(a, plan([[[-1, 0, .005], [1, 0, .005]]]))
    expect(close.worstDistance).toBeCloseTo(.005)
    expect(comparisonNeedsReview(close)).toBe(false)
    const unrelated = compareSources(a, plan([[[2, 0, 0], [4, 0, 0]]]))
    expect(unrelated.worstDistance).toBeUndefined()
    expect(comparisonNeedsReview(unrelated)).toBe(true)
  })

  it('reports a floor disagreement even when all horizontal edges coincide', () => {
    const a = room(2.4)
    a.wallFit = undefined
    a.keyFit = { feature: 'rim', center: [0, 0, 0], normal: [0, 0, 1], radius: 1, rmsM: 0, coverageDeg: 360, points: 100, floorY: -1.5 }
    const b = { ...a, keyFit: { ...a.keyFit, floorY: -1.524 } }
    const result = compareSources(a, b)
    expect(result).toMatchObject({ aligned: true, agreement: 1, different: [], other: [] })
    expect(result.worstDistance).toBeCloseTo(0, 9)
    expect(result.floorDifference).toBeCloseTo(.024, 9)
    expect(comparisonNeedsReview(result)).toBe(true)
    expect(comparisonNeedsReview({ ...result, floorDifference: limit })).toBe(false)
    b.keyFit.floorY = NaN
    expect(compareSources(a, b).aligned).toBe(false)
  })

  it('refuses invalid runs even alongside usable geometry', () => {
    const a = plan(), line = a.contours[0]
    const bad: Vec3[][][] = [[], [line, []], [line, [[0, 0, 0], [0, 1, 0]]], [line, [[NaN, 0, 0], [1, 0, 0]]]]
    for (const contours of bad) {
      const result = compareSources(a, plan(contours))
      expect(result.aligned).toBe(false)
      expect(result.worstDistance).toBeUndefined()
      expect(comparisonNeedsReview(result)).toBe(true)
    }
    expect(compareSources(a, { ...a, wallFit: { ...a.wallFit!, span: NaN } }).aligned).toBe(false)
  })
})

describe('local source orientation and units', () => {
  it('normalizes positions and normals consistently and only once, retaining materials and original bytes', async () => {
    const text = '# Units: millimeters\r\n# Up axis: Z\r\nmtllib material.mtl\r\nv 1000 -3000 2500 0.5 0.1 1\r\nvn 0 0 1\r\n'
    const obj = new File([text], 'hall.obj'), mtl = new File(['material'], 'material.mtl')
    const output = await normalizeSourceFiles([mtl, obj])
    const normalized = await output[1].text()
    expect(output[0]).toBe(mtl)
    expect(normalized).toContain('mtllib material.mtl')
    expect(normalized).toContain('v 1 2.5 3 0.5 0.1 1')
    expect(normalized).toContain('vn 0 1 0')
    expect(unitlessOBJ(normalized)).toBe(false)
    expect(await normalizeSourceFiles(output)).toBe(output)
    expect(await obj.text()).toBe(text)
  })
  it('does not silently choose a unit from model size, unsupported comments or conflicting declarations', async () => {
    expect(unitlessOBJ('v 0 0 0')).toBe(true)
    expect(unitlessOBJ('# Units: local')).toBe(true)
    expect(unitlessOBJ('# Units: metres')).toBe(false)
    expect(() => unitlessOBJ('# Units: mm\n# Units: m')).toThrow(/Conflicting/)
    const glb = [new File(['binary'], 'test.glb')]
    expect(await normalizeSourceFiles(glb)).toBe(glb)
  })
})
