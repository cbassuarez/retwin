import type { Hit } from './floorAim'
import { distance, reach, type FloorPoint, type RoomGuide } from './roomGuide'

type Frame = Pick<RoomGuide,'a'|'b'|'center'|'span'>
type Targets = Pick<RoomGuide,'a'|'b'|'span'|'tall'> & {corners:FloorPoint[]}
type Fit = { ok:true; center:Hit; yaw:number; closure:number; spanError:number } | { ok:false; reason:string }

const midpoint = (p:Hit, q:Hit):Hit => ({x:(p.x+q.x)/2, y:(p.y+q.y)/2, z:(p.z+q.z)/2})
const gap = (p:Hit, q:Hit) => Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)
const mm = (n:number) => (1000*n).toFixed(1)+' mm'
export const controlLimit = (span:number) => Math.min(.015, .01*span)

// This is a rejection rule for repeated observations, never a bound on
// physical accuracy. A common shift or consistent misidentification survives.
export function controlIssue(plan:Frame, hits:readonly Hit[]):string | null {
  const { span } = plan
  if (!(span >= .5 && Number.isFinite(span) && Math.abs(distance(plan.a,plan.b)-span) < 1e-6) ||
      ![plan.center.x,plan.center.z].every(Number.isFinite)) return 'Use a layout with at least 0.5 m between A and B.'
  if (hits.length > 4 || hits.some(p=>![p.x,p.y,p.z].every(Number.isFinite))) return 'Floor tracking was lost.'
  const limit = controlLimit(span)
  const ys = hits.map(p=>p.y)
  if (Math.max(...ys)-Math.min(...ys) > limit) return 'The heights disagree. Use one level floor.'
  for (let i=2;i<hits.length;i++) {
    const miss = gap(hits[i],hits[i-2])
    if (miss > limit) return 'The two sightings of '+(i===2?'A':'B')+' differ by '+mm(miss)+'.'
  }
  for (let i=0; i<hits.length; i+=2) {
    for (let j=1; j<hits.length; j+=2) {
      const delta = distance(hits[i],hits[j])-span
      if (Math.abs(delta) > limit) return 'A–B reads '+mm(Math.abs(delta))+(delta>0?' long.':' short.')+' Check the spacing with a tape.'
    }
  }
  return null
}

// Horizontal, fixed-scale fit in metres, Y up. Three.js rotates +X toward
// -Z for positive yaw. The drawing centre need not lie on the baseline.
export function fitControl(plan:Frame, a:Hit, b:Hit, back:Hit, backB:Hit):Fit {
  const reason = controlIssue(plan,[a,b,back,backB])
  if (reason) return {ok:false,reason}
  const u = midpoint(a,back), v = midpoint(b,backB)
  const mid = midpoint(u,v)
  const theta = Math.atan2(plan.b.z-plan.a.z,plan.b.x-plan.a.x)-Math.atan2(v.z-u.z,v.x-u.x)
  const c = Math.cos(theta), s = Math.sin(theta)
  const dx = plan.center.x-(plan.a.x+plan.b.x)/2
  const dz = plan.center.z-(plan.a.z+plan.b.z)/2
  const center = {x:mid.x+c*dx+s*dz, y:mid.y, z:mid.z-s*dx+c*dz}
  const spanError = Math.max(...[a,back].flatMap(p=>[b,backB].map(q=>Math.abs(distance(p,q)-plan.span))))
  return {ok:true,center,yaw:Math.atan2(s,c),closure:Math.max(gap(a,back),gap(b,backB)),spanError}
}

// Estimate the maximum motion across the footprint, including rotation
// about an off-centre anchor, using the actual four corners.
export function anchorShift(plan:Pick<RoomGuide,'width'|'depth'>, offset:Hit, origin:Hit, now:Hit, turn:number, initialYaw:number) {
  let worst = 0
  const c = Math.cos(turn)-1, s = Math.sin(turn)
  const cos = Math.cos(initialYaw), sin = Math.sin(initialYaw)
  for (const u of [-plan.width/2,plan.width/2]) {
    for (const v of [-plan.depth/2,plan.depth/2]) {
      const x = offset.x + cos*u + sin*v, z = offset.z - sin*u + cos*v
      worst = Math.max(worst,Math.hypot(now.x-origin.x+c*x+s*z, now.y-origin.y, now.z-origin.z-s*x+c*z))
    }
  }
  return worst
}

// Keep the check out of the fit. Give priority to a point with a large
// perpendicular lever arm and avoid nearly tangent tape intersections.
export function witnessIndex(plan:Targets) {
  let best = -1, index = -1
  plan.corners.forEach((p,i)=>{
    const r = reach(plan,p)
    if (!r.square && r.offset > best + 1e-6) { best = r.offset; index = i }
  })
  return index
}

type Correction = {ok:true; dx:number; dz:number; error:number} | {ok:false; reason:string}

// Reconstruct a physical mark from tape readings. A stays fixed. The user
// supplies the side because two circles give mirror solutions. Return the
// move from measured to desired, with +x right and +z down on the plan.
export function checkMark(plan:RoomGuide, target:FloorPoint, span:number, fromA:number, fromB:number, positiveSide:boolean):Correction {
  if (![span,fromA,fromB].every(n=>Number.isFinite(n) && n>0 && n<5000))
    return {ok:false,reason:'Enter three positive tape readings in the selected unit.'}
  if (Math.abs(span-plan.span) > .00635)
    return {ok:false,reason:'Reset A and B to the plan spacing, then remeasure.'}
  if (Math.abs(fromA-fromB)>=span || fromA+fromB<=span)
    return {ok:false,reason:'These lengths cannot meet. Check the tape readings and units.'}
  const along = ((fromA-fromB)*(fromA+fromB)/span + span)/2
  const offset = Math.sqrt(Math.max(0,(fromA-along)*(fromA+along)))
  if (reach(plan,target).square || span*offset < .5*fromA*fromB)
    return {ok:false,reason:'The arcs meet at a shallow angle. Check the offset with a square.'}
  const signed = positiveSide ? offset : -offset
  const dx = target.x-plan.a.x-(plan.tall ? signed : along)
  const dz = target.z-plan.a.z-(plan.tall ? along : signed)
  return {ok:true,dx,dz,error:Math.hypot(dx,dz)}
}

// Pick a second distant spot so a rotation about the first is visible.
// Thin or straight layouts may not support two well-conditioned checks.
export function witnessIndices(plan:Targets):number[] {
  const first = witnessIndex(plan)
  if (first < 0) return []
  let second = -1, farthest = .10
  for (let i=0; i<plan.corners.length; i++) {
    const p = plan.corners[i]
    const d = distance(plan.corners[first],p)
    if (d > farthest + 1e-6 && !reach(plan,p).square) { second = i; farthest = d }
  }
  return second < 0 ? [first] : [first,second]
}
