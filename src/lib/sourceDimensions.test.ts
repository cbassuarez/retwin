import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { describe, expect, it } from 'vitest'
import { checkResult } from './checks'
import { examplePath, exampleRoomObj } from './exampleRoom'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare } from './preparation'
import { newSession, parseSession, serializeSession } from './session'
import {
  compareDimensions, retainsCorners, sourceWarning, suggestTriangle, usableTriangle, validSourceDimensions,
  type SourceDimensions, type Triangle,
} from './sourceDimensions'
import { limit } from './sourceReview'
import { fieldReport, importTransfer, phonePlan, planRevision } from './transfer'

// Back left, back right and front left of the room in the guide.
const points: Triangle = [[-2, 0], [2, 0], [-2, 2.4]]
const diagonal = Math.hypot(4, 2.4)
const measured: SourceDimensions['measured'] = [4, 2.4, diagonal]

describe('source dimensions', () => {
  it('retains readings only at exact, visible vertices of the original section', () => {
    const section: import('./linalg').Vec3[][] = [
      [[-2,0,0], [2,0,0]], [[-2,0,2.4], [1,0,2.4]], [[0,0,1], [1,0,1]],
    ]
    expect(retainsCorners(section, section, section.slice(0,2), points)).toBe(true)
    expect(retainsCorners(section, section, section.slice(1), points)).toBe(false)
    expect(retainsCorners(section, section, section.slice(), points)).toBe(true)
    expect(retainsCorners(section, structuredClone(section), section, points)).toBe(false)
    expect(retainsCorners(section, section, section, [[-2,0], [2,0], [-2,2.400001]])).toBe(false)
  })

  it('takes three real corners from the imported example and puts the longest span last', () => {
    const header = exampleRoomObj()
    const scene = new OBJLoader().parse(header)
    const [scan] = prepare(trianglesInFrame(scene), meshSamples(scene), { format: 'obj', header })
    const corners = suggestTriangle(scan.contours)!
    expect(usableTriangle(corners)).toBe(true)
    const vertices = scan.contours.flat().map(([x,,z]) => [x,z])
    for (const corner of corners) expect(vertices).toContainEqual(corner)
    const { lengths, status } = compareDimensions({ points: corners, measured }, limit)
    expect(lengths[0]).toBeCloseTo(4, 5)
    expect(lengths[1]).toBeCloseTo(2.4, 5)
    expect(lengths[2]).toBeCloseTo(diagonal, 5)
    expect(status).toBe('within')
  })

  it('declines empty, repeated and nearly collinear candidates', () => {
    expect(suggestTriangle([])).toBeUndefined()
    expect(suggestTriangle([[[0,0,0], [4,0,0], [0,0,0]]])).toBeUndefined()
    expect(suggestTriangle([[[0,0,0], [2,0,.001], [4,0,0]]])).toBeUndefined()
    expect(usableTriangle([[0,0], [1,0], [2,0]])).toBe(false)
  })

  it('measures an oblique diagonal directly and cannot detect rigid changes of position', () => {
    const original: Triangle = [[0,0], [4,0], [1,2]]
    const moved: Triangle = [[5,12], [5,16], [3,13]]
    const readings: SourceDimensions['measured'] = [4, Math.sqrt(5), Math.sqrt(13)]
    for (const corners of [original, moved]) {
      const result = compareDimensions({ points: corners, measured: readings }, limit)
      expect(result.status).toBe('within')
      expect(result.lengths[2]).toBeCloseTo(Math.sqrt(13), 9)
    }
  })

  it('distinguishes a 2% change in both directions from a 48 mm depth error without rescaling', () => {
    const deeper = 2.4 * 1.02
    const stretched: Triangle = [[-2,0], [2,0], [-2,deeper]]
    const uniform: Triangle = [[-2,0], [-2 + 4 * 1.02,0], [-2,deeper]]
    const saved = structuredClone(uniform)
    expect(compareDimensions({ points: uniform, measured }, limit).status).toBe('scale')
    expect(uniform).toEqual(saved)
    const result = compareDimensions({ points: stretched, measured }, limit)
    expect(result.status).toBe('distortion')
    expect(result.deltas[0]).toBe(0)
    expect(result.deltas[1]).toBeCloseTo(.048, 9)
    expect(result.deltas[2]).toBeCloseTo(Math.hypot(4, deeper) - diagonal, 9)
    expect(compareDimensions({ points, measured: [4, 2.4, diagonal + .04] }, limit).status).toBe('distortion')
  })

  it('includes both signs at 6.35 mm and flags an excess on any span', () => {
    expect(limit).toBe(.00635)
    for (const sign of [-1, 1]) {
      const at = compareDimensions({ points, measured: [4 + sign*limit, 2.4, diagonal] }, limit)
      expect(at.status).toBe('within')
      expect(at.deltas[0]).toBeCloseTo(-sign*limit, 9)
      const over = compareDimensions({ points, measured: [4, 2.4, diagonal + sign*(limit + .00001)] }, limit)
      expect(over.status).not.toBe('within')
    }
  })

  it('keeps missing readings distinct from zero and catches a conflict before the last reading', () => {
    const partial: SourceDimensions = { points, measured: [4, null, null] }
    expect(validSourceDimensions(partial)).toBe(true)
    expect(compareDimensions(partial, limit)).toMatchObject({ status: 'partial', deltas: [0, null, null] })
    expect(compareDimensions({ points, measured: [null, 2.5, null] }, limit).status).toBe('mismatch')
    expect(compareDimensions({ points, measured: [4, 2, 2] }, limit).status).toBe('impossible')
    expect(compareDimensions({ points, measured: [4, 2, 7] }, limit).status).toBe('impossible')
  })
})

function project(dimensions: SourceDimensions) {
  const s = newSession('wall', 'Example room')
  const y = -s.features.site.properties.floorToCenter
  s.features.twin.properties.scans = [{
    id: 'scan', name: 'Room', visible: true, triangles: 14, sourceDimensions: dimensions,
    blobs: [{ id: 'private-obj', name: 'room.obj', type: 'text/plain', size: exampleRoomObj().length }],
  }]
  s.features.layout.properties.lines = [{
    id: 'run', label: 'Outline', source: 'twin-section', scanId: 'scan', plane: 'floor',
    pts: examplePath.map(([x,z]) => [x,y,z]),
  }]
  return s
}

describe('source measurements in the field', () => {
  it('requires the preview warning even when the transfer bypasses Setup', async () => {
    for (const distances of [[4,2.448,diagonal], [4,null,null]] as SourceDimensions['measured'][]) {
      const data = {points, measured: distances}
      const s = project(data)
      expect(() => phonePlan(s)).toThrow()
      const scan = s.features.twin.properties.scans[0]
      scan.reviewNote = sourceWarning(data)
      expect(scan.reviewNote).toContain('Preview only.')
      const plan = parseSession(await phonePlan(s).text())
      expect(plan.features.twin.properties.scans[0].reviewNote).toEqual(scan.reviewNote)
      const floor = 'Source floor missing. Preview only.'
      expect(sourceWarning(data, floor)).toBe(floor)
    }
  })

  it('retains dimensions on a phone and in a returned report without granting a field pass', async () => {
    const dimensions: SourceDimensions = { points, measured }
    const original = project(dimensions)
    const text = await phonePlan(original).text()
    expect(text).not.toContain('private-obj')
    const plan = parseSession(text)
    const job = await importTransfer(plan, [], async () => false)
    const report = parseSession(await fieldReport(job).text())
    for (const copy of [plan, job, report]) {
      expect(copy.features.twin.properties.scans[0].sourceDimensions).toEqual(dimensions)
      expect(planRevision(copy)).toBe(planRevision(original))
      expect(checkResult(copy)).toMatchObject({ pass: false, points: 0 })
    }
    plan.features.twin.properties.scans[0].sourceDimensions!.measured[1] = 2.448
    expect(planRevision(plan)).not.toBe(planRevision(original))
    expect(() => parseSession(serializeSession(plan))).toThrow()
  })

  it('rejects malformed measurements before transfer and when a backup opens', () => {
    for (const invalid of [0, -1, 1000, Infinity, NaN]) {
      expect(validSourceDimensions({ points, measured: [invalid, null, null] })).toBe(false)
    }
    const bad: SourceDimensions[] = [
      { points, measured: [0, 2.4, diagonal] },
      { points: [[0,0], [1,0], [2,0]], measured },
      { points: [[0,0], [800,0], [0,1000]], measured },
    ]
    for (const dimensions of bad) {
      const s = project(dimensions)
      expect(() => phonePlan(s)).toThrow()
      expect(() => parseSession(serializeSession(s))).toThrow()
    }
    const backup = project({ points, measured })
    const scan = backup.features.twin.properties.scans[0]
    for (const malformed of [null, {}, { points, measured: [4, 2.4] }, { points, measured: ['4', 2.4, diagonal] }]) {
      Object.assign(scan, { sourceDimensions: malformed })
      expect(() => parseSession(serializeSession(backup))).toThrow()
    }
  })
})
