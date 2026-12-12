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
import { scaleCandidate, scaleNotice, validSourceScale, type SourceScale } from './sourceScale'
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
