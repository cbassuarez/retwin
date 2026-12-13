import { describe, expect, it } from 'vitest'
import { planeFloor, type DetectedPlane } from './floorAim'

// A 4 m square floor plane 1.4 m below the eye, its pose shifted to (1, -1.4, 0).
const floor = (label?: string, y = -1.4): DetectedPlane => ({
  matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 1,y,0,1],
  polygon: [{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],
  label,
})
const eye = { x: 0, y: 0, z: 0 }

describe('a hit on a detected floor plane', () => {
  it('is a floor reading at once, at the hit', () => {
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, 1, eye, [floor()])).toEqual({ x: .5, y: -1.4, z: -1 })
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, 1, eye, [floor('floor')])).toEqual({ x: .5, y: -1.4, z: -1 })
  })
  it('needs the hit inside the plane and on its surface', () => {
    expect(planeFloor({ x: 3.5, y: -1.4, z: 0 }, 1, eye, [floor()])).toBeNull()
    expect(planeFloor({ x: .5, y: -1.38, z: -1 }, 1, eye, [floor()])).toBeNull()
  })
  it('never takes furniture, a ceiling or a tilted hit', () => {
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, 1, eye, [floor('table')])).toBeNull()
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, 1, eye, [floor('couch')])).toBeNull()
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, 1, eye, [floor('ceiling')])).toBeNull()
    expect(planeFloor({ x: .5, y: -1.4, z: -1 }, .9, eye, [floor()])).toBeNull()
  })
  it('keeps the eye height and reach limits of a steady aim', () => {
    expect(planeFloor({ x: .5, y: -.5, z: -1 }, 1, eye, [floor(undefined, -.5)])).toBeNull()
    expect(planeFloor({ x: 1, y: -1.4, z: -3.2 }, 1, eye, [{ ...floor(), polygon: [{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}] }])).toBeNull()
  })
})
