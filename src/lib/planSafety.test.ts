import { describe, expect, it } from 'vitest'
import { captureCheck, checkResult, measuredCheck } from './checks'
import { profileLines } from './layout'
import { planRevision } from './lineage'
import { planSafetyIssue } from './planSafety'
import { PROFILES } from './profiles'
import { newSession, parseSession, serializeSession, setFloor, setStock, type SessionThing } from './session'
import { measuredStock, TAPE_STOCKS } from './tape'
import { phonePlan } from './transfer'

function room() {
  const s = newSession('wall')
  setFloor(s, 1)
  const f = s.features
  f.layout.properties.lines.push({
    id: 'line', label: 'Guide', source: 'twin-section', scanId: 'model', plane: 'floor',
    pts: [[0,-1,0], [2,-1,0]], lane: { side: 'left' },
  })
  f.twin.properties.scans.push({
    id: 'model', name: 'Wall', triangles: 10, visible: true,
    blobs: [{ id: 'blob', name: 'Wall.obj', type: '', size: 100 }],
    toKey: [1,0,0,0, 0,1,0,-1, 0,0,1,0, 0,0,0,1],
    wallFit: { start: [-1,0,0], end: [1,0,0], span: 2 }, section: { cut: .05 },
  })
  const reading = captureCheck(s, f.layout.properties.lines[0], { X: [1,-1,0], predicted: .002, displayed: .003 })
  f.checks.properties.entries.push(measuredCheck(s, reading, 0, true))
  return s
}

// Validate live values before JSON can turn Infinity into null. A file made
// from the same values must also fail, without repairing its geometry.
function reject(s: SessionThing, reason: RegExp) {
  const before = serializeSession(s)
  expect(planSafetyIssue(s)).toMatch(reason)
  expect(serializeSession(s)).toBe(before)
  expect(() => parseSession(before)).toThrow(reason)
}

describe('physical plan validation', () => {
  it('accepts empty projects and the original metre geometry in both display units', () => {
    for (const profile of PROFILES) {
      const s = newSession(profile.id)
      expect(planSafetyIssue(s)).toBeUndefined()
      s.features.layout.properties.lines = profileLines(profile)
      for (const units of ['mm', 'in'] as const) {
        s.attributes.units = units
        const before = serializeSession(s)
        expect(serializeSession(parseSession(before))).toBe(before)
      }
    }
    expect(planSafetyIssue(room())).toBeUndefined()
  })

  it('rejects empty shells, missing IDs and unit changes even with an otherwise valid session', () => {
    for (const v of [null, false, [], {}, {definition: 'retwin:session:1.0.0'}]) expect(planSafetyIssue(v)).toBeTruthy()
    for (const edit of [{ thingId: '' }, { policyId: ' ' }, { policyId: undefined }]) {
      reject(Object.assign(room(), edit), /identity/)
    }
    const s = room()
    Object.assign(s.attributes, { units: 'cm' })
    reject(s, /units/)
    expect(() => parseSession(serializeSession(room()).replace('"floorToCenter": 1', '"floorToCenter": 1e999'))).toThrow(/height/)
  })

  it('rejects mixed heights, dimensions stored as text, and cross-surface guides', () => {
    for (const edit of [{ floorToCenter: '1' }, { floorToCenter: 0 }, { floorToCenter: 1.001 },
      { diameters: { deg0: -1 } }, { roomSide: 'guess' }]) {
      const s = room()
      Object.assign(s.features.site.properties, edit)
      reject(s, /height/)
    }
    for (const edit of [{ plane: 'ceiling' }, { pts: [[0,-1,0], [2,-.99,0]] },
      { plane: 'wall', pts: [[0,0,0], [1,0,.01]] }, { scanId: 'missing' }, { source: 'generated' }]) {
      const s = room()
      Object.assign(s.features.layout.properties.lines[0], edit)
      reject(s, /guide/)
    }
  })

  it('rejects physical keys with impossible band geometry or tape below the floor', () => {
    for (const edit of [{ kind: 'arc' }, { size: 0 }, { size: '1' }, { kind: 'rect', size2: -1 },
      { kind: 'rect', size2: .05 }, { kind: 'triangle', size: .13 }, { size: 3 },
      { center: [0] }, { center: [0, null] }, { edge: 'unknown' }, { stockId: 'invented' },
      { style: 'unknown' }, { color: [1] }, { rotation: Infinity }, { tapeWidthSigma: -.1 }]) {
      const s = room()
      Object.assign(s.features.key.properties.scene.shapes[0], edit)
      reject(s, /shape/)
    }
  })

  it('rejects invalid tolerances and never substitutes a stock for a bad roll', () => {
    for (const edit of [{ green: 0 }, { green: '.001' }, { yellow: .001 }, { yellow: Infinity }]) {
      const s = room()
      Object.assign(s.features.key.properties.tolerance, edit)
      reject(s, /tolerance/)
    }
    const valid = room()
    for (const stock of [...TAPE_STOCKS, measuredStock(41)]) {
      setStock(valid, stock)
      expect(planSafetyIssue(valid)).toBeUndefined()
    }
    for (const edit of [{ tapeStockId: 'phantom' }, { tapeStockId: 'measured' }, { tapeStockId: 'painters-blue-24' },
      { tapeWidth: '0.05' }, { measuredTapeWidth: 0 }, { measuredTapeWidth: 48 },
      { customStock: { ...measuredStock(41), edgeRag: -.1 } }]) {
      const s = room()
      Object.assign(s.features.site.properties, edit)
      reject(s, /stock/)
    }
    valid.features.site.properties.measuredTapeWidth = .018
    reject(valid, /stock/)
  })

  it('requires a meaningful side on open and closed runs and rejects zero length or collapsed guides', () => {
    for (const lane of [null, { side: 'under' }, { side: 'inside' }, { side: 'outside', towards: [3,-1,0] },
      { side: 'left', stockId: 'unknown' }, { side: 'right', towards: [0,0] }]) {
      const s = room()
      Object.assign(s.features.layout.properties.lines[0], { lane })
      reject(s, /guide/)
    }
    for (const pts of [[[0,-1,0], [0,-1,0]], [[0,-1,0], [1,-1,0], [1,-1,0]],
      [[0,-1,0], [1,-1,0], [2,-1,0], [0,-1,0]], [[0,-1,0], [1e25,-1,0]], [null, null]]) {
      const s = room()
      Object.assign(s.features.layout.properties.lines[0], { pts })
      reject(s, /guide/)
    }
    const s = room(), line = s.features.layout.properties.lines[0]
    line.lane = { side: 'inside', towards: [1,-1,.3] }
    expect(planSafetyIssue(s)).toBeUndefined()
    line.pts.push([0,-1,1], [0,-1,0])
    line.lane = { side: 'outside' }
    expect(planSafetyIssue(s)).toBeUndefined()
  })

  it('rejects duplicated shape, scan, blob, check, guide and tag identities in their own collections', () => {
    const s = room(), f = s.features
    const groups: {id: string | number}[][] = [f.key.properties.scene.shapes, f.twin.properties.scans,
      f.twin.properties.scans[0].blobs, f.checks.properties.entries, f.layout.properties.lines,
      f.tagMap.properties.tags, f.key.properties.scene.tags]
    for (const rows of groups) {
      rows.push(rows[0])
      reject(s, /ID|number/)
      rows.pop()
    }
    s.features.layout.properties.lines[0].id = ' '
    reject(s, /guide/)
  })

  it('rejects reflected, tilted, sheared, rescaled and non-affine scan matrices', () => {
    for (const edits of [{ 0: -1 }, { 5: -1, 10: -1 }, { 2: .1 }, { 0: 2, 5: 2, 10: 2 },
      { 15: 0 }, { 7: '1' }, { 13: .1 }, { 14: Infinity }]) {
      const s = room()
      Object.assign(s.features.twin.properties.scans[0].toKey!, edits)
      reject(s, /scan/)
    }
    const s = room()
    s.features.twin.properties.scans[0].wallFit!.span = 1
    reject(s, /scan/)
  })

  it('checks the survey on both seed and field maps, including manual centre precision', () => {
    for (const edit of [{ status: 'trusted' }, { sigma: 0 }, { plane: 'ceiling' }, { angle: null },
      { center: [0,0,.1] }, { id: -1 }, { id: 250 }, { id: 1.5 }, { size: '0.15' },
      { centerSource: 'manual' }, { status: 'surveyed', centerSource: 'manual', sigma: .00001 },
      { measuredSize: -.01 }, { measuredSizeSigma: null }]) {
      const s = room(), f = s.features
      for (const tags of [f.key.properties.scene.tags, f.tagMap.properties.tags]) {
        const before = structuredClone(tags[0])
        Object.assign(tags[0], edit)
        reject(s, /tag/)
        tags[0] = before
      }
    }
    const s = room()
    s.features.tagMap.properties.surveyedAt = 'unknown'
    reject(s, /tag/)
  })

  it('refuses malformed captures and calibration, retaining stale history without granting evidence', () => {
    for (const edit of [{ id: undefined }, { at: 'invalid' }, { plane: 'ceiling' }, { predicted: 0 },
      { displayed: .0001 }, { measured: null }, { independent: 'yes' }, { lineId: 1 }, { basis: {} },
      { calibration: null }, { X: [1,2] }, { greenLimit: Infinity }]) {
      const s = room()
      Object.assign(s.features.checks.properties.entries[0], edit)
      reject(s, /measurement/)
    }
    const s = room(), c = s.features.checks.properties.entries[0]
    Object.assign(s.features.camera.properties, { intrinsics: { width: 0 } })
    reject(s, /camera/)
    delete s.features.camera.properties.intrinsics
    setFloor(s, 1.2)
    expect(checkResult(parseSession(serializeSession(s))).count).toBe(0)
    for (const key of ['id', 'lineId', 'basis', 'calibration', 'independent', 'greenLimit', 'displayed']) Reflect.deleteProperty(c, key)
    const legacy = parseSession(serializeSession(s))
    expect(legacy.features.checks.properties.entries).toEqual([c])
    expect(checkResult(legacy).count).toBe(0)
  })

  it('blocks unsafe phone files even with a newly recomputed revision', async () => {
    const file = await phonePlan(room()).text()
    const s = parseSession(file)
    s.features.layout.properties.lines[0].lane!.stockId = 'not-a-stock'
    s.attributes.handoff!.revision = planRevision(s)
    reject(s, /guide/)
    expect(() => phonePlan(s)).toThrow(/guide/)
  })

  it('never promotes old room observations or surveyed seed tags into a fresh phone job', async () => {
    const file = await phonePlan(room()).text()
    for (const change of [
      (s: SessionThing) => { s.features.key.properties.scene.tags[0].status = 'surveyed' },
      (s: SessionThing) => { s.features.tagMap.properties.tags[0].status = 'surveyed' },
      (s: SessionThing) => { s.features.camera.properties.calibrated = true },
      (s: SessionThing) => { s.features.checks.properties.trust = 2 },
    ]) {
      const s = parseSession(file)
      change(s)
      s.attributes.handoff!.revision = planRevision(s)
      reject(s, /field observations/)
    }
  })
})
