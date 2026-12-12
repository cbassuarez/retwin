// Checks against the written spec, not against the model. The simulator renders tape with the
// same geometry code the solver uses, so a convention bug (tape on the wrong side of the mark)
// would fool every Monte Carlo test equally. These pin the convention to the words a user reads.
import { describe, expect, it } from 'vitest'
import { gradeSticky, type Grade } from './layout'
import { INCH, profileById } from './profiles'
import { centerlinePolyline, edgeSamples, type EdgeRef, type TapeShape } from './scene'

const W48 = 0.048

function circle(edge: EdgeRef): TapeShape {
  return { id: 'c', label: 'test', kind: 'circle', center: [0.1, -0.05], size: 84 * INCH, rotation: 0, tapeWidth: W48, edge, key: true, color: [40, 80, 160] }
}
const radius = (shape: TapeShape, X: readonly number[]) => Math.hypot(X[0] - shape.center[0], X[1] - shape.center[1])

describe('tape edge convention, as the Key step words it', () => {
  // EDGE_CHOICES: inner = "Inner edge of the tape on the mark; tape lies outside it."
  //               outer = "Outer edge of the tape on the mark; tape lies inside it."
  const R = 42 * INCH
  const expected: Record<EdgeRef, { inner: number; outer: number }> = {
    inner: { inner: R, outer: R + W48 },
    outer: { inner: R - W48, outer: R },
    center: { inner: R - W48 / 2, outer: R + W48 / 2 },
  }
  for (const edge of ['inner', 'outer', 'center'] as EdgeRef[]) {
    it(`${edge}: the tape's edges sit where the words say`, () => {
      const shape = circle(edge)
      const samples = edgeSamples(shape, 0.02)
      expect(samples.length).toBeGreaterThan(100)
      for (const s of samples) expect(radius(shape, s.X)).toBeCloseTo(expected[edge][s.side], 6)
      // The centreline the renderer draws the band around is halfway between them.
      for (const p of centerlinePolyline(shape)) expect(radius(shape, p)).toBeCloseTo((expected[edge].inner + expected[edge].outer) / 2, 3)
    })
  }

  it('the MBA bezel profile keeps the tape outside the 84 in circle, inner edge on it', () => {
    const bezel = profileById('mba-bezel').scene.shapes[0]
    expect(bezel.kind).toBe('circle')
    expect(bezel.size).toBeCloseTo(84 * INCH, 9)
    expect(bezel.edge).toBe('inner')
    const inner = edgeSamples(bezel, 0.05).filter((s) => s.side === 'inner')
    for (const s of inner) expect(radius(bezel, s.X)).toBeCloseTo(42 * INCH, 6)
  })
})

describe('grade hysteresis (lanes)', () => {
  const tol = { green: 0.25 * INCH, yellow: 0.75 * INCH }
  const run = (rs: number[]) => {
    let g: Grade | undefined
    return rs.map((r) => (g = gradeSticky(r, tol, g)))
  }

  it('a radius hovering ±5% downgrades once and stays conservative', () => {
    const hover = Array.from({ length: 40 }, (_, i) => tol.green * (1 + 0.05 * Math.sin(i * 1.7)))
    const grades = run(hover)
    expect(grades[0]).toBe('ok')
    expect(grades.slice(1).every(g => g === 'warn')).toBe(true)
    const hoverY = Array.from({ length: 40 }, (_, i) => tol.yellow * (1 + 0.05 * Math.cos(i * 2.3)))
    expect(new Set(run(hoverY)).size).toBe(1)
  })

  it('a real change (beyond 10%) always gets through', () => {
    expect(run([tol.green * 0.5, tol.green * 1.15]).at(-1)).toBe('warn')
    expect(run([tol.green * 1.5, tol.green * 0.85]).at(-1)).toBe('ok')
    expect(run([tol.yellow * 0.9, tol.yellow * 1.15]).at(-1)).toBe('bad')
    expect(run([tol.yellow * 1.5, tol.yellow * 0.85]).at(-1)).toBe('warn')
  })

  it('green never shows a radius over the green tolerance', () => {
    let g: Grade | undefined
    for (let i = 0; i < 2000; i++) {
      const r = tol.green * (0.5 + 1.5 * ((i * 0.618) % 1))
      g = gradeSticky(r, tol, g)
      if (g === 'ok') expect(r).toBeLessThanOrEqual(tol.green + 1e-12)
    }
  })
})
