import { expect, it } from 'vitest'
import { newSession, type ScanMeta } from '../lib/session'
import { scaleDisagreement, scaleNotice } from '../lib/sourceScale'
import { printedSpan } from './SourceSpanCaption'

function example() {
  const s = newSession('wall')
  const scan: ScanMeta = {
    id:'test', name:'Room', triangles:10, visible:true, blobs:[], section:{cut:.0508},
    reviewNote:scaleDisagreement,
    sourceScale:{
      factor:1.02, cut:.0508,
      before:{points:[[0,0],[4,0],[0,3]],measured:[4.08,3.06,5.1]},
      after:[[0,0],[4.08,0],[0,3.06]],
      extra:{points:[[4.08,3.06],[0,0]],measured:5.07},
    },
  }
  s.features.twin.properties.scans.push(scan)
  s.features.layout.properties.lines = [{
    id:'line', label:'Outline', source:'twin-section', plane:'floor', scanId:scan.id,
    pts:[[0,-1,0],[4.08,-1,0],[4.08,-1,3.06],[0,-1,3.06]],
  }]
  return { s, scan, line:s.features.layout.properties.lines[0] }
}

it('identifies the exact shared corner on the printed source check', () => {
  const { s } = example()
  const span = printedSpan(s)!
  expect(span.end).toBe('A')
  expect(span.difference).toBeCloseTo(.03)
  expect(span.points).toEqual([[4.08,3.06],[0,0]])
})

it('keeps historical measurements off an edited drawing or a different scan', () => {
  const { s, scan, line } = example()
  for (const section of [{cut:.06},{cut:.0508,contact:true},undefined]) {
    scan.section = section
    expect(printedSpan(s)).toBeUndefined()
  }
  scan.section = {cut:.0508}
  line.scanId = 'other'
  expect(printedSpan(s)).toBeUndefined()
  line.scanId = scan.id
  line.pts.pop()
  line.pts.pop()
  expect(printedSpan(s)).toBeUndefined()
  expect(scan.reviewNote).toBe(scaleDisagreement)
})

it('does not label unrelated or ambiguous spans on a shared sheet', () => {
  const { s, scan } = example()
  scan.reviewNote = scaleNotice
  expect(printedSpan(s)).toBeUndefined()
  scan.reviewNote = scaleDisagreement
  s.features.twin.properties.scans.push({...scan,id:'other'})
  expect(printedSpan(s)).toBeUndefined()
})
