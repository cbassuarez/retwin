import { readFileSync } from 'node:fs'
import {
  BufferGeometry, CircleGeometry, CylinderGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, PlaneGeometry,
  type Object3D,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { rng } from './linalg'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare } from './preparation'
import { INCH } from './profiles'
import { referenceAudit } from './reference'

function placements(scene: Object3D) {
  return prepare(trianglesInFrame(scene, new Matrix4()), meshSamples(scene))
}

async function reference(diameter: number | 'oval' | 'absent') {
  const bytes = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const disk = scene.getObjectByName('Datum')!
  if (diameter === 'absent') disk.removeFromParent()
  else if (diameter === 'oval') disk.scale.x *= .76
  else disk.scale.set(diameter / 84, diameter / 84, 1)
  return placements(scene)
}

function room(direction: number) {
  const scene = new Group()
  const floor = new Mesh(new PlaneGeometry(5, 4).rotateX(-Math.PI / 2))
  floor.position.z = direction * 2
  scene.add(floor)
  const wall = new Mesh(new PlaneGeometry(5, 3))
  wall.position.y = 1.5
  scene.add(wall)
  return scene
}

describe('infer the ring from the model at its own scale', () => {
  it.each([63, 71.5, 84, 97, 105])('measures a %f in fan and registers its occupied face', async diameter => {
    const choices = await reference(diameter)
    const [p] = choices
    expect(choices.filter(c => c.keyFit)).toHaveLength(1)
    expect(choices.some(c => c.wallFit)).toBe(true)
    expect(p.keyFit!.radius! * 2).toBeCloseTo(diameter * INCH, 5)
    expect(p.keyFit!.calibration).toBeUndefined()
    expect(p.face?.keyFit).toEqual(p.keyFit)
    // The reverse face is equally circular but offsets the whole plan by 38.1 mm.
    expect(referenceAudit(p, 2 * INCH)!.worst).toBeLessThan(.0001)
  })

  it.each(['absent', 'oval'] as const)('keeps wall alternatives with an %s panel', async kind => {
    const choices = await reference(kind)
    expect(choices.some(c => c.wallFit)).toBe(true)
    expect(choices.some(c => c.keyFit)).toBe(false)
  })

  it.each([-1, 0, 1])('follows the occupied side, abstaining for a symmetric floor (%i)', side => {
    const scene = room(side)
    const disk = new Mesh(new CylinderGeometry(.46, .46, .064, 64).rotateX(Math.PI / 2))
    disk.position.y = 1.36
    scene.add(disk)
    const rims = placements(scene).filter(p => p.keyFit)
    if (side === 0) expect(rims).toHaveLength(0)
    else {
      expect(rims).toHaveLength(1)
      expect(rims[0].keyFit!.center[2]).toBeCloseTo(side * .032)
      expect(rims[0].keyFit!.normal[2]).toBeCloseTo(side)
    }
  })

  it('preserves separate repeated features and asks for review', () => {
    const scene = room(1)
    for (const x of [-1, 1]) {
      const disk = new Mesh(new CircleGeometry(.6, 64))
      disk.position.set(x, 1.2, .01)
      scene.add(disk)
    }
    const rims = placements(scene).filter(p => p.keyFit)
    expect(rims).toHaveLength(2)
    expect(rims.every(p => p.warning?.includes('Several rims'))).toBe(true)
    expect(rims.map(p => Math.round(p.keyFit!.center[0])).sort()).toEqual([-1, 1])
  })

  it('fits a rough, untextured, non-manifold patch without a diameter', () => {
    const scene = room(1)
    const { gauss } = rng(389)
    const pos: number[] = []
    const radius = .79
    for (let i = -65; i <= 65; i++) for (let j = -65; j <= 65; j++) {
      const x = i * .012, y = j * .012
      if (Math.hypot(x, y) > radius) continue
      const z = .035 + gauss() * .002
      for (const [u,v] of [[-1,-1], [1,-1], [1,1], [-1,-1], [1,1], [-1,1]])
        pos.push(x + .006*u, 1.5 + y + .006*v, z)
    }
    scene.add(new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pos, 3))))
    const [choice] = placements(scene)
    expect(Math.abs(choice.keyFit!.radius! - radius)).toBeLessThan(.01)
    expect(choice.keyFit!.center[2]).toBeCloseTo(.035, 2)
    expect(choice.keyFit!.calibration).toBeUndefined()
  })
})
