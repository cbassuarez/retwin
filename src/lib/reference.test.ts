import { readFileSync } from 'node:fs'
import { Matrix4 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { floorContours, scaleByFace } from './footprint'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare, type RimFrame } from './preparation'
import { INCH } from './profiles'
import { referenceAudit } from './reference'
import { fieldCopy, newSession, parseSession, serializeSession } from './session'

async function load(scale = 1, stretch = 1) {
  const bytes = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  scene.scale.setScalar(scale)
  scene.children[0].scale.z *= stretch
  const [plan] = prepare(trianglesInFrame(scene, new Matrix4()), meshSamples(scene))
  function section(frame: RimFrame, inches: number) {
    const positions = trianglesInFrame(scene, new Matrix4().fromArray(frame.toKey).transpose())
    const contours = floorContours(positions, frame.keyFit.floorY!, -61*INCH, inches*INCH)
    return referenceAudit({ ...frame, contours }, inches*INCH)
  }
  return { plan, section }
}

describe('known-dimension GLB through the production geometry pipeline', () => {
  it('recovers the CAD fan, the signed layout, a separate floor and two cuts of a taper', async () => {
    const { plan, section } = await load()
    expect(plan.keyFit!.radius! * 2).toBeCloseTo(84 * INCH, 5)
    expect(plan.keyFit!.calibration).toBeUndefined()
    expect(referenceAudit(plan, 2*INCH)!.worst).toBeLessThan(.0001)
    expect(section(plan.face!, 4)!.worst).toBeLessThan(.0001)
    expect(referenceAudit(plan, 4*INCH)!.worst).toBeGreaterThan(.05)
    for (const l of plan.contours) for (const p of l) p[0] *= -1
    expect(referenceAudit(plan, 2*INCH)!.worst).toBeGreaterThan(.1)
  })
  it.each([1.02, .985])('leaves ×%f visible until the known face dimension is supplied', async scale => {
    const { plan, section } = await load(scale)
    const raw = referenceAudit(plan, 2*INCH)!
    expect(raw.width).toBeCloseTo(scale * 120 * INCH, 5)
    expect(raw.worst).toBeGreaterThan(.03)
    const fixed = scaleByFace(plan.face!, 84*INCH)
    expect(fixed.keyFit.calibration!.scale).toBeCloseTo(1/scale, 5)
    expect(section(fixed, 2)!.worst).toBeLessThan(.0001)
    expect(section(fixed, 5)!.worst).toBeLessThan(.0001)
    expect(plan.keyFit!.radius!*2).toBeCloseTo(84*INCH*scale, 5)
    for (const bad of [NaN, 0, Infinity, 42*INCH]) expect(() => scaleByFace(plan.face!, bad)).toThrow()
    expect(() => scaleByFace(fixed, 84*INCH)).toThrow()
    const s = newSession('rim')
    s.features.twin.properties.scans.push({id:'model', name:'CAD', visible:true, blobs:[], triangles:1, ...fixed})
    expect(parseSession(serializeSession(fieldCopy(s))).features.twin.properties.scans[0]).toMatchObject(fixed)
    fixed.keyFit.calibration!.scale = 1
    expect(() => parseSession(serializeSession(s))).toThrow()
  })
  it('exposes a depth distortion even when the calibration diameter agrees', async () => {
    const { plan, section } = await load(1, 1.02)
    const result = section(scaleByFace(plan.face!, 84*INCH), 2)!
    expect(result.width).toBeCloseTo(120 * INCH, 5)
    expect(result.depth).toBeCloseTo(96 * INCH * 1.02, 5)
    expect(result.worst).toBeGreaterThan(.048)
  })
})
