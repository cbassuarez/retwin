import { describe, expect, it } from 'vitest'
import { projectionAt, walls } from './projection'

describe('Plumb projection', () => {
  it('reveals the wireframe before showing tape or its shadow', () => {
    expect(projectionAt(0)).toMatchObject({ contact: 0, guides: 0, strength: 0.35, scan: 0 })
    expect(projectionAt(0.25)).toMatchObject({ contact: 0, guides: 0, strength: 1, scan: 1 })
  })

  it('cuts both walls at the same elevation halfway through the descent', () => {
    const frame = projectionAt(0.48)
    expect(frame.left).toBe(walls.left.section(0.58))
    expect(frame.right).toBe(walls.right.section(0.58))
  })

  it('reaches both floor contours before the tape settles', () => {
    const frame = projectionAt(0.8)
    expect(frame.left).toBe(walls.left.floor)
    expect(frame.right).toBe(walls.right.floor)
    expect(frame.contact).toBeLessThan(1)
    expect(frame.scan).toBe(1)
  })

  it('leaves the full tape, guides and wireframe in the reduced-motion frame', () => {
    expect(projectionAt(1)).toMatchObject({
      left: walls.left.floor, right: walls.right.floor,
      contact: 1, guides: 1, strength: 1, scan: 0,
    })
  })
})
