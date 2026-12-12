import { expect, test } from 'vitest'
import { TAG_CELLS, tagSvg } from './tags'

test.each([50, 100, 120, 145.8, 150, 180])('a %i mm tag fits 10 mm margins on Letter and A4', (size) => {
  const svg = tagSvg(0, size)
  const [,w,h,vw,vh] = svg.match(/width="([.\d]+)mm" height="([.\d]+)mm" viewBox="0 0 ([.\d]+) ([.\d]+)"/)!
  expect(+w).toBeLessThan(190)
  expect(+h).toBeLessThan(259.4)
  expect([+vw, +vh]).toEqual([+w, +h])
  const [,left,top,width,height] = svg.match(/<rect x="([.\d]+)" y="([.\d]+)" width="([.\d]+)" height="([.\d]+)" fill="#000"/)!
  expect([+width,+height]).toEqual([size,size])
  expect(+left * 2 + size).toBeCloseTo(+w)
  expect(+top).toBeGreaterThanOrEqual(size / TAG_CELLS)
  expect(svg).toContain('<rect width="100" height="2"')
})

test('inches change the printed captions without moving any marker cells or the scale bar', () => {
  const metric = tagSvg(12, 150, { units: 'mm' })
  const imperial = tagSvg(12, 150, { units: 'in' })
  expect(metric).toContain('retwin tag 12 · 150 mm · top ↑')
  expect(metric).toContain('Check bar · 100 mm.')
  expect(imperial).toContain('retwin tag 12 · 5.906 in · top ↑')
  expect(imperial).toContain('Check bar · 3.937 in.')
  expect(imperial.replace('5.906 in', '150 mm').replace('3.937 in', '100 mm')).toBe(metric)
})
