import { readFileSync } from 'node:fs'
import { Matrix4 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { direction, FloorAim, type Hit } from './floorAim'
import { rng } from './linalg'
import { meshSamples, trianglesInFrame } from './loaders'
import { prepare } from './preparation'
import { INCH } from './profiles'
import { fitControl, checkMark, witnessIndices } from './roomControl'
import { roomGuide } from './roomGuide'
import { newSession } from './session'

// Synthetic observations in a fixed world frame. Error distributions are test
// inputs, not estimates of any particular phone. A and B are placed exactly.
// Each trial gives both methods the same first two observation errors. The
// return pair is used only by the loop check. No retries or cherry-picks.
const trials = 2000
const drawing = [[-54,96],[-54,0],[66,0],[66,64],[48,64],[48,96],[-37,62],[-37,46],[-21,46],[-21,62]]
type Pose = { center: Hit; yaw: number }
const percentile = (values: number[]) => values.length
  ? +values.sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1].toFixed(3) : null

function series() {
  const points: number[] = [], worst: number[] = []
  return {
    add(errors: number[]) { points.push(...errors); worst.push(Math.max(...errors)) },
    summary() {
      return { accepted: worst.length, rejected: trials-worst.length, point95mm: percentile(points),
        worst95mm: percentile(worst), jobsWithinQuarterInch: worst.filter(x=>x<=6.35).length }
    },
  }
}

it('compares centre and direction with a measured return walk against ten CAD points', async () => {
  const bytes = readFileSync(new URL('../../public/reference-room.glb', import.meta.url))
  const {scene} = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'')
  const [model] = prepare(trianglesInFrame(scene,new Matrix4()), meshSamples(scene))
  const session = newSession('rim')
  session.features.layout.properties.lines = model.contours.map((pts,i)=>({
    id:String(i), label:String(i), plane:'floor', pts, source:'twin-section',
  }))
  const plan = roomGuide(session)!
  expect(plan.span).toBeCloseTo(120*INCH,5)
  expect(plan.tall).toBe(false)
  const points = drawing.map(([u,v])=>{
    const hit = plan.corners.find(p=>Math.hypot(p.x-u*INCH,p.z-v*INCH)<.0001)!
    return { x:hit.x-plan.center.x, z:hit.z-plan.center.z, u:u*INCH, v:v*INCH }
  })

  // Each tape check uses the physically laid-out marks and a CAD corner.
  // Both measure the projected point only after the fit.
  expect(plan.a.x).toBeCloseTo(-54*INCH,5)
  expect(plan.a.z).toBeCloseTo(18*INCH,5)
  expect(plan.b.x).toBeCloseTo(66*INCH,5)
  expect(plan.b.z).toBeCloseTo(18*INCH,5)
  const witnesses = witnessIndices(plan).map(i=>plan.corners[i])
  expect(witnesses).toHaveLength(2)
  expect(witnesses[0].x).toBeCloseTo(-54*INCH,5)
  expect(witnesses[0].z).toBeCloseTo(96*INCH,5)
  expect(witnesses[1].x).toBeCloseTo(66*INCH,5)
  expect(witnesses[1].z).toBeCloseTo(0,5)

  // One observation = a stationary 12-frame window at 30 Hz. Independent
  // Gaussian errors per axis, 2 mm fixed per aim plus 2 mm per frame in X/Z.
  // In height, both terms are 1 mm. Eye and normal are idealised.
  function observe(g: ReturnType<typeof rng>, sigma: number) {
    const x = sigma*g.gauss(), y = .001*g.gauss(), z = sigma*g.gauss()
    const aim = new FloorAim()
    let result: Hit | null = null
    for (let i=0; i<12; i++) {
      result = aim.observe(i*1000/30, {
        x:x+.002*g.gauss(), y:y+.001*g.gauss(), z:z+.002*g.gauss(),
      },1,{x:0,y:1.5,z:0})
    }
    return result
  }
  function walk(sigma: number) {
    const g = rng(442812), tape = rng(691122), otherTape = rng(176114)
    return Array.from({length:trials},()=>({
      first:observe(g,sigma), second:observe(g,sigma), backA:observe(g,sigma), backB:observe(g,sigma),
      readA:.001*tape.gauss(), readB:.001*tape.gauss(),
      otherA:.001*otherTape.gauss(), otherB:.001*otherTape.gauss(),
      theta:g.range(-Math.PI,Math.PI), tx:g.range(-4,4), tz:g.range(-4,4),
    }))
  }
  const nominal = walk(.002)

  // Offsets are in the original drawing frame. +X runs along A→B. A
  // transverse excursion at B changes the angle to first order but the
  // length only to second order, even with perfect agreement on returning.
  function run(scenario: string, shift: [number,number][], samples = nominal, turn = 0) {
    const quick = series(), equalSpan = series(), control = series(), paired = series()
    const counters = () => ({ warnings:0, invalid:0, falseAlerts:0, falseJobAlerts:0, missedSpot:0, missedJob:0 })
    const heldOut = counters(), both = counters()
    let unstable = 0
    for (const {first,second,backA,backB,readA,readB,otherA,otherB,theta,tx,tz} of samples) {
      if (!first || !second) { unstable++; continue }
      const c = Math.cos(theta), s = Math.sin(theta)
      const target = (u:number,v:number) => ({ x:tx+c*u-s*v, z:tz+s*u+c*v })
      function sight(u:number,v:number,error:Hit,i:number): Hit {
        // A rigid rotation about the first check leaves it in exactly the
        // right place while preserving every A–B length and repeat distance.
        const dx = u-points[0].u, dz = v-points[0].v
        const p = target(u+shift[i][0]+(Math.cos(turn)-1)*dx-Math.sin(turn)*dz,
          v+shift[i][1]+Math.sin(turn)*dx+(Math.cos(turn)-1)*dz)
        return { x:p.x+error.x, y:-1+error.y, z:p.z+error.z }
      }
      function placed({center,yaw}:Pose, {x,z}:typeof points[number]) {
        const cos = Math.cos(yaw), sin = Math.sin(yaw)
        return { x:center.x+cos*x+sin*z, z:center.z-sin*x+cos*z }
      }
      const errors = (pose:Pose) => points.map(p=>{
        const expected = target(p.u,p.v), mark = placed(pose,p)
        return 1000*Math.hypot(mark.x-expected.x,mark.z-expected.z)
      })
      const center = sight(6*INCH,48*INCH,first,0)
      const right = (span:number) => direction(center,sight(6*INCH+span,48*INCH,second,1))
      const original = right(2), longer = right(plan.span)
      const originalErrors = original && errors({center,yaw:original.yaw})
      if (originalErrors) quick.add(originalErrors)
      if (longer) equalSpan.add(errors({center,yaw:longer.yaw}))
      if (!backA || !backB) { unstable++; continue }
      const result = fitControl(plan, sight(plan.a.x,plan.a.z,first,0),
        sight(plan.b.x,plan.b.z,second,1), sight(plan.a.x,plan.a.z,backA,2),
        sight(plan.b.x,plan.b.z,backB,3))
      if (result.ok) {
        const misses = errors(result)
        control.add(misses)
        if (originalErrors) paired.add(originalErrors)

        // 1 mm Gaussian noise on each radius. No camera inputs to the
        // check. Assume exact AB spacing and correct identification of side.
        const a = target(-54*INCH,18*INCH), b = target(66*INCH,18*INCH)
        function measure(mark: {x:number;z:number}, which:number, noiseA:number, noiseB:number) {
          const fromA = Math.hypot(mark.x-a.x,mark.z-a.z) + noiseA
          const fromB = Math.hypot(mark.x-b.x,mark.z-b.z) + noiseB
          const positive = (b.x-a.x)*(mark.z-a.z) > (b.z-a.z)*(mark.x-a.x)
          return checkMark(plan,witnesses[which],120*INCH,fromA,fromB,positive)
        }
        const one = measure(placed(result,points[0]),0,readA,readB)
        const two = measure(placed(result,points[2]),1,otherA,otherB)
        const jobFailed = Math.max(...misses) > 6.35
        function record(stats:typeof heldOut, checks:typeof one[], trueMax:number) {
          if (checks.some(check=>!check.ok)) stats.invalid++
          else if (checks.some(check=>check.ok && check.error > .00635)) {
            stats.warnings++
            if (trueMax <= 6.35) stats.falseAlerts++
            if (!jobFailed) stats.falseJobAlerts++
          } else {
            if (trueMax > 6.35) stats.missedSpot++
            if (jobFailed) stats.missedJob++
          }
        }
        record(heldOut,[one],misses[0])
        record(both,[one,two],Math.max(misses[0],misses[2]))
      }
    }
    const report = { scenario, unstable, heldOut, both, quick:quick.summary(), equalSpan:equalSpan.summary(),
      control:control.summary(), quickOnControlAccepts:paired.summary() }
    console.log(JSON.stringify(report))
    return report
  }

  const clean = run('independent jitter', [[0,0],[0,0],[0,0],[0,0]])
  expect(clean.control.accepted).toBeGreaterThan(.98*trials)
  expect(clean.control.point95mm).toBeLessThan(clean.quickOnControlAccepts.point95mm!)
  expect(clean.control.worst95mm).toBeLessThan(clean.equalSpan.worst95mm!)
  expect(clean.heldOut.invalid).toBe(0)
  expect(clean.heldOut.warnings).toBeLessThan(.03*clean.control.accepted)
  // Keep the same camera jitter but triple the persistent horizontal aim
  // error. Report both attrition and the matched comparison among survivors.
  const stress = run('6 mm per-sight aim error', [[0,0],[0,0],[0,0],[0,0]], walk(.006))
  expect(stress.control.accepted).toBeGreaterThan(0)
  expect(stress.control.rejected).toBeGreaterThan(.1*trials)
  expect(stress.control.point95mm).toBeGreaterThan(6.35)
  expect(stress.heldOut.missedJob).toBeGreaterThan(stress.heldOut.missedSpot)
  expect(stress.both.missedJob).toBeLessThan(stress.heldOut.missedJob)
  expect(clean.both.invalid).toBe(0)
  const turn = 2*Math.asin(.03/(2*Math.hypot(120*INCH,96*INCH)))
  const rotated = run('rotation around the first check, 30 mm at the second', [[0,0],[0,0],[0,0],[0,0]], nominal, turn)
  expect(rotated.control.accepted).toBeGreaterThan(.98*trials)
  expect(rotated.heldOut.warnings).toBeLessThan(.03*rotated.control.accepted)
  expect(rotated.both.warnings).toBeGreaterThan(.99*rotated.control.accepted)
  const drift = run('30 mm shift persists after sight one', [[0,0],[0,.03],[0,.03],[0,.03]])
  expect(drift.control.rejected).toBeGreaterThan(.99*trials)
  const mismatch = run('30 mm overrun at both B sightings', [[0,0],[.03,0],[0,0],[.03,0]])
  expect(mismatch.control.rejected).toBeGreaterThan(.99*trials)
  const bias = run('25 mm shared offset', [[.025,0],[.025,0],[.025,0],[.025,0]])
  expect(bias.control.accepted).toBe(clean.control.accepted)
  expect(bias.control.point95mm).toBeGreaterThan(25)
  expect(bias.heldOut.warnings).toBeGreaterThan(.99*bias.control.accepted)
  const transient = run('30 mm transverse shift at first B only', [[0,0],[0,.03],[0,0],[0,0]])
  expect(transient.control.rejected).toBeGreaterThan(.99*trials)
  const persistent = run('30 mm transverse shift at both B sightings', [[0,0],[0,.03],[0,0],[0,.03]])
  expect(persistent.control.accepted).toBeGreaterThan(.98*trials)
  expect(persistent.control.worst95mm).toBeGreaterThan(30)
  expect(persistent.heldOut.warnings).toBeGreaterThan(.99*persistent.control.accepted)
}, 20000)
