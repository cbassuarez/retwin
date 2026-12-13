import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { describe, expect, it } from 'vitest'
import type * as bridge from '../../native/shared/bridge'
import { checkResult } from './checks'
import { exampleRoomObj } from './exampleRoom'
import { meshSamples, trianglesInFrame } from './loaders'
import { planSafetyIssue } from './planSafety'
import { prepare } from './preparation'
import { INCH } from './profiles'
import { scaleSection } from './scaleSection'
import { newSession, parseSession, type ScanMeta } from './session'
import { compareDimensions, type Landmark, type SourceDimensions } from './sourceDimensions'
import { limit } from './sourceReview'
import { addReading, maxReadings, scaleConflict, scaleCandidate, scaleDisagreement, scaleNotice, spanResult, validSourceScale, type SourceScale } from './sourceScale'
import { phonePlan, planRevision } from './transfer'

function triangle(factor: number, acError = 0, bcError = 0): SourceDimensions {
  return {
    points: [[0,0], [4,0], [0,3]],
    measured: [4*factor, 3*factor + acError, 5*factor + bcError],
  }
}

describe('a single scale from A–B', () => {
  it('requires A–B itself to miss by more than the field limit', () => {
    const edge = 1 + limit/4
    expect(compareDimensions(triangle(edge), limit).status).toBe('scale')
    expect(scaleCandidate(triangle(edge))).toBeUndefined()
    expect(scaleCandidate(triangle(edge + .000001))).toBeCloseTo(edge + .000001, 10)
  })

  it.each([.95, 1.05])('includes the five percent endpoint ×%f and excludes larger changes', factor => {
    expect(scaleCandidate(triangle(factor))).toBeCloseTo(factor, 10)
    expect(scaleCandidate(triangle(factor + Math.sign(factor - 1)*.000001))).toBeUndefined()
  })

  it('reserves A–C and B–C for checks even when a compromise factor would fit all three', () => {
    expect(scaleCandidate(triangle(1.02, limit, -limit))).toBeCloseTo(1.02, 10)
    for (const d of [triangle(1.02, limit + .0001), triangle(1.02, 0, -limit - .0001)]) {
      expect(compareDimensions(d, limit).status).toBe('scale')
      expect(scaleCandidate(d)).toBeUndefined()
    }
    const partial = triangle(1.02)
    partial.measured[2] = null
    expect(scaleCandidate(partial)).toBeUndefined()
    expect(scaleCandidate(triangle(1.02, .05))).toBeUndefined()
  })

  it('checks the factor, cut, corner correspondence and final recut distances independently', () => {
    const receipt: SourceScale = {
      factor: 1.02, cut: 0, before: triangle(1.02), after: [[0,0], [4.08,0], [0,3.06]],
    }
    expect(validSourceScale(receipt)).toBe(true)
    for (const cut of [-.001, 1000, NaN]) expect(validSourceScale({ ...receipt, cut })).toBe(false)
    for (const factor of [1.021, Infinity]) expect(validSourceScale({ ...receipt, factor })).toBe(false)
    receipt.after[0][0] = .0005
    expect(validSourceScale(receipt)).toBe(true)
    receipt.after[0][0] = .00051
    expect(validSourceScale(receipt)).toBe(false)
    // A small shift is acceptable for matching a corner but can still break the A–C check.
    receipt.before = triangle(1.02, limit)
    receipt.after[0] = [0, .0001]
    expect(validSourceScale(receipt)).toBe(false)
  })
})

function adjustedRoom() {
  const header = exampleRoomObj()
  const scene = new OBJLoader().parse(header)
  scene.scale.setScalar(1.02)
  const mesh = trianglesInFrame(scene)
  const [plan] = prepare(mesh, meshSamples(scene), { format: 'obj', header })
  const corner = (i: number): Landmark => [plan.contours[0][i][0], plan.contours[0][i][2]]
  const cut = 2*INCH
  const { contours, sourceScale, wallFit, toKey } = scaleSection(plan, cut, {
    points: [corner(4), corner(3), corner(5)], measured: [4, 2.4, Math.hypot(4, 2.4)],
  }, m => trianglesInFrame(scene, m))!
  const s = newSession('wall', 'Example room')
  s.features.twin.properties.scans.push({
    id: 'room', name: 'Room', visible: true, triangles: mesh.length/9, blobs: [],
    wallFit, toKey, section: { cut }, sourceScale, reviewNote: scaleNotice,
  })
  s.features.layout.properties.lines = contours.map((pts, i) => ({
    id: 'edge' + i, label: 'Outline', source: 'twin-section', scanId: 'room', plane: 'floor', pts,
  }))
  return s
}

const host = { RetwinRegistration: {} as typeof bridge }
runInNewContext(readFileSync('native/shared/generated/registration.js', 'utf8'), host)
const native = host.RetwinRegistration

describe('corrected scan handoff', () => {
  it('keeps repeated and independent checks through transfer without concealing a miss', async()=>{
    const s=adjustedRoom()
    const scan=s.features.twin.properties.scans[0]
    const first=addReading(scan.sourceScale!,{points:[[1,1],[2,1]],measured:.97})
    const second=addReading(first,{points:[[1,1],[2,1]],measured:1})
    const third=addReading(second,{points:[[2,1],[2,3]],measured:2})
    expect(scaleConflict(third)).toBe(true)
    expect(third.previous?.map(r=>r.measured)).toEqual([.97,1])
    expect(validSourceScale({...third,previous:Array(maxReadings).fill(first.extra)})).toBe(false)
    expect(validSourceScale({...third,previous:[{...first.extra!,measured:-1}]})).toBe(false)
    scan.sourceScale=third
    expect(planSafetyIssue(s)).toMatch(/scan/i)
    scan.reviewNote=scaleDisagreement
    const plan=parseSession(await phonePlan(s).text())
    expect(plan.features.twin.properties.scans[0].sourceScale).toEqual(third)
  })

  it.each([0, limit, -limit, limit + .00001, -.03])('retains a withheld reading with signed error %f without refitting', async error => {
    const s = adjustedRoom()
    const original = planRevision(s)
    const scan = s.features.twin.properties.scans[0]
    const scale = scan.sourceScale!
    const { factor, after } = scale
    const [[x,,z],[u,,v]] = s.features.layout.properties.lines[0].pts
    const distance = Math.hypot(x-u,z-v)
    const extra = { points: [[x,z],[u,v]] as [Landmark, Landmark], measured: distance - error }
    scale.extra = extra
    const conflict = Math.abs(error) > limit
    expect(spanResult(extra).difference).toBeCloseTo(error,10)
    expect(spanResult(extra).disagrees).toBe(conflict)
    if (conflict) {
      // A generic warning must not conceal a known disagreement.
      expect(planSafetyIssue(s)).toMatch(/scan/i)
      scan.reviewNote = scaleDisagreement
    }
    expect(validSourceScale(scale)).toBe(true)
    expect(planRevision(s)).not.toBe(original)
    const text = await phonePlan(s).text()
    const plan = parseSession(text)
    const [lane] = JSON.parse(native.nativeLanes(text))
    expect(lane.reviewNote).toBe(conflict ? scaleDisagreement : scaleNotice)
    expect(checkResult(plan)).toMatchObject({ count:0, pass:false, fail:false })
    const observation = { platform:'ios', method:'manual', count:0, angle:.2, x:3, z:2, floorY:-1.3, marks:[] }
    const report = parseSession(native.nativeReport(text, JSON.stringify(observation), native.planBinding(text)))
    expect(report.features.twin.properties.scans[0].sourceScale).toEqual({ ...scale, factor, after, extra })
    expect(report.features.layout.properties.lines).toEqual(s.features.layout.properties.lines)
    expect(checkResult(report)).toMatchObject({ count:0, pass:false })
    // Changing only the reading invalidates the original handoff.
    plan.features.twin.properties.scans[0].sourceScale!.extra!.measured += .000001
    expect(native.validPlan(JSON.stringify(plan))).toBe(false)
  })

  it('rejects a reused calibration distance, impossible readings and a hidden conflict on import', async () => {
    const plan = parseSession(await phonePlan(adjustedRoom()).text())
    const scan = plan.features.twin.properties.scans[0]
    const scale = scan.sourceScale!
    const [a,b] = scale.after
    for (const extra of [null, {}, { points:[a,b], measured:4 },
      { points:[[1,1],[a[0]+.001,a[1]]], measured:1 },
      { points:[[1,1],[1.1,1]], measured:.1 }, { points:[[1,1],a], measured:0 },
      { points:[[1,1],a], measured:1000 }, { points:[[1,1],a], measured:'1' }]) {
      expect(validSourceScale({ ...scale, extra } as SourceScale)).toBe(false)
    }
    scale.extra = { points:[[1,1],a], measured:1 }
    for (const hidden of [scaleNotice,'The original floor or edges need a separate check. Preview only.']) {
      scan.reviewNote = hidden
      plan.attributes.handoff!.revision = planRevision(plan)
      const text = JSON.stringify(plan)
      expect(() => parseSession(text)).toThrow()
      expect(native.validPlan(text)).toBe(false)
    }
  })

  it.each(['ios', 'android'])('keeps the correction and warning through %s without grading the result', async platform => {
    const s = adjustedRoom()
    expect(planSafetyIssue(s)).toBeUndefined()
    const text = await phonePlan(s).text()
    const plan = parseSession(text)
    expect(plan.features.twin.properties.scans).toEqual(s.features.twin.properties.scans)
    expect(checkResult(plan)).toMatchObject({ count: 0, pass: false })
    const [lane] = JSON.parse(native.nativeLanes(text))
    expect(lane.reviewNote).toBe(scaleNotice)
    expect(lane.pts).toEqual(s.features.layout.properties.lines[0].pts)
    const observation = {
      platform, method: 'manual', count: 0, angle: .2, x: 3, z: 2, floorY: -1.3,
      marks: [{ lineId: lane.id, index: 0, missMm: 0 }],
    }
    const report = parseSession(native.nativeReport(text, JSON.stringify(observation), native.planBinding(text)))
    expect(report.features.twin.properties.scans).toEqual(s.features.twin.properties.scans)
    expect(report.features.site.properties.nativePlacement).toEqual(observation)
    expect(checkResult(report)).toMatchObject({ count: 0, pass: false, fail: false })
  })

  it('rejects altered evidence or hidden scale even with a recomputed plan revision', async () => {
    const original = parseSession(await phonePlan(adjustedRoom()).text())
    const edits: Record<string, (scan: ScanMeta) => void> = {
      warning: scan => { delete scan.reviewNote },
      factor: scan => { scan.sourceScale!.factor += .01 },
      measurement: scan => { scan.sourceScale!.before.measured[1] = 2.5 },
      corner: scan => { scan.sourceScale!.after[2][1] += .02 },
      matrix: scan => { scan.toKey![5] = 1 },
      receipt: scan => { delete scan.sourceScale },
      duplicate: scan => { scan.sourceDimensions = triangle(1) },
    }
    for (const [name, edit] of Object.entries(edits)) {
      const plan = structuredClone(original)
      edit(plan.features.twin.properties.scans[0])
      plan.attributes.handoff!.revision = planRevision(plan)
      const text = JSON.stringify(plan)
      expect(planSafetyIssue(plan), name).toMatch(/scan/i)
      expect(() => phonePlan(plan), name).toThrow()
      expect(() => parseSession(text), name).toThrow()
      expect(native.validPlan(text), name).toBe(false)
    }
  })
})
