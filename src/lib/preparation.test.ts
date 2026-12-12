import { describe, expect, it } from 'vitest'
import { lineLength } from './layout'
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
