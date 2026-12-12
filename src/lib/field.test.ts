import { describe, expect, it } from 'vitest'
import { canCapture, captureCheck, checkResult } from './checks'
import { belongsTo, canPrepare, floorContours, wallDatum } from './footprint'
import { fieldTolerance, grade, lineLength, pointAlong, profileLines } from './layout'
import { m3, v3 } from './linalg'
import { profileById } from './profiles'
import { fieldCopy, newSession, parseSession, serializeSession, resetStartTags, setFloor, trustFromChecks, type LayoutLine, type TapeCheck } from './session'

describe('full-size layout', () => {
  it('places a rotated wall without scaling or mirroring and rejects an unusable span', () => {
    const start = [1, 0.8, -2] as const, end = [4, 0.8, 2] as const
    const { R, t, span } = wallDatum([...start], [...end], 1.3)
    expect(span).toBe(5)
    expect(m3.det(R)).toBeCloseTo(1, 9)
    const [x, y, z] = v3.add(m3.mulVec(R, [2.5, 0.8, 0]), t)
    expect(x).toBeCloseTo(0, 9)
    expect(y).toBeCloseTo(-1.3, 9)
    expect(z).toBeCloseTo(0, 9)
    expect(() => wallDatum([0, 0, 0], [0.1, 0, 0], 1)).toThrow(/apart/)
    expect(() => wallDatum([0, 0, 0], [3, 0.01, 0], 1)).toThrow(/height/)
  })
  it('carries the measured start tag size and updated offsets into a new room', () => {
    const s = newSession('wall')
    s.features.key.properties.scene.shapes[0].size = 1
    s.features.tagMap.properties.tags[0].status = 'surveyed'
    resetStartTags(s, 0.12)
    const tags = fieldCopy(s).features.tagMap.properties.tags
    expect(tags[0].size).toBe(0.12)
    expect(tags[1].center[0]).toBeCloseTo(0.61, 8)
    expect(tags[0].status).toBe('approx')
  })
  it('rejects incomplete imports before they enter local storage', () => {
    expect(() => parseSession(JSON.stringify({ definition: 'retwin:session:1.0.0', thingId: 'broken', features: { key: {} } }))).toThrow(/not a retwin/)
    const s = newSession('rim')
    s.features.layout.properties.lines = [{ ...line, pts: [] }]
    expect(() => parseSession(serializeSession(s))).toThrow(/not a retwin/)
  })
  it('cuts a closed 3 m by 2 m box at the scan floor and places all 10 m of outline at the shop height', () => {
    const pos = []
    const corners = [[0, 0], [3, 0], [3, 2], [0, 2]]
    for (let i = 0; i < 4; i++) {
      const [x, z] = corners[i], [u, v] = corners[(i + 1) % 4]
      const a = [x, -1.65, z], b = [u, -1.65, v], c = [u, -1.55, v], d = [x, -1.55, z]
      pos.push(...a, ...b, ...c, ...a, ...c, ...d)
    }
    const cuts = floorContours(new Float32Array(pos), -1.65, -1.4, 0.0508)
    expect(cuts).toHaveLength(1)
    const [loop] = cuts
    expect(loop.at(-1)).toEqual(loop[0])
    expect(lineLength(loop)).toBeCloseTo(10, 6)
    for (const [x, z] of corners) expect(loop).toContainEqual([x, -1.4, z])
    expect(pointAlong([[0, 0, 0], [0.1, 0, 0], [0.1, 0, 0.9]])).toEqual([0.1, 0, 0.4])
  })
  it('only prepares a section on a matching vertical rim with known side and floor', () => {
    const fit = { feature: 'ring', center: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], radius: 1, rmsM: 0.002, coverageDeg: 300, points: 220, floorY: -1.5, sideBalance: 0.9 }
    expect(canPrepare(fit, 2)).toBe(true)
    for (const bad of [{ floorY: null }, { sideBalance: 0.1 }, { rmsM: 0.02 }, { radius: 1.1 }, { coverageDeg: 60 }]) expect(canPrepare({ ...fit, ...bad }, 2)).toBe(false)
    expect(canPrepare(fit)).toBe(false)
    expect(belongsTo({ ...line, scanId: 'other', label: 'room at 2 in' }, { id: 'id', name: 'room', blobs: [], triangles: 4, visible: true })).toBe(false)
  })
  it('moves all floor points together, retaining independent historical readings and manual lane choices', () => {
    const s = newSession('mba-bezel')
    const f = s.features
    f.layout.properties.lines = [...profileLines(profileById('mba-bezel')), structuredClone(line)]
    f.camera.properties.calibrated = true
    f.tagMap.properties.tags[0].status = 'surveyed'
    f.checks.properties.entries = readings()
    f.twin.properties.scans = [{ id: 'id', name: 'room', blobs: [{ id: 'blob', name: 'm', size: 3, type: '' }], triangles: 4, visible: true }]
    setFloor(s, 1.7)
    for (const l of f.layout.properties.lines.filter((l) => l.plane === 'floor')) expect(l.pts.every((p) => p[1] === -1.7)).toBe(true)
    expect(f.checks.properties.entries[0].X[1]).toBe(-1.5)
    const plan = parseSession(serializeSession(fieldCopy(s)))
    expect(plan.thingId).not.toBe(s.thingId)
    expect(plan.features.layout).toEqual(f.layout)
    expect(plan.features.camera.properties.calibrated).toBe(false)
    expect(plan.features.twin.properties.scans[0].blobs).toHaveLength(0)
    expect(plan.features.tagMap.properties.tags[0].status).toBe('approx')
    expect(plan.features.checks.properties.entries).toHaveLength(0)
    expect(f.checks.properties.entries).toHaveLength(5)
    expect(f.camera.properties.calibrated).toBe(true)
  })
})

const line: LayoutLine = { id: 'a', source: 'twin-section', plane: 'floor', pts: [[0, -1.5, 0], [10, -1.5, 0]], label: 'Wall', lane: { side: 'left' } }
const readings = (n = 5): TapeCheck[] => Array.from({ length: n }, (_, i) => ({
  id: String(i), label: line.label, lineId: 'a', X: [i * 10 / Math.max(1, n - 1), -1.5, 0], plane: 'floor', predicted: 0.004,
  measured: 0.003, displayed: 0.004, greenLimit: 0.00635, at: '2026-12-11',
}))

function shop(n = 5) {
  const s = newSession('rim')
  setFloor(s, 1.5)
  s.features.camera.properties.calibrated = true
  const guide = structuredClone(line)
  s.features.layout.properties.lines.push(guide)
  const entries = s.features.checks.properties.entries
  for (const r of readings(n)) {
    entries.push({ ...captureCheck(s, guide, { X: r.X, predicted: r.predicted, displayed: r.displayed! }), independent: true, measured: r.measured })
  }
  return { s, entries, guide }
}

describe('held-out shop checks', () => {
  it('uses the same conservative green threshold for display and check eligibility', () => {
    const { s, entries } = shop()
    const physical = s.features.key.properties.tolerance
    const tol = fieldTolerance(physical)
    expect(physical.green).toBeCloseTo(.00635, 7)
    expect(tol.green).toBeCloseTo(.00512, 5)
    for (const displayed of [.005, .006]) {
      for (const e of entries) e.displayed = displayed
      expect(checkResult(s).pass).toBe(grade(displayed, tol) === 'ok')
    }
    expect(checkResult(s).needsGreen).toBe(true)
  })
  it('keeps checks from the old display convention out of the new evidence', () => {
    const { s, entries } = shop()
    for (const e of entries) e.basis = JSON.stringify(JSON.parse(e.basis!).slice(1))
    expect(checkResult(s)).toMatchObject({ pass: false, count: 0 })
    expect(entries).toHaveLength(5)
  })
  it('freezes the original prediction even after the learned scale grows', () => {
    const { s, entries } = shop()
    expect(checkResult(s).pass).toBe(true)
    entries[0].measured = 0.012
    expect(trustFromChecks(entries)).toBe(3)
    expect(checkResult(s)).toMatchObject({ inside: 4, greenOk: 4, fail: true, pass: false })
  })
  it('requires five spaced locations and at least one observed green', () => {
    expect(checkResult(shop(4).s).pass).toBe(false)
    const { s, entries } = shop()
    entries.forEach((e, i) => { e.X[0] = 0.001 * i })
    expect(checkResult(s)).toMatchObject({ points: 1, pass: false })
    entries.forEach((e, i) => { e.X[0] = 0.1 * i })
    expect(checkResult(s)).toMatchObject({ points: 5, pass: false, coverageHint: 'Check the right end of the layout.' })
    entries[4].X[0] = 10
    expect(checkResult(s)).toMatchObject({ points: 5, pass: true })
    entries.forEach((e) => { e.displayed = 0.01 })
    expect(checkResult(s)).toMatchObject({ green: 0, pass: false })
    s.features.key.properties.tolerance.green = 0.02
    expect(checkResult(s).pass).toBe(false)
  })
  it('cannot dilute a missed prediction or reduce the learned error scale by repeating a good mark', () => {
    const { s, entries } = shop()
    Object.assign(entries[0], { measured: 0.012, displayed: 0.011 })
    for (let i = 0; i < 40; i++) entries.push({ ...entries[1], id: 'repeat' + i })
    entries.push({ ...entries[0], id: 'retry', measured: 0 })
    expect(checkResult(s)).toMatchObject({ points: 5, inside: 4, count: 46, fail: true, pass: false })
    expect(trustFromChecks(entries)).toBe(3)
  })
  it('accepts 90% but never waives a green miss, even if the operator widens the tolerance', () => {
    const { s, entries } = shop(10)
    entries[0].measured = 0.005
    expect(checkResult(s).pass).toBe(true)
    s.features.key.properties.tolerance.green = 0.01
    Object.assign(entries[0], { measured: 0.007, greenLimit: 0.01, displayed: 0.0075 })
    expect(checkResult(s).fail).toBe(true)
  })
  it('also enforces the current tolerance even if all checks were green before tightening it', () => {
    const { s, entries } = shop()
    s.features.key.properties.tolerance.green = 0.0035
    expect(checkResult(s)).toMatchObject({ needsGreen: true, pass: false })
    entries[0].measured = 0.0038
    expect(checkResult(s)).toMatchObject({ greenOk: 4, fail: true })
  })
  it('requires a green floor mark on any plan containing floor lines', () => {
    const { s, entries, guide } = shop(0)
    const wall: LayoutLine = { id: 'wall', source: 'manual', plane: 'wall', pts: [[0, 0, 0], [5, 0, 0]], label: 'Wall' }
    s.features.layout.properties.lines = [wall]
    const measureWall = () => {
      for (let i = 0; i < 5; i++) entries.push({ ...captureCheck(s, wall, { X: [i, 0, 0], predicted: .004, displayed: .004 }), independent: true, measured: .001 })
    }
    measureWall()
    expect(checkResult(s).pass).toBe(true)
    s.features.layout.properties.lines.push(guide)
    expect(checkResult(s).count).toBe(0) // Adding another guide changes the job.
    measureWall()
    for (const x of [0, 3, 6, 10]) entries.push({ ...captureCheck(s, guide, { X: [x, -1.5, 0], predicted: .01, displayed: .01 }), independent: true, measured: .001 })
    expect(checkResult(s)).toMatchObject({ needsGreen: true, pass: false })
    entries.push({ ...captureCheck(s, guide, { X: [2, -1.5, 0], predicted: .004, displayed: .004 }), independent: true, measured: .001 })
    expect(checkResult(s).pass).toBe(true)
    setFloor(s, 1.55)
    expect(checkResult(s)).toMatchObject({ count: 0, pass: false })
  })
  it('invalidates changed guide geometry, key size, site settings and surveyed tags', () => {
    const { s, guide } = shop()
    guide.label = 'Renamed'
    s.attributes.units = 'mm'
    expect(checkResult(parseSession(serializeSession(s))).pass).toBe(true)
    for (const change of [
      (f: typeof s.features) => { f.layout.properties.lines[0].pts[1][0] = 9 },
      (f: typeof s.features) => { f.layout.properties.lines[0].lane!.side = 'right' },
      (f: typeof s.features) => { f.layout.properties.lines = [] },
      (f: typeof s.features) => { f.key.properties.scene.shapes[0].size += 0.01 },
      (f: typeof s.features) => { f.site.properties.floorToCenter += 0.01 },
      (f: typeof s.features) => { f.tagMap.properties.tags[0].center[0] += 0.01 },
    ]) {
      const copy = structuredClone(s)
      change(copy.features)
      expect(checkResult(copy)).toMatchObject({ count: 0, pass: false })
    }
  })
  it('does not award credit to a stale off-line ring or an observation on the wrong plane', () => {
    const { s, entries } = shop()
    entries[0].X[2] += 0.03
    entries[1].plane = 'wall'
    expect(checkResult(s)).toMatchObject({ count: 3, pass: false })
  })
  it('retains legacy readings as history and rejects invalid imported trust and measurements', () => {
    const { s } = shop()
    const c = s.features.checks.properties
    c.entries = readings()
    delete c.entries[1].displayed
    const copy = parseSession(serializeSession(s))
    expect(copy.features.checks.properties.entries).toEqual(c.entries)
    expect(checkResult(copy)).toMatchObject({ count: 0, pass: false })
    for (const trust of [0, 0.5, 11]) {
      c.trust = trust
      expect(() => parseSession(serializeSession(s))).toThrow(/not a retwin/)
    }
    c.trust = 1
    c.entries[0].measured = -1
    expect(() => parseSession(serializeSession(s))).toThrow(/not a retwin/)
  })
  it('checks lock freshness on each capture, including the exact expiry boundary', () => {
    const locked = { state: 'locked', moving: false, holding: false, expiresAt: 101 }
    expect(canCapture('camera', locked, 100)).toBe(true)
    expect(canCapture('free', locked, 100)).toBe(true)
    expect(canCapture('camera', locked, 101)).toBe(false)
    expect(canCapture('camera', locked, 102)).toBe(false)
    expect(canCapture('photo', locked, 100)).toBe(false)
    for (const patch of [{ state: 'lost' }, { moving: true }, { holding: true }, { expiresAt: undefined }]) {
      expect(canCapture('camera', { ...locked, ...patch }, 100)).toBe(false)
    }
  })
})
