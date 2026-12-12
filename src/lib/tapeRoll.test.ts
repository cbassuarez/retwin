import { describe, expect, it } from 'vitest'
import { rollFrame, rollTrack, rollTravel, stripLength, stripLift } from './tapeRoll'

describe('tape roll motion', () => {
  it('rolls through the page margin without slipping or clipping early', () => {
    for (const gap of [0, 34, 150, 600]) {
      for (let i = 0; i <= 60; i++) {
        const { turn, inFrame, shift } = rollTrack(rollTravel * i / 60, gap, 100)
        expect(inFrame * 100 + shift).toBeCloseTo(turn * 100)
        if (shift < gap) expect(inFrame).toBeLessThan(1.451)
      }
      const end = rollTrack(rollTravel, gap, 100)
      expect(end.shift).toBe(gap)
      expect(end.inFrame).toBeCloseTo(rollTravel)
    }
  })
  it('winds the strip in before leaving the frame, and swaps once out of view', () => {
    const halfway = rollFrame(0, 160, true, false)
    expect(halfway.swap).toBe(false)
    expect(halfway.radians).toBeLessThan(stripLength)
    const closed = rollFrame(halfway.phase, 80, true, false)
    expect(closed.radians).toBeGreaterThan(stripLength)
    expect(closed.swap).toBe(false)
    const gone = rollFrame(closed.phase, 80, true, false)
    expect(gone).toEqual({ phase: 1, radians: rollTravel, swap: true })
    expect(38 + 29 * gone.radians - 29).toBeGreaterThan(120) // SVG elevation
    const opening = rollFrame(gone.phase, 300, false, false)
    expect(opening.radians).toBeCloseTo(halfway.radians)
    expect(rollFrame(opening.phase, 300, false, false)).toEqual({ phase: 0, radians: 0, swap: false })
  })

  it('moves quickly across the edge and settles gently at the laid position', () => {
    const first = rollTravel - rollFrame(1, 16, false, false).radians
    const last = rollFrame(1, 584, false, false).radians
    expect(first).toBeGreaterThan(0.15)
    expect(last).toBeLessThan(0.005)
  })

  it('reverses from the current pose when a selection is interrupted', () => {
    const opening = rollFrame(1, 450, false, false)
    const reverse = rollFrame(opening.phase, 0, true, false)
    expect(reverse).toEqual(opening)
    const winding = rollFrame(reverse.phase, 80, true, false)
    expect(winding.swap).toBe(false)
    expect(winding.radians).toBeGreaterThan(opening.radians)
    expect(rollFrame(winding.phase, 150, false, false)).toEqual(opening)
  })

  it('settles immediately when reduced motion is requested mid-transition', () => {
    expect(rollFrame(0.75, 0, true, true)).toEqual({ phase: 0, radians: 0, swap: true })
    expect(rollFrame(0.75, 0, false, true)).toEqual({ phase: 0, radians: 0, swap: false })
  })

  it('flattens the raised end under the spool without changing its relaxed lift', () => {
    expect(stripLift(-1)).toBe(0)
    expect(stripLift(0)).toBe(0)
    expect(stripLift(1)).toBe(1)
    expect(stripLift(stripLength)).toBe(1)
    // The highest corner of the crepe strip rises by 0.24 * 1.15 radii.
    for (let i = 0; i <= 100; i++) {
      const x = i / 100
      expect(0.24 * 1.15 * stripLift(x)).toBeLessThanOrEqual(1 - Math.sqrt(1 - x * x))
    }
  })
})
