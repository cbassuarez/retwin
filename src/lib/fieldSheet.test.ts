import { expect, test } from 'vitest'
import { newSession, setFloor, setStock } from './session'
import { measuredStock } from './tape'
import { profileLines } from './layout'
import { profileById } from './profiles'
import { leaders, runSchedule } from './fieldSheet'

test('guide lengths, elevation and width follow saved settings including overrides', () => {
  const s = newSession('tutorial')
  const lines = profileLines(profileById('tutorial'))
  s.features.layout.properties.lines = lines
  setFloor(s, 1.4)
  setStock(s, measuredStock(41))
  lines[0].lane = { stockId: 'painters-blue-24', side: 'left' }
  const [level, plumb] = runSchedule(s)
  expect(level.width).toBeCloseTo(.024)
  expect(level.length).toBeCloseTo(24 * .0254)
  expect(plumb.width).toBeCloseTo(.041)
  expect(plumb.end[1]).toBe(-1.4)
})

test('closed guide midpoint follows the path and preserves scan line order', () => {
  const s = newSession('wall')
  s.features.layout.properties.lines = [{
    id: 'l', label: 'loop', source: 'manual', plane: 'floor',
    pts: [[0, -1, 0], [3, -1, 0], [3, -1, 2], [0, -1, 2], [0, -1, 0]],
  }]
  const [loop] = runSchedule(s)
  expect(loop).toMatchObject({ number: '01', closed: true, mid: [3, -1, 2], length: 10 })
})

test('numbered leaders fit all 24 tightly clustered runs without overlapping labels', () => {
  const pts = Array.from({ length: 24 }, (_, i) => ({ x: 50, y: 355, number: String(i) }))
  const labels = leaders(pts, 680, 360)
  expect(labels).toHaveLength(24)
  labels.forEach((a, i) => {
    expect(a.ty).toBeGreaterThan(10)
    expect(a.ty).toBeLessThan(350)
    for (const b of labels.slice(i + 1)) if (a.tx === b.tx) expect(Math.abs(a.ty - b.ty)).toBeGreaterThan(20)
  })
})
