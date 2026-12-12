import { BufferGeometry, Float32BufferAttribute, Matrix4, PerspectiveCamera } from 'three'
import { expect, it } from 'vitest'
import { gaussianHit } from './gaussianHit'

function splat() {
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute([0,0,0], 3))
    .setAttribute('splatRotation', new Float32BufferAttribute([0,0,0,1], 4))
    .setAttribute('splatScale', new Float32BufferAttribute([.04,.002,.002], 3))
    .setAttribute('splatOpacity', new Float32BufferAttribute([1], 1))
}

it('grabs the visible edge of an elongated splat and leaves the empty corner to the floor', () => {
  const g = splat(), clip = new Matrix4()
  g.attributes.splatRotation.setXYZW(0, 0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8))
  const pick = (x:number,y:number) => gaussianHit(g,clip,800,600,x,y)
  expect(pick(.075,.075)).toBe(true)
  expect(pick(-.075,-.075)).toBe(true)
  expect(pick(.075,-.075)).toBe(false)
  expect(pick(.035,.02)).toBe(false)
  expect(pick(.09,.09)).toBe(false) // outside three sigma
})

it('projects an off-center depth axis and respects clip planes and the 96 pixel cap', () => {
  const g = splat(), camera = new PerspectiveCamera(90,1,.1,10)
  g.attributes.splatScale.setXYZ(0,.002,.002,.22)
  const pick = (x:number,y:number,z:number) => gaussianHit(g,
    camera.projectionMatrix.clone().multiply(new Matrix4().makeTranslation(1,0,z)),800,800,x,y)
  expect(pick(.60,0,-2)).toBe(true)
  expect(pick(.50,.02,-2)).toBe(false)
  expect(pick(.63,0,-2)).toBe(false)
  expect(pick(.05,0,-20)).toBe(false)
  expect(pick(-.50,0,2)).toBe(false)
  expect(pick(.99,0,-.99)).toBe(false)
})

it('honors the sorted draw range and combines source color alpha with splat opacity', () => {
  const g = splat(), clip = new Matrix4()
  const pick = () => gaussianHit(g,clip,800,600,0,0)
  g.setIndex([1,0])
  g.setAttribute('position', new Float32BufferAttribute([0,0,0, 0,.75,0],3))
  g.setAttribute('splatRotation', new Float32BufferAttribute([0,0,0,1, 0,0,0,1],4))
  g.setAttribute('splatScale', new Float32BufferAttribute([.04,.002,.002, .04,.002,.002],3))
  g.setAttribute('splatOpacity', new Float32BufferAttribute([1,1],1))
  g.setAttribute('color',new Float32BufferAttribute([1,1,1,1, 1,1,1,1],4))
  g.setDrawRange(0,1)
  expect(pick()).toBe(false)
  g.setDrawRange(1,1)
  expect(pick()).toBe(true)
  g.attributes.color.setW(0,.02)
  g.attributes.splatOpacity.setX(0,.02)
  expect(pick()).toBe(false)
  g.attributes.splatOpacity.setX(0,1)
  expect(pick()).toBe(true)
  g.attributes.color.setW(0,0)
  expect(pick()).toBe(false)
})
