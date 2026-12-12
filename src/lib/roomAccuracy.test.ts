import { readFileSync } from 'node:fs'
import { Matrix4 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { prepare } from './preparation'
import { meshSamples, trianglesInFrame } from './loaders'
import { newSession } from './session'
import { rng } from './linalg'
import { INCH } from './profiles'
import { roomGuide, reach } from './roomGuide'

// Forward simulation of the operator's two tape readings and one shared
// baseline setting. A and the direction of A→B define the destination frame.
// Independent Gaussian reading errors in mm, including on the baseline.
// No yaw, scan, slope, tape stretch or human marking bias is modelled here.
it('lays out ten independent CAD points by intersecting rounded tape readings', async () => {
  const bytes = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const [model] = prepare(trianglesInFrame(scene, new Matrix4()), meshSamples(scene))
  const session = newSession('rim')
  session.features.layout.properties.lines = model.contours.map((pts,i)=>({
    id:String(i), label:String(i), plane:'floor', pts, source:'twin-section'
  }))
  const plan = roomGuide(session)!
  expect(plan.tall).toBe(false)
  expect(plan.span).toBeCloseTo(120*INCH,5)
  const drawing = [[-54,96],[-54,0],[66,0],[66,64],[48,64],[48,96],[-37,62],[-37,46],[-21,46],[-21,62]]
  const points = plan.corners.map(p=>{
    const q = reach(plan,p)
    expect(q.square).toBe(false)
    const exact = drawing.findIndex(([x,z])=>Math.hypot(p.x-x*INCH,p.z-z*INCH)<.0001)
    expect(exact).toBeGreaterThanOrEqual(0)
    return {...q, exact}
  })
  expect(new Set(points.map(p=>p.exact)).size).toBe(10)
  for (const sigma of [0,1,2]) {
    const g = rng(71223)
    const read = (m:number) => Math.round(m*1e4)/10 + g.gauss()*sigma
    const errors: number[] = [], worst: number[] = []
    for (let i=0; i<10000; i++) {
      const span = read(plan.span)
      let max = 0
      for (const p of points) {
        const a = read(p.fromA), b = read(p.fromB)
        const x = (a*a-b*b+span*span)/(2*span)
        const z = Math.sqrt(a*a-x*x) * (p.side==='above'?-1:1)
        const [u,v] = drawing[p.exact]
        const miss = Math.hypot(x+1000*(plan.a.x-u*INCH), z+1000*(plan.a.z-v*INCH))
        errors.push(miss)
        max = Math.max(max,miss)
      }
      worst.push(max)
    }
    const p95 = (a:number[])=>a.sort((a,b)=>a-b)[a.length*.95-1]
    const point95 = p95(errors), job95 = p95(worst)
    console.log({sigma,point95,job95,within:worst.filter(x=>x<=6.35).length})
    expect(point95).toBeLessThan(.1+4*sigma)
    expect(job95).toBeLessThan(.1+6*sigma)
  }
},15000)
