import { describe, expect, it } from 'vitest'
import { scoreEdgeHypotheses } from './keying'
import { v3, type Vec3 } from './linalg'
import { tutorialSquare } from './profiles'
import { EDGE_KAPPA, edgeSamples, shapeTester, type EdgeRef } from './scene'
import { TAPE_STOCKS, laneGeometry, measuredStock, measureRoll, offsetPolyline, recommendKey, signedArea, stockById, tapeColorName, tapeName } from './tape'

const IN = 0.0254

describe('tape stock catalog', () => {
  it('shows US color names while preserving catalog identities and custom labels', () => {
    for (const [id, label] of [['gaffer-dark-grey-24', 'Dark Gray'], ['gaffer-grey-48', 'Gray'], ['spike-grey-12', 'Gray']]) {
      const stock = stockById(id)
      const roll = measureRoll(stock, stock.width - .0001)
      expect(tapeColorName(stock)).toBe(label)
      expect(tapeColorName(roll)).toBe(label)
      expect(tapeName(roll, 'in')).toContain(label)
      expect(roll.basedOn).toBe(id)
      expect(roll.colorName).toBe(stock.colorName)
    }
    expect(tapeColorName({ ...measuredStock(24), colorName: 'Custom Grey' })).toBe('Custom Grey')
  })

  it('has unique ids, sane widths and labels that match them', () => {
    const ids = new Set(TAPE_STOCKS.map((s) => s.id))
    expect(ids.size).toBe(TAPE_STOCKS.length)
    for (const s of TAPE_STOCKS) {
      expect(s.width).toBeGreaterThan(0.002)
      expect(s.width).toBeLessThan(0.11)
      expect(s.widthSigma).toBeGreaterThan(0)
      expect(s.widthSigma).toBeLessThan(0.002)
      expect(s.rollOd).toBeGreaterThan(s.coreId)
      // Dual labels ("1 in · 24 mm") name the nominal size and the real width: one must match.
      const sizes = [...s.label.matchAll(/([\d.]+)\s*(mm|in)/g)].map((m) => parseFloat(m[1]) * (m[2] === 'in' ? IN : 0.001))
      expect(sizes.length, s.label).toBeGreaterThan(0)
      expect(Math.min(...sizes.map((x) => Math.abs(x - s.width))), `${s.id}: ${s.label}`).toBeLessThan(0.0006)
    }
  })

  it('falls back to a default and builds measured stock', () => {
    expect(stockById(undefined).id).toBe('painters-blue-48')
    expect(stockById('nope').id).toBe('painters-blue-48')
    const m = measuredStock(47.2)
    expect(m.id).toBe('measured')
    expect(m.width).toBeCloseTo(0.0472, 6)
    expect(m.widthSigma).toBeCloseTo(0.0001, 6)
    expect(stockById('measured', m)).toBe(m)
  })
})

describe('recommendKey', () => {
  it('uses an exact key when the shared feature is visible', () => {
    const r = recommendKey({ sharedFeature: true, featureVisible: true })
    expect(r.style).toBe('exact')
    expect(r.edge).toBeNull()
  })

  it('traces a feature it cannot see or cover by taping outside it, inner edge on it (the MBA case)', () => {
    const r = recommendKey({ sharedFeature: true, featureVisible: false, featureCoverable: false })
    expect(r.style).toBe('taped')
    expect(r.edge).toBe('inner')
    expect(r.headline.toLowerCase()).toContain('outside')
  })

  it('never centres by eye on free layout, and keeps the clear side clear', () => {
    expect(recommendKey({ sharedFeature: false }).edge).toBe('inner')
    expect(recommendKey({ sharedFeature: false, keepClear: 'outside' }).edge).toBe('outer')
    expect(recommendKey({ sharedFeature: false, keepClear: 'inside' }).edge).toBe('inner')
  })

  it('warns when the tape is too narrow on camera', () => {
    const r = recommendKey({ sharedFeature: false, stock: stockById('spike-yellow-12'), viewDistance: 3, focalPx: 700 })
    expect(r.warnings.some((w) => /px wide/.test(w))).toBe(true)
  })
})

describe('lane geometry', () => {
  const sq: Vec3[] = [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], [-0.5, -0.5, 0]]
  const area = (p: Vec3[]) => Math.abs(signedArea(p.slice(0, -1), [0, 0, 1]))

  it('offsets a closed CCW outline inward for inside and outward for outside', () => {
    expect(signedArea(sq.slice(0, -1), [0, 0, 1])).toBeGreaterThan(0)
    const w = 0.048
    const inside = laneGeometry(sq, 'wall', 'inside', w)
    const outside = laneGeometry(sq, 'wall', 'outside', w)
    expect(inside.closed).toBe(true)
    expect(inside.refEdge).not.toBeNull()
    expect(area(inside.farEdges[0])).toBeCloseTo((1 - 2 * w) ** 2, 6)
    expect(area(outside.farEdges[0])).toBeCloseTo((1 + 2 * w) ** 2, 6)
    // Reversing the outline's direction must not swap inside and outside.
    const rev = [...sq].reverse()
    expect(area(laneGeometry(rev, 'wall', 'inside', w).farEdges[0])).toBeCloseTo((1 - 2 * w) ** 2, 6)
  })

  it('straddles the line for a centred lane and has no reference edge', () => {
    const g = laneGeometry(sq, 'wall', 'center', 0.05)
    expect(g.refEdge).toBeNull()
    expect(g.farEdges).toHaveLength(2)
    const areas = g.farEdges.map(area).sort((a, b) => a - b)
    expect(areas[0]).toBeCloseTo(0.95 ** 2, 6)
    expect(areas[1]).toBeCloseTo(1.05 ** 2, 6)
  })

  it('puts an open line\'s inside lane toward the given point (floor)', () => {
    const line: Vec3[] = [[0, -1.2, 0.5], [1, -1.2, 0.5]]
    const toward: Vec3 = [0.5, -1.2, 1.5]
    const g = laneGeometry(line, 'floor', 'inside', 0.05, toward)
    const far = g.farEdges[0]
    expect(far[0][2]).toBeCloseTo(0.55, 9)
    expect(laneGeometry(line, 'floor', 'outside', 0.05, toward).farEdges[0][0][2]).toBeCloseTo(0.45, 9)
  })

  it('mitres corners at the right distance', () => {
    const off = offsetPolyline([[0, 0, 0], [1, 0, 0], [1, 1, 0]], [0, 0, 1], 0.1)
    // Left of a CCW turn: the corner moves in by 0.1 along both legs.
    expect(off[1][0]).toBeCloseTo(0.9, 9)
    expect(off[1][1]).toBeCloseTo(0.1, 9)
  })
})

describe('edge model', () => {
  it('gives the reference edge no width sensitivity and the far edge one', () => {
    for (const [edge, kIn, kOut] of [['inner', 0, 1], ['center', -0.5, 0.5], ['outer', -1, 0]] as [EdgeRef, number, number][]) {
      const s = edgeSamples({ ...tutorialSquare(), edge }, 0.03)
      const inner = s.filter((x) => x.side === 'inner'), outer = s.filter((x) => x.side === 'outer')
      expect(inner.length).toBeGreaterThan(0)
      expect(outer.length).toBeGreaterThan(0)
      for (const x of inner) expect(x.dw).toBeCloseTo(kIn, 12)
      for (const x of outer) expect(x.dw).toBeCloseTo(kOut, 12)
      expect(EDGE_KAPPA[edge]).toBe(kIn)
      // Darker tape: entering the band going outward is light-to-dark.
      expect(inner.every((x) => x.polarity === -1)).toBe(true)
      expect(outer.every((x) => x.polarity === 1)).toBe(true)
    }
  })

  it('flips polarity for tape lighter than the wall', () => {
    const s = edgeSamples({ ...tutorialSquare(), contrast: 'lighter' }, 0.03)
    expect(s.filter((x) => x.side === 'inner').every((x) => x.polarity === 1)).toBe(true)
  })

  it('renders an exact key as the region inside its nominal outline', () => {
    const sh = { ...tutorialSquare(), style: 'exact' as const }
    const t = shapeTester(sh)
    const h = sh.size / 2
    expect(t.test(0, 0)).toBe(true)
    expect(t.test(h - 0.001, 0)).toBe(true)
    expect(t.test(h + 0.001, 0)).toBe(false)
    const s = edgeSamples(sh, 0.03)
    expect(s.every((x) => x.dw === 0)).toBe(true)
    // Every sample sits on the nominal outline.
    expect(s.every((x) => Math.abs(Math.max(Math.abs(x.X[0]), Math.abs(x.X[1])) - h) < 1e-9)).toBe(true)
  })
})

describe('scoreEdgeHypotheses', () => {
  const rho = 6 * IN
  const w0 = 0.048
  /** Band offsets a camera would measure for real edge `truth`, true width `w`, pose scale `lam`. */
  const synth = (truth: EdgeRef, w: number, lam = 1) => {
    const k = EDGE_KAPPA[truth]
    return { dInner: (lam - 1) * rho + lam * k * w, dOuter: (lam - 1) * rho + lam * (k + 1) * w }
  }

  for (const truth of ['inner', 'center', 'outer'] as EdgeRef[]) {
    it(`names ${truth} from clean data, whatever was declared`, () => {
      const d = synth(truth, 0.0472)
      for (const declared of ['inner', 'center', 'outer'] as EdgeRef[]) {
        const r = scoreEdgeHypotheses({ ...d, sigmaD: 0.0004, rho, w0, sigmaW0: 0.0006, tagScale: 1, tagScaleSigma: 0.003, declared })
        expect(r.best).toBe(truth)
        expect(r.posterior[truth]).toBeGreaterThan(0.99)
        expect(r.width[truth]).toBeCloseTo(0.0472, 3)
      }
    })
  }

  it('absorbs a pose scale error when tags pin the scale', () => {
    const d = synth('outer', 0.0472, 1.004)
    const r = scoreEdgeHypotheses({ ...d, sigmaD: 0.0004, rho, w0, sigmaW0: 0.0006, tagScale: 1.004, tagScaleSigma: 0.002, declared: 'outer' })
    expect(r.best).toBe('outer')
    expect(r.scale.outer).toBeCloseTo(1.004, 3)
  })

  it('stays with the declared edge when the data cannot tell', () => {
    const r = scoreEdgeHypotheses({ dInner: 0, dOuter: 0.048, sigmaD: 0.05, rho, w0, sigmaW0: 0.0006, declared: 'outer' })
    expect(r.best).toBe('outer')
  })

  it('reports the width from the data alone', () => {
    const d = synth('inner', 0.0466)
    const r = scoreEdgeHypotheses({ ...d, sigmaD: 0.0002, rho, w0, sigmaW0: 0.0006, tagScale: 1, tagScaleSigma: 0.002, declared: 'inner' })
    expect(r.widthData.w).toBeCloseTo(0.0466, 4)
    expect(v3.norm([r.widthData.sigma, 0, 0])).toBeLessThan(0.0005)
  })
})
