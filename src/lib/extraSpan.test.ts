import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { describe, expect, it } from 'vitest'
import { exampleRoomObj } from './exampleRoom'
import { extraSpans } from './extraSpan'
import type { Vec3 } from './linalg'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare } from './preparation'
import { scaleSection } from './scaleSection'
import { suggestTriangle, type Landmark, type Triangle } from './sourceDimensions'
import { validSourceScale, type SourceScale } from './sourceScale'

const [a,b,c,d]: Landmark[] = [[0,0],[4,0],[0,3],[4,3]]
const factor = 1.02
const scale: SourceScale = {
  factor, cut: .0508, after: [a,b,c],
  before: { points: [a,b,c].map(([x,z]) => [x/factor,z/factor]) as Triangle, measured: [4,3,5] },
}
function section(lines: Landmark[][]) {
  const mesh = (k: number) => lines.map(line => line.map(([x,z]): Vec3 => [x/k,-1.2,z/k]))
  return { before: mesh(factor), after: mesh(1) }
}
const length = ([[x,z],[u,v]]: [Landmark,Landmark]) => Math.hypot(x-u,z-v)

describe('an additional distance after the scale is frozen', () => {
  it('prefers the two legs of the example return over the inaccessible diagonal', () => {
    const header = exampleRoomObj()
    const scene = new OBJLoader().parse(header)
    scene.scale.setScalar(factor)
    const [plan] = prepare(trianglesInFrame(scene), meshSamples(scene), { format: 'obj', header })
    const points = suggestTriangle(plan.contours)!
    const corrected = scaleSection(plan, .0508, { points, measured: [4,2.4,Math.hypot(4,2.4)] },
      m => trianglesInFrame(scene,m))!
    const options = extraSpans(plan.contours,corrected.contours,[],corrected.sourceScale)
    expect(length(options[0])).toBeCloseTo(.95,5)
    expect(length(options[1])).toBeCloseTo(.75,5)
    expect(options.some(pair => Math.abs(length(pair)-Math.hypot(.95,.75)) < 1e-5)).toBe(false)
    for (const pair of options.slice(0,2)) {
      for (const p of pair) expect(corrected.sourceScale.after).not.toContainEqual(p)
    }
    for (const pair of options) {
      expect(validSourceScale({ ...corrected.sourceScale, extra: { points: pair, measured: 1 } })).toBe(true)
    }
  })

  it('offers the other diagonal first in a rectangle, with one exact shared point', () => {
    for (const line of [[a,b,d,c,a], [d,b,a,c,d], [a,b,d,c]]) {
      const { before, after } = section([line])
      const options = extraSpans(before,after,[],scale)
      expect(options).toEqual([[d,a],[d,c],[d,b]])
      expect(options[0][1]).toBe(scale.after[0])
      // A large disagreement must not influence which distance is suggested.
      const previous = { ...scale, extra: { points: options[0], measured: 4.97 } }
      expect(extraSpans(before,after,[],previous)).toEqual(options)
    }
  })

  it('keeps the exact recut vertex and rejects lost correspondence or a changed loop', () => {
    const { before, after } = section([[a,b,d,c,a]])
    after[0][2][0] += .0004
    expect(extraSpans(before,after,[],scale)[0]).toEqual([[4.0004,3],a])
    after[0][2][0] += .0002
    expect(extraSpans(before,after,[],scale)).toEqual([])
    after[0][2][0] = 4
    after[0][4][0] += .0004
    expect(extraSpans(before,after,[],scale)).toEqual([])
    after[0].pop()
    expect(extraSpans(before,after,[],scale)).toEqual([])
    expect(extraSpans(before,[],[],scale)).toEqual([])
  })

  it('rejects a nearby duplicate in either full section even when hidden', () => {
    for (const which of ['before','after'] as const) {
      const model = section([[a,b,d,c,a], [[5,3],[5,4]]])
      const lines = model[which]
      lines[1][0] = [lines[0][2][0]+.0004,-1.2,lines[0][2][2]]
      expect(extraSpans(model.before,model.after,[1],scale)).toEqual([])
    }
  })

  it('rejects duplicate hits at the predicted point even if the recut shifts away', () => {
    const { before, after } = section([[a,b,d,c,a], [[4.0008,3],[5,3]]])
    after[0][2][0] -= .0004
    after[1][0][0] -= .0004
    expect(extraSpans(before,after,[1],scale)).toEqual([])
  })

  it('rejects chords through another wall, even one excluded from the tape', () => {
    for (const blocker of [[[2,1],[2,2]], [[2,1.5],[2,2]], [[1,.75],[2,1.5]]] as Landmark[][]) {
      const { before, after } = section([[a,b,d,c,a],blocker])
      expect(extraSpans(before,after,[1],scale)).toEqual([[d,c],[d,b]])
      expect(extraSpans(before,after,[0,1],scale)).toEqual([])
    }
  })

  it('rejects tiny returns, shallow bends, short checks and points too close to the triangle', () => {
    const { before, after } = section([[a,[2,.002],b,c,a], [[.08,0],[.08,.04]]])
    expect(extraSpans(before,after,[],scale)).toEqual([])
    const compact = section([[a,b,c,a], [[.08,0],[.2,.2],[.2,.5]]])
    const pairs = extraSpans(compact.before,compact.after,[],scale)
    expect(pairs.length).toBeGreaterThan(0)
    for (const pair of pairs) {
      expect(pair).not.toContainEqual([.08,0])
      expect(length(pair)).toBeGreaterThanOrEqual(.4)
    }
  })

  it('limits both endpoints to included runs even if the correction triangle remains visible', () => {
    const { before, after } = section([[a,b,c,a], [[1,1],[2,1]]])
    expect(extraSpans(before,after,[],scale)[0]).toEqual([[1,1],[2,1]])
    expect(extraSpans(before,after,[1],scale)).toEqual([])
    expect(extraSpans(before,after,[0],scale)).toEqual([[[1,1],[2,1]]])
  })

  it('limits choices on a dense outline without substituting points in the middle of a wall', () => {
    const dense = Array.from({length:20000},(_,i): Landmark => [10+i/100,0])
    const walls = Array.from({length:32},(_,i): Landmark[] => [[10,i+1],[12,i+1]])
    const { before, after } = section([[a,b,c,a],dense,...walls])
    const options = extraSpans(before,after,[],scale)
    expect(options).toHaveLength(8)
    for (const pair of options) expect(pair.every(([,z]) => z > 0)).toBe(true)
  })
})
