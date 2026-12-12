import { describe, expect, it } from 'vitest'
import { lineLength } from './layout'
import { floorProbe } from './cutSensitivity'
import { compareSources, comparisonNeedsReview } from './sourceReview'
import { prepare } from './preparation'
import { wallCandidates, wallInputs } from './walls'
import { surfaceInputs } from './surface'
import surfaceModel from './surface-model.json'
import model from './wall-model.json'
import { rank } from './rank'
import { newSession, setStock } from './session'
import { stockById } from './tape'

function shell(closed = false, floor = true, height = 2.7) {
  const pos: number[] = []
  function quad(a: number[], b: number[], c: number[], d: number[]) {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  const A = [-2, 0, 0],
    B = [2, 0, 0],
    C = [2, 0, 2],
    D = [-2, 0, 2]
  if (floor) quad(A, B, C, D)
  for (const [a, b] of [[A, B], [B, C], [D, A], ...(closed ? [[C, D]] : [])]) {
    quad(a, b, [b[0], height, b[2]], [a[0], height, a[2]])
  }
  return Float32Array.from(pos)
}
describe('automatic layout', () => {
  it('transfers a room towards the viewer and preserves its full section', () => {
    const [p] = prepare(shell())
    expect(p.wallFit?.span).toBeCloseTo(4)
    expect(p.contours).toHaveLength(1)
    expect(lineLength(p.contours[0])).toBeCloseTo(8)
    for (const [, y, z] of p.contours[0]) {
      expect(y).toBeCloseTo(-1.2192)
      expect(z).toBeGreaterThanOrEqual(-1e-6)
    }
  })
  it('keeps symmetric rooms and missing floors in review', () => {
    const choices = prepare(shell(true))
    expect(choices[0].warning).toContain('Several')
    expect(choices.length).toBeGreaterThan(1)
    expect(prepare(shell(false, false))[0].warning).toContain('floor')
  })
  it('checks a wall outline at the measured floor variation even with a search ceiling', () => {
    // A separate sloping panel moves 5 mm under the narrow probe, but
    // 18 mm when the two floor levels are taken into account.
    const room = (rise: number) => new Float32Array([
      ...shell(false, false),
      -2,0,0, 1,0,0, 1,0,2, -2,0,0, 1,0,2, -2,0,2,
      1,rise,0, 2,rise,0, 2,rise,2, 1,rise,0, 2,rise,2, 1,rise,2,
      -1,0,1, 1,0,1, 1,.2,1.2, -1,0,1, 1,.2,1.2, -1,.2,1.2,
    ])
    const [flat] = prepare(room(0))
    const [stepped] = prepare(room(.036))
    expect(stepped.contours).toEqual(flat.contours)
    expect(flat.source?.unstable).toEqual([])
    expect(stepped.wallFloorSpread).toBeCloseTo(.036, 6)
    expect(stepped.source?.unstable).toEqual([1])
    expect(comparisonNeedsReview(compareSources(flat, flat))).toBe(false)
    for (const result of [compareSources(flat, stepped), compareSources(stepped, flat)]) {
      expect(result.agreement).toBe(1)
      expect(comparisonNeedsReview(result)).toBe(true)
    }
    expect(floorProbe(stepped, { cut: .0508 }).delta).toBeCloseTo(.018, 6)
    const scaled = { ...stepped, toKey: stepped.toKey.map((v,i) => i < 12 ? v * 1.04 : v) }
    expect(floorProbe(scaled, { cut: .06 }).delta).toEqual(.019)
  })
  it('does not register low furniture, empty scans or invalid geometry', () => {
    expect(prepare(shell(false, true, 0.75))).toEqual([])
    expect(() => prepare(new Float32Array())).toThrow()
    const bad = shell()
    bad[1] = NaN
    expect(() => prepare(bad)).toThrow()
  })
  it('keeps training inputs aligned with inference and candidate order independent', () => {
    expect(surfaceInputs).toEqual(surfaceModel.inputs)
    expect(wallInputs).toEqual(model.inputs)
    const walls = wallCandidates(shell()).walls
    expect(rank(model, walls)[0]).toEqual(rank(model, walls.reverse())[0])
  })
  it('uses the same material, width and colour in the field and picker', () => {
    const s = newSession('wall'),
      stock = stockById('gaffer-black-24')
    setStock(s, stock)
    expect(s.features.site.properties.tapeWidth).toBe(stock.width)
    expect(s.features.key.properties.scene.shapes[0]).toMatchObject({ tapeWidth: stock.width, color: stock.color })
  })
})
