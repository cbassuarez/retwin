import { greenCutoff, physicalLimit } from './layout'
import { fieldId, planId, planRevision, validHandoff } from './lineage'
import { planSafetyIssue } from './planSafety'
import { v3 } from './linalg'
import { checkLocations, uid, type LayoutLine, type SessionThing, type TapeCheck } from './session'

/** Refresh at tap time. An old status may outlive the camera frame that produced it. */
export function canCapture(source: string, status: {
  state: string; moving: boolean; holding: boolean; expiresAt?: number
  flags?: string[]; rejectedTags?: number[]; imu?: string; source?: string; recheck?: () => boolean
} | null, now = performance.now()) {
  return (source === 'camera' || source === 'free') && status?.state === 'locked' &&
    (status.source === undefined || status.source === source) &&
    status.moving === false && status.holding === false &&
    !status.flags?.length && !status.rejectedTags?.length && status.imu !== 'mismatch' &&
    Number.isFinite(now) && Number.isFinite(status.expiresAt) && now < status.expiresAt! && (!status.recheck || status.recheck())
}

// Group checks by a snapshot of the *entire* job. Adding or omitting a run
// changes what was checked even if all the other points stayed put.
// Tightening a tolerance must still evaluate each previous measured miss.
function setup(s: SessionThing) {
  const f = s.features
  const key = { properties: {...f.key.properties, tolerance: {green: 0, yellow: 0}} }
  const revision = planRevision({...s, features: {...f, key}})
  return ['independent-v3', planId(s), fieldId(s), revision, f.checks.properties.cycle,
    f.site.properties.floorMap ?? f.tagMap.properties.tags]
}

function basis(s: SessionThing, line: LayoutLine, snapshot = setup(s)) {
  return JSON.stringify([...snapshot, line.id])
}

export type PendingCheck = Omit<TapeCheck, 'measured' | 'independent'>

/** A frozen prediction has no measurement. In particular it is never a zero miss. */
export function captureCheck(s: SessionThing, line: LayoutLine,
  mark: Pick<TapeCheck, 'X' | 'predicted'> & { displayed: number }): PendingCheck {
  return {
    id: uid('c'), lineId: line.id, label: line.label, plane: line.plane, X: [...mark.X],
    calibration: structuredClone(s.features.camera.properties),
    basis: basis(s, line), predicted: mark.predicted, displayed: mark.displayed,
    greenLimit: physicalLimit(s.features.key.properties.tolerance.green), at: new Date().toISOString(),
  }
}

function onGuide(e: PendingCheck, l: LayoutLine) {
  for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1], b = l.pts[i]
    const d = v3.sub(b, a), len2 = v3.dot(d, d)
    if (!len2) continue
    const t = Math.max(0, Math.min(1, v3.dot(v3.sub(e.X, a), d) / len2))
    if (v3.norm(v3.sub(e.X, v3.lerp(a, b, t))) < 0.001) return true
  }
  return false
}

// Editable legacy maps may lack a recorded confirmation or a three-view
// survey. They can be recovered and remeasured without conferring a lock.
function placementIssue(s: SessionThing) {
  const map = s.features.site.properties.floorMap
  if (!map) return
  if (map.method === 'camera' && !map.survey) return 'Open Edit placement and repeat the three camera views.'
  if (!map.confirmedAt) return 'Open Edit placement and verify the span, direction and independent far mark.'
}

function validReading(s: SessionThing, e: PendingCheck, snapshot = setup(s)) {
  if (!e.id || !e.basis || !Number.isFinite(e.predicted) || e.predicted <= 0 ||
      !Number.isFinite(e.displayed) || e.displayed! < e.predicted ||
      !Number.isFinite(e.greenLimit) || e.greenLimit! <= 0 || !Number.isFinite(Date.parse(e.at))) return false
  if (!e.calibration || JSON.stringify(e.calibration) !== JSON.stringify(s.features.camera.properties)) return false
  const line = s.features.layout.properties.lines.find(l => l.id === e.lineId)
  return !!line && e.plane === line.plane && e.basis === basis(s, line, snapshot) &&
    (e.plane !== 'floor' || Math.abs(e.X[1] + s.features.site.properties.floorToCenter) < 1e-6) && onGuide(e, line)
}

export function measuredCheck(s: SessionThing, reading: PendingCheck, miss: number, independent: boolean): TapeCheck {
  if (independent !== true || !Number.isFinite(miss) || miss < 0 || miss >= 1000)
    throw Error('Measure the miss from an independent mark. Enter zero only for a measured zero.')
  if (placementIssue(s) || !validReading(s, reading) || s.features.site.properties.nativePlacement ||
      s.attributes.handoff?.kind === 'report' || s.features.checks.properties.entries.some(e => e.id === reading.id))
    throw Error('This capture is no longer current. Retake it on the active guide.')
  return {...reading, measured: miss, independent: true}
}

// Look for independent observations in both outer fifths of every long
// axis. A cluster around the origin says little about a distant corner.
function missingExtent(lines: LayoutLine[], readings: TapeCheck[]) {
  for (const plane of ['floor', 'wall'] as const) {
    const guides = lines.filter(l => l.plane === plane)
    if (!guides.length) continue
    const checks = readings.filter(e => e.plane === plane)
    if (checkLocations(checks).length < 5 && (plane === 'floor' || !lines.some(l => l.plane === 'floor')))
      return 'Check five distinct ' + plane + ' locations.'
    for (const axis of [0, plane === 'floor' ? 2 : 1]) {
      let min = Infinity, max = -Infinity
      for (const l of guides) for (const p of l.pts) {
        min = Math.min(min, p[axis])
        max = Math.max(max, p[axis])
      }
      const span = max - min
      if (span < .4) continue
      if (!checks.some(e => e.X[axis] <= min + .2*span + 1e-8))
        return axis === 0 ? 'Check the left end of the layout.' : axis === 2 ? 'Check the top of the floor plan.' : 'Check the bottom of the wall.'
      if (!checks.some(e => e.X[axis] >= max - .2*span - 1e-8))
        return axis === 0 ? 'Check the right end of the layout.' : axis === 2 ? 'Check the bottom of the floor plan.' : 'Check the top of the wall.'
    }
    const untested = guides.find(l => !checks.some(e => e.lineId === l.id))
    if (untested) return 'Check the guide “' + untested.label + '”.'
  }
}

/** Scope the result to independent samples, never an AR pose or a whole site. */
export function checkResult(s: SessionThing) {
  const f = s.features
  const lines = f.layout.properties.lines
  const limit = physicalLimit(f.key.properties.tolerance.green)
  const floor = lines.some(l => l.plane === 'floor')
  const snapshot = setup(s)
  const entries = f.checks.properties.entries
  const issue = planSafetyIssue(s) ?? placementIssue(s) ?? (validHandoff(s) ? undefined : 'The plan or report changed. Open a fresh copy.')
  const evidenceKey = JSON.stringify([snapshot, f.camera.properties, f.key.properties.tolerance,
    f.checks.properties.trust, entries.length, s.attributes.units])
  const ids = entries.flatMap(e => e.id ? [e.id] : [])
  const duplicate = new Set(ids).size !== ids.length
  const current = f.site.properties.nativePlacement || placementIssue(s) || duplicate ? [] : entries.filter(e =>
    e.independent === true && Number.isFinite(e.measured) && e.measured >= 0 && validReading(s, e, snapshot))
  const groups = checkLocations(current)
  const points = groups.length
  const inside = groups.filter(group => group.every(e => e.measured <= e.displayed!)).length
  // Compare to the original as well as the current limit. Even an amber
  // prediction covering a large miss cannot excuse a known physical error.
  const withinLimit = (e: TapeCheck) => e.measured <= Math.min(limit, e.greenLimit!)
  const overLimit = current.filter(e => !withinLimit(e))
  const green = current.filter(e => e.calibration?.calibrated === true && e.displayed! <= greenCutoff(e.greenLimit!))
  const greenOk = green.filter(withinLimit).length
  const needsGreen = !green.some(e => e.displayed! <= greenCutoff(limit) && (!floor || e.plane === 'floor'))
  // Ungraded observations can warn of a known miss, never confer a pass.
  const nativeOverLimit = f.site.properties.nativePlacement?.marks.filter(m => m.missMm > limit * 1000) ?? []
  const misses = [
    ...overLimit.map(e => ({lineId:e.lineId, measured:e.measured, limit:Math.min(limit,e.greenLimit!)})),
    ...nativeOverLimit.map(m => ({lineId:m.lineId, measured:m.missMm/1000, limit})),
  ]
  const worst = misses.reduce<(typeof misses)[number] | undefined>(
    (largest, e) => !largest || e.measured > largest.measured ? e : largest, undefined)
  const worstMiss = worst && {...worst, label:lines.find(l => l.id === worst.lineId)?.label}
  const fail = nativeOverLimit.length > 0 || duplicate || overLimit.length > 0 || (points >= 5 && inside < points * .9)
  const coverageHint = points >= 5 ? missingExtent(lines, current) : undefined
  const pass = !issue && points >= 5 && !fail && !needsGreen && !coverageHint
  return { pass, issue, worstMiss, evidenceKey, coverageHint, fail, overLimit, nativeOverLimit, current, count: current.length, points, inside, green: green.length, greenOk, floor, needsGreen }
}
