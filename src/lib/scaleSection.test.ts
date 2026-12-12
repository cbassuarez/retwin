import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { describe, expect, it } from 'vitest'
import { exampleRoomObj } from './exampleRoom'
import { floorContours, scaleByFace } from './footprint'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare, type Placement } from './preparation'
import { INCH } from './profiles'
import { referenceAudit } from './reference'
import { scaleSection } from './scaleSection'
import type { Landmark, SourceDimensions, Triangle } from './sourceDimensions'
import { validSourceScale } from './sourceScale'

const cut = 2*INCH

function corners([line]: Placement['contours'], a: number, b: number, c: number): Triangle {
  const point = (i: number): Landmark => [line[i][0], line[i][2]]
  return [point(a),point(b),point(c)]
}

function room(extra = '') {
  const header = exampleRoomObj() + extra
  const scene = new OBJLoader().parse(header)
  scene.scale.setScalar(1.02)
  scene.position.set(5, 1.25, -3)
  scene.rotation.y = .4
  const [plan] = prepare(trianglesInFrame(scene), meshSamples(scene), { format: 'obj', header })
  const data: SourceDimensions = { points: corners(plan.contours,4,3,5), measured: [4, 2.4, Math.hypot(4,2.4)] }
  return { plan, data, triangles: (m: number[]) => trianglesInFrame(scene, m) }
}

async function reference(scale: number) {
  const input = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(input).buffer, '')
  scene.scale.setScalar(scale)
  const [plan] = prepare(trianglesInFrame(scene), meshSamples(scene))
  const data: SourceDimensions = {
    points: corners(plan.contours,1,2,0),
    measured: [120*INCH, 96*INCH, Math.hypot(120, 96)*INCH],
  }
  return { plan, data, triangles: (m: number[]) => trianglesInFrame(scene, m) }
}

describe('recutting a section after a physical A–B measurement', () => {
  it('keeps a translated, rotated wall datum level and the raw span and shop height intact', () => {
    const { plan, data, triangles } = room()
    const snapshot = structuredClone(plan)
    const result = scaleSection(plan, cut, data, triangles)!
    expect(result.sourceScale.factor).toBeCloseTo(1/1.02, 6)
    expect(validSourceScale(result.sourceScale)).toBe(true)
    expect(result.wallFit).toEqual(snapshot.wallFit)
    const y = plan.wallFit!.start[1]
    expect(result.toKey[5]*y + result.toKey[7]).toBeCloseTo(y + plan.toKey[7], 10)
    expect(result.contours.flat().every(p => p[1] === plan.contours[0][0][1])).toBe(true)
    expect(result.sourceScale.after).toEqual(corners(result.contours,4,3,5))
    expect(plan).toEqual(snapshot)
    expect(scaleSection(result, cut, data, triangles)).toBeUndefined()
    data.measured[0] = 1
    expect(result.sourceScale.before.measured[0]).toBe(4)
  })

  it.each([1.02, .98])('recovers the tapered CAD drawing at ×%f and keeps the raw face and warnings', async scale => {
    const { plan, data, triangles } = await reference(scale)
    const result = scaleSection(plan, cut, data, triangles)!
    expect(referenceAudit(result, cut)!.worst).toBeLessThan(.0001)
    expect(result.face).toEqual(plan.face)
    expect(result.keyFit!.radius).toBeCloseTo(42*INCH, 5)
    expect(result.keyFit!.rmsM).toBeCloseTo(plan.keyFit!.rmsM/scale, 8)
    expect(result.keyFit!.calibration).toBeUndefined()
    expect(result.warning).toBe(plan.warning)
    expect(result.source!.contact).toBeUndefined()
    expect(result.source!.contactRuns).toEqual([])
    expect(plan.source!.contactRuns).toEqual([1])
    const calibrated = scaleByFace(plan.face!, 84*INCH)
    expect(scaleSection({ ...plan, ...calibrated }, cut, data, triangles)).toBeUndefined()
    const missing = { ...plan, keyFit: { ...plan.keyFit!, floorY: null } }
    expect(scaleSection(missing, cut, data, triangles, 60*INCH)).toBeUndefined()
  })

  it('holds an explicit plumb height and a custom cut fixed independently from the shop', async () => {
    const { plan, data, triangles } = await reference(1.0025)
    const height = 60*INCH, custom = 3*INCH, shop = -1.8
    const contours = floorContours(triangles(plan.toKey), -height, shop, custom)
    const edited = { ...plan, source: undefined, contours }
    data.points = corners(contours,1,2,0)
    const result = scaleSection(edited, custom, data, triangles, height)!
    expect(result.sourceScale.cut).toBe(custom)
    expect(result.contours).toEqual(floorContours(triangles(result.toKey), -height, shop, custom))
    expect(result.contours).not.toEqual(floorContours(triangles(result.toKey), -height*result.sourceScale.factor, shop, custom))
    expect(referenceAudit(result, custom)!.worst).toBeLessThan(.0001)
  })

  it('refuses a missing floor, nonlevel seam, hidden matrix scale and incomplete readings', () => {
    const { plan, data } = room()
    const never = () => { throw Error('should decline before reading the mesh') }
    expect(scaleSection({ ...plan, source: { ...plan.source!, floorMissing: true } }, cut, data, never)).toBeUndefined()
    expect(scaleSection(plan, cut, { ...data, measured: [4,null,null] }, never)).toBeUndefined()
    plan.toKey[0] *= 1.02
    expect(scaleSection(plan, cut, data, never)).toBeUndefined()
    plan.toKey[0] /= 1.02
    plan.wallFit!.start[1] += .001
    expect(scaleSection(plan, cut, data, never)).toBeUndefined()
  })

  it('rejects stale corners, moved returns, reordered segments and an empty recut', () => {
    const { plan, data, triangles } = room()
    function altered(change: (p: Placement) => void) {
      const copy = structuredClone(plan)
      change(copy)
      return scaleSection(copy, cut, data, triangles)
    }
    expect(altered(p => p.contours[0][4][0] += .0006)).toBeUndefined()
    expect(altered(p => p.contours[0][0][0] += .01)).toBeUndefined()
    expect(altered(p => p.contours[0].reverse())).toBeUndefined()
    expect(altered(p => p.contours[0].splice(4,1))).toBeUndefined()
    expect(scaleSection(plan, cut, data, m => {
      const shifted = m.slice()
      shifted[3] += .0006
      return triangles(shifted)
    })).toBeUndefined()
    expect(scaleSection(plan, cut, data, () => new Float32Array())).toBeUndefined()
  })

  it('rejects a second vertex at A even if the separate run recuts consistently', () => {
    // The new return ends 0.4 mm from the back left corner, in a different
    // join cell but within the radius used to look up a measured point.
    const { plan, data, triangles } = room(
      '\nv -2 0 -.0004\nv -2 1 -.0004\nv -2 0 -.4\nv -2 1 -.4\nf 13 15 16 14')
    expect(plan.contours).toHaveLength(2)
    expect(scaleSection(plan, cut, data, triangles)).toBeUndefined()
    // Omitting the ambiguous point from the checks lets both runs survive.
    const other: SourceDimensions = {
      points: corners(plan.contours, 3, 2, 5),
      measured: [1.45, Math.hypot(4,2.4), Math.hypot(4,.95)],
    }
    expect(scaleSection(plan, cut, other, triangles)?.contours).toHaveLength(2)
  })
})
