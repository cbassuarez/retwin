import weights from './registration-model.json'
import type { LayoutLine } from './session'
import { distance, type Point } from './drawing'

/** All positions and ranges are metres. Scatter is single-view standard deviation in mm.
 * An observation must describe distinct views. Unknown scatter never means perfect.
 * The training distribution is bounded, so extrapolation can only add uncertainty. */
export interface Quality { range: number; incidence: number; views: number; scatter: number }
export type Landmark = Point & Quality
export type WallSegment = Quality & { a: [number, number]; b: [number, number] }
export interface Transform extends Point { angle: number }
export interface Proposal extends Transform {
  state: 'match' | 'no-match' | 'ambiguous'
  reason: string
  count: number
  /** Modelled reach in mm. This cannot certify the floor, scale or site identity. */
  errorMm: number
}
export function move(p: Point, t: Transform): Point {
  const c = Math.cos(t.angle), s = Math.sin(t.angle)
  return { x: t.x+c*p.x-s*p.z, z: t.z+s*p.x+c*p.z }
}
export function inverse(t: Transform): Transform {
  return { ...move({x:-t.x,z:-t.z},{x:0,z:0,angle:-t.angle}), angle:-t.angle }
}
function reasonable(q: Quality) {
  return q && [q.range,q.views,q.incidence,q.scatter].every(Number.isFinite) &&
    q.range > 0 && q.range <= 20 && q.incidence > .05 && q.incidence <= 1 &&
    Number.isInteger(q.views) && q.views >= 3 && q.scatter >= 0 && q.scatter <= 100
}
const finite = (p: Point) => p && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.max(Math.abs(p.x),Math.abs(p.z)) < 1000
export function varianceMm(q: Quality) {
  if (!reasonable(q)) return Infinity
  const n = Math.min(12,q.views), r = Math.max(.7,q.range), u = Math.max(.2,q.incidence)
  const input = [1,Math.log(r),Math.log(u),Math.log(n),Math.log(q.scatter**2/n+.01)]
  const v = Math.exp(weights.w.reduce((sum,w,i) => sum + w*(input[i]-weights.mu[i])/weights.sd[i],0))
  return Math.max(.25, v * Math.max(1,.2/q.incidence)**2, q.scatter**2/n)
}
type Pair = { a: Point; b: Landmark; variance: number }
const diff = (a: Point,b: Point) => ({x:a.x-b.x,z:a.z-b.z})
const cross = (a: Point,b: Point) => a.x*b.z-b.x*a.z
const dot = (a: Point,b: Point) => a.x*b.x+a.z*b.z
function rigid(pairs: Pair[], targets: Point[]) {
  let mass=0
  const a={x:0,z:0},b={x:0,z:0}
  for (const p of pairs) {
    const w=1/p.variance
    mass+=w
    a.x+=p.a.x*w; a.z+=p.a.z*w; b.x+=p.b.x*w; b.z+=p.b.z*w
  }
  if (!(mass>0)) return
  a.x/=mass; a.z/=mass; b.x/=mass; b.z/=mass
  let moment=0, cosine=0, sine=0
  for (const p of pairs) {
    const u=diff(p.a,a), v=diff(p.b,b)
    moment+=dot(u,u)/p.variance
    cosine+=dot(u,v)/p.variance
    sine+=cross(u,v)/p.variance
  }
  if (moment/mass<.04 || Math.hypot(cosine,sine)<.9*moment) return
  const angle=Math.atan2(sine,cosine)
  const t={...diff(b,move(a,{angle,x:0,z:0})),angle}
  let worst=0, residual=0
  for (const p of targets) worst=Math.max(worst, distance(p,a)**2)
  for (const p of pairs) residual+=(1000*distance(move(p.a,t),p.b))**2/p.variance
  // Accumulated scatter can inflate uncertainty. A good fit cannot cancel the noise floor.
  const chi = residual / Math.max(1, 2*pairs.length-3)
  return {...t, errorMm:weights.mult*Math.sqrt((1/mass+worst/moment)*Math.max(1,chi)), chi}
}
export function wallCorners(walls: WallSegment[]) {
  const pts: Landmark[]=[]
  const sides = walls.slice(0,40).filter(w => reasonable(w) && Array.isArray(w.a) && Array.isArray(w.b))
    .map(w=>({...w, p:{x:w.a[0],z:w.a[1]}, q:{x:w.b[0],z:w.b[1]}}))
    .filter(w=>finite(w.p) && finite(w.q) && distance(w.p,w.q)>.25)
  for (const [i,a] of sides.entries()) for(const b of sides.slice(i+1)) {
    const u=diff(a.q,a.p),v=diff(b.q,b.p), d=cross(u,v)
    const separation=Math.abs(d)/(distance(a.p,a.q)*distance(b.p,b.q))
    if (separation<.45) continue
    const delta=diff(b.p,a.p)
    const l=cross(delta,v)/d,k=cross(delta,u)/d
    // Never turn two infinite support planes that don't meet in the room into a corner.
    if (Math.max(-l,l-1)*distance(a.p,a.q)>.25 || Math.max(-k,k-1)*distance(b.p,b.q)>.25) continue
    pts.push({x:a.p.x+l*u.x,z:a.p.z+l*u.z, views:Math.min(a.views,b.views),
      range:Math.max(a.range,b.range), incidence:Math.min(a.incidence,b.incidence),
      scatter:Math.hypot(a.scatter,b.scatter)/separation})
  }
  return pts
}
function unique<T extends Point>(points:T[], limit:number, gap=.06) {
  const out:T[]=[]
  for(const p of points) {
    if (out.every(q=>distance(p,q)>gap)) out.push(p)
    if (out.length>=limit) break
  }
  return out
}
/** Use changes of direction on retained guides. Avoid weighting tessellation density. */
export function planCorners(lines: LayoutLine[]) {
  const vertices: (Point & {support:number})[]=[]
  const targets: Point[]=[]
  for (const l of lines) {
    if(l.plane!=='floor') continue
    const pts=l.pts.map(([x,,z])=>({x,z}))
    if(pts.length<2 || !pts.every(finite)) throw Error('Invalid layout coordinates.')
    for(let i=0;i<pts.length;i++){
      const p=pts[i]
      targets.push(p)
      const a=pts[i-1], b=pts[i+1]
      if(!a || !b) vertices.push({...p,support:distance(p,a||b)*.5})
      else {
        const turn=Math.abs(cross(diff(a,p),diff(b,p)))/Math.max(.00001,distance(a,p)*distance(b,p))
        if(turn>.3) vertices.push({...p,support:turn*Math.min(distance(a,p),distance(b,p))})
      }
    }
  }
  // The farthest point in the enclosing rectangle conservatively bounds all tape runs.
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity
  for(const p of targets) {
    x0=Math.min(x0,p.x); z0=Math.min(z0,p.z); x1=Math.max(x1,p.x); z1=Math.max(z1,p.z)
  }
  return {source:unique(vertices.sort((a,b)=>b.support-a.support),24),
    targets:[{x:x0,z:z0},{x:x0,z:z1},{x:x1,z:z0},{x:x1,z:z1}]}
}
const decline = (reason:string, state:'ambiguous'|'no-match'='no-match'):Proposal =>
  ({state,reason,count:0,errorMm:0,x:0,z:0,angle:0})

/** Two-corner hypotheses followed by one-to-one, variance-weighted consensus.
 * A rigid XZ map is valid only with independently established scale and gravity.
 * Missing, reflected, repeated and weakly constrained matches may abstain. */
export function register(lines:LayoutLine[], observations:Landmark[], tolerance=.00635):Proposal {
  const {source,targets}=planCorners(lines)
  const dest=unique(observations.filter(p=>finite(p) && reasonable(p)).sort((a,b)=>varianceMm(a)-varianceMm(b)),32)
  if(source.length<3 || dest.length<3) return decline('Show more of two intersecting walls and a third corner, or place a new layout.')
  const hypotheses: (Transform & {count:number;errorMm:number;chi:number;observed:Landmark[]})[]=[]
  const data=dest.map(b=>({b,variance:varianceMm(b)+1}))
  function matches(t:Transform) {
    const pairs:(Pair & {cost:number})[]=[]
    for(const a of source) {
      const p=move(a,t)
      for(const d of data) {
        const dx=(p.x-d.b.x)*1000, dz=(p.z-d.b.z)*1000, cost=dx*dx+dz*dz
        if(cost<=Math.min(2500, Math.max(100, d.variance*16))) pairs.push({a,...d,cost:cost/d.variance})
      }
    }
    const keep:Pair[]=[]
    for(const p of pairs.sort((a,b)=>a.cost-b.cost))
      if(!keep.some(x=>x.a===p.a||x.b===p.b)) keep.push(p)
    return keep
  }
  let attempts=0
  for (const [i,a] of source.entries()) for(const b of source.slice(i+1)) {
    const span=distance(a,b)
    if(span<.5) continue
    for(const p of dest) for(const q of dest) {
      if(Math.abs(distance(p,q)-span)>.045) continue
      if(++attempts>5000) return decline('Too many repeating features. Include a distinctive corner.','ambiguous')
      const u=diff(b,a), v=diff(q,p), angle=Math.atan2(cross(u,v),dot(u,v))
      let pairs=matches({...diff(p,move(a,{x:0,z:0,angle})),angle})
      if(pairs.length<3) continue
      const initial=rigid(pairs,targets)
      if(!initial) continue
      pairs=matches(initial)
      if(pairs.length<3 || !pairs.some(r=>Math.abs(cross(diff(pairs[1].a,pairs[0].a),diff(r.a,pairs[0].a)))>.04)) continue
      const fit=rigid(pairs,targets)
      if(!fit || fit.chi>8) continue
      hypotheses.push({...fit,count:pairs.length,observed:pairs.map(p=>p.b)})
    }
  }
  const best=hypotheses.sort((a,b)=>b.count-a.count || a.errorMm-b.errorMm || a.chi-b.chi)[0]
  const minimum=Math.min(source.length,dest.length)*.55
  if(!best || best.count<minimum)
    return decline('No shared layout found. Check scale or choose a new position.')
  // Occlusion can hide several corners in the intended bay. Keep the
  // existing tied-fit check, then consider every independently viable
  // destination. Three new observations distinguish a separate bay from
  // a symmetric subset of the winning corners. A cleaner fit in another
  // bay says nothing about which bay the operator intended.
  if(hypotheses.some(h=>{
    if(h.count<minimum) return false
    const tied=h.count===best.count && h.chi<=best.chi+4
    if(!tied && (h.errorMm>50 ||
        h.observed.filter(p=>!best.observed.includes(p)).length<3)) return false
    return targets.some(p=>distance(move(p,h),move(p,best))>tolerance)
  }))
    return decline('Several placements fit. Show the end of the room or confirm an independent position.','ambiguous')
  if(best.errorMm>50) return decline('The far end is uncertain. Walk closer to a distant corner.')
  return {state:'match',reason:'Check the proposed position against independent marks.',x:best.x,z:best.z,
    angle:best.angle,errorMm:best.errorMm,count:best.count}
}

/** Native callers send data as JSON, never executable source. */
export function recommend(planJSONText:string, observationJSONText:string) {
  try {
    const plan=JSON.parse(planJSONText), observations=JSON.parse(observationJSONText)
    if (plan.definition!=='retwin:session:1.0.0') throw Error()
    const points=Array.isArray(observations) ? observations : wallCorners(observations.walls)
    const tol=plan.features.key.properties.tolerance.green
    return JSON.stringify(register(plan.features.layout.properties.lines,points,Math.min(Number.isFinite(tol)&&tol>0?tol:.00635,.00635)))
  } catch {
    return JSON.stringify(decline('Check the plan and room observations.'))
  }
}
