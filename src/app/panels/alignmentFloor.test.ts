import { describe, expect, it } from 'vitest'
import { floorFromTriangles } from '../../lib/twinfit'
import { alignmentFloorNote } from './alignmentFloor'

const missing = 'Source floor missing. Preview only.'
const uncertain = 'The original floor or edges need a separate check. Preview only.'
const conflict = 'Source measurements disagree. Preview only.'
const seam = -1.2
const patch = (y: number, width = 1) => [0, y, 0, width, y, 0, 0, y, 1]
const level = floorFromTriangles(Float32Array.from(patch(seam)))
const stepped = floorFromTriangles(Float32Array.from([...patch(seam), ...patch(seam + .036)]))

describe('manual alignment floor warnings', () => {
  it('requires adequate floor area, even when the chosen wall seam is level', () => {
    const small = floorFromTriangles(Float32Array.from(patch(seam, .5)))
    expect(alignmentFloorNote(small, undefined, seam)).toBe(missing)
    expect(alignmentFloorNote(null, conflict)).toBe(missing)
    expect(alignmentFloorNote(level, undefined, seam)).toBeUndefined()
    expect(alignmentFloorNote(level, undefined, seam + .01)).toBe(uncertain)
  })

  it('keeps uneven floors in preview for both wall and rim references', () => {
    expect(alignmentFloorNote(stepped, undefined, seam)).toBe(uncertain)
    expect(alignmentFloorNote(stepped)).toBe(uncertain)
    expect(alignmentFloorNote(level)).toBeUndefined()
  })

  it('treats insufficient horizontal support for a spread estimate as unknown', () => {
    const slope = floorFromTriangles(Float32Array.of(0, seam, 0, 1, seam, 0, 0, seam + .35, 1))
    expect(slope).not.toBeNull()
    expect(slope?.spread).toBeUndefined()
    expect(alignmentFloorNote(slope)).toBe(uncertain)
  })

  it('preserves higher priority warnings and upgrades routine checks', () => {
    expect(alignmentFloorNote(stepped, conflict)).toBe(conflict)
    expect(alignmentFloorNote(stepped, missing)).toBe(missing)
    expect(alignmentFloorNote(stepped, 'Check the source scale and floor independently before taping.')).toBe(uncertain)
    expect(alignmentFloorNote(level, uncertain)).toBe(uncertain)
  })
})
