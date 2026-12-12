import { describe, expect, it } from 'vitest'
import { predictAim, type Sample, type Spot } from './pointerAim'

function target(x: number, y: number, key = 'setup', w = 176, h = 48): Spot {
  return { key, box: { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 } }
}

function path(hz: number, x: number, y: number, duration = 360): Sample[] {
  const samples = []
  for (let i = 0; i * 1000 / hz <= duration; i++) {
    const t = i * 1000 / hz, u = t / duration
    const distance = u ** 3 * (10 - 15 * u + 6 * u * u)
    samples.push({ t, x: distance * x, y: distance * y })
  }
  return samples
}

function lead(samples: Sample[], goal: Spot) {
  const { left, right, top, bottom } = goal.box
  const entry = samples.find(p => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom)!
  const predicted = samples.find((_, i) => predictAim(samples.slice(0, i + 1), [goal]) === goal.key)
  return predicted ? entry.t - predicted.t : -Infinity
}

describe('pointer braking', () => {
  it.each([60, 120, 240, 1000])('predicts before entry at %i Hz', hz => {
    expect(lead(path(hz, 600, 0), target(600, 0))).toBeGreaterThan(0)
    expect(lead(path(hz, 0, 600), target(0, 600))).toBeGreaterThan(0)
    expect(lead(path(hz, -400, 350), target(-400, 350))).toBeGreaterThan(0)
  })

  it('keeps the endpoint through uneven sampling, pixel rounding and cross-axis jitter', () => {
    const trace = path(1000, 620, 0).filter(p => [0, 9, 14, 17, 30, 44, 48].includes(p.t % 50))
      .map(p => ({ ...p, x: Math.round(p.x), y: Math.round(Math.sin(p.t / 10)) }))
    expect(lead(trace, target(620, 0))).toBeGreaterThan(0)
  })

  it('keeps the intended button through sub-millisecond browser clock rounding', () => {
    const goal = target(0, 0, 'setup', 176, 52)
    for (const offsets of [[500, 378, 268, 178, 108, 58], [430, 328, 240, 166, 105, 58]]) {
      for (let mask = 0; mask < 64; mask++) {
        const trace = offsets.map((y, i) => ({ x: 0, y, t: i * 20 + ((mask >> i) & 1) * .1 }))
        expect(predictAim(trace, [goal])).toBe('setup')
      }
    }
  })

  it('skips a nearer control even while braking through it to a second control', () => {
    const trace = path(120, 840, 0, 420)
    const spots = [target(600, 0, 'near'), target(840, 0, 'far')]
    const predictions = trace.map((_, i) => predictAim(trace.slice(0, i + 1), spots))
    expect(predictions).toContain('far')
    expect(predictions).not.toContain('near')
  })

  it('rejects unbraked passes, acceleration and a single abrupt stop', () => {
    const goal = target(600, 0)
    const pass = Array.from({ length: 90 }, (_, i) => ({ t: 5 * i, x: 10 * i, y: i % 3 }))
    for (let i = 4; i < pass.length; i++) {
      expect(predictAim(pass.slice(0, i), [goal])).toBeNull()
      expect(predictAim(pass.slice(0, i).map(p => ({ ...p, x: p.x ** 2 / 500 })), [goal])).toBeNull()
    }
    expect(predictAim(pass.slice(0, 61).concat({ t: 320, x: 600, y: 0 }), [goal])).toBeNull()
  })

  it('skips DOM measurements during steady motion', () => {
    const sweep = Array.from({ length: 12 }, (_, i) => ({ t: i * 10, x: i * 16, y: 0 }))
    expect(predictAim(sweep, () => { throw Error('unexpected measurement') })).toBeNull()
  })

  const approach = [-55, 0, 45, 80, 105].map((x, i) => ({ t: 20 * i, x, y: 0 }))
  const box = target(134, 0, 'setup', 40)

  it('requires both windows to agree on an unambiguous resource', () => {
    expect(predictAim(approach, [box, box])).toBe('setup')
    expect(predictAim(approach, [box, { ...box, key: 'other' }])).toBeNull()
    expect(predictAim(approach, [target(118, 0, 'a', 30), target(150, 0, 'b', 30)])).toBeNull()
    expect(predictAim(approach, [target(134, 48)])).toBeNull()
    expect(predictAim([approach[0], { ...approach[1], x: 10 }, ...approach.slice(2)], [box])).toBeNull()
  })

  it('rejects sub-frame reversals, turns, gaps and insufficient history', () => {
    expect(predictAim([...approach.slice(0, 4), { t: 77, x: 109, y: 0 }, approach[4]], [box])).toBeNull()
    expect(predictAim([approach[0], { t: 20, x: 45, y: 45 }, ...approach.slice(2)], [box])).toBeNull()
    expect(predictAim(approach.map(p => ({ ...p, t: p.t * 2 })), [box])).toBeNull()
    expect(predictAim(approach.map(p => ({ ...p, t: p.t / 5 })), [box])).toBeNull()
    expect(predictAim(approach.slice(1), [box])).toBeNull()
  })
})
