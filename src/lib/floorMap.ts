import { distance, type Point } from './drawing'
import { inverse, move, varianceMm, type Transform } from './registration'
import { homographyDLT, poseFromHomography } from './pose'
import { cameraCenter } from './camera'
import { solve, type Vec2 } from './linalg'
import type { DetectedTag } from './vision'
import type { TagPlacement } from './scene'
import type { LayoutLine, SessionThing } from './session'
import weights from './registration-model.json'

export interface FloorMark extends Transform { id:number; sigma:number }
export interface FloorMap {
  version:1
  size:number
  marks:FloorMark[]
  placement:Transform
  baseline:number
  method:'camera'|'measured'
  survey?: { views: number; model: number }
  confirmedAt?: string
}
export const surveyModel = weights.version
type ViewMark = FloorMark & { range:number; incidence:number; heldOutSize:number }
// Only observations survive between captures. No images go into a saved map.
export type FloorView = {
  marks:ViewMark[]; centre:Vec2; width:number
  pixels:Vec2[]; size:number; station?:Vec2
}
const edge = (a:Vec2,b:Vec2) => Math.hypot(a[0]-b[0],a[1]-b[1])
const side = (c:Vec2[],i:number) => edge(c[i],c[(i+1)%4])
const mean = (p:number[]) => p.reduce((a,b)=>a+b,0)/p.length

// Rectify the entire floor using the four edges and both diagonals of each
// square. Fix the two translation and one rotation degrees of freedom, leaving
// a five-parameter projective map. The first print supplies an axis only after
// the joint solve. Range, incidence and confidence cannot rescale the plan.
function rectify(tags:DetectedTag[], size:number) {
  const pixels=tags.flatMap(t=>t.corners)
  const cx=mean(pixels.map(p=>p[0])), cy=mean(pixels.map(p=>p[1]))
  const scale=mean(pixels.map(p=>Math.hypot(p[0]-cx,p[1]-cy)))
  const norm=([x,y]:Vec2):Vec2=>[(x-cx)/scale,(y-cy)/scale]
  const samples=tags.map(t=>t.corners.map(norm))
  const h=size/2, square:Vec2[]=[[-h,-h],[h,-h],[h,h],[-h,h]]
  function estimate(points:Vec2[]) {
    const H=homographyDLT(points,square)
    // Translate the mapped image centroid to the origin. QR removes rotation.
    const a=H[0]-H[2]*H[6], b=H[1]-H[2]*H[7], c=H[3]-H[5]*H[6], d=H[4]-H[5]*H[7]
    const r=Math.hypot(a,c)
    return [r,(a*b+c*d)/r,(a*d-b*c)/r,H[6],H[7]]
  }
  function apply([a,b,c,d,e]:number[],[x,y]:Vec2):Point {
    const w=1+d*x+e*y
    return w>.05 ? {x:(a*x+b*y)/w,z:c*y/w} : {x:NaN,z:NaN}
  }
  function residuals(t:number[]) {
    return samples.flatMap(print=>{
      const corners=print.map(p=>apply(t,p))
      const error=corners.map((p,i)=>distance(p,corners[(i+1)%4])-size)
      for(let i=0;i<2;i++) error.push(distance(corners[i],corners[i+2])/Math.SQRT2-size)
      return error
    })
  }
  const rms=(t:number[])=>mean(residuals(t).map(e=>e*e))
  const seeds=samples.map(estimate).filter(t=>t[2]>0 && Number.isFinite(rms(t))).sort((a,b)=>rms(a)-rms(b))
  if(!seeds.length) throw Error('Look more directly down at the floor.')
  let t=seeds[0]
  const dot=(a:number[],b:number[])=>a.reduce((v,x,i)=>v+x*b[i],0)
  for(let i=0;i<8;i++) {
    const e=residuals(t)
    const J=t.map((_,j)=>residuals(t.map((x,k)=>j===k?x+1e-6:x)).map((v,k)=>(v-e[k])/1e-6))
    const delta=solve(J.map(a=>J.map(b=>dot(a,b))),J.map(a=>-dot(a,e)))
    if(!delta) break
    const next=t.map((x,j)=>x+delta[j])
    if(!(next[0]>0 && next[2]>0 && rms(next)<rms(t))) break
    t=next
  }
  return (point:Vec2)=>apply(t,norm(point))
}

/** A measured print gives scale. Each detected square supplies an independent
 * plane hypothesis. Score it on all the other prints, then express the map in
 * a stable frame (lowest visible id). No prescribed id or building dimension. */
export function floorView(detections:DetectedTag[],size:number,focalPx:number,image?:{width:number;height:number}):FloorView {
  const tags=detections.filter(d=>d.refined && d.corners.every((_,i)=>side(d.corners,i)>=22)).sort((a,b)=>a.id-b.id)
  if(tags.length<4) throw Error('Keep four flat tags in view. Move closer if they look small.')
  if(tags.length>8 || new Set(tags.map(d=>d.id)).size!==tags.length) throw Error('Use four to eight different prints. Remove duplicate numbers.')
  const toFloor=rectify(tags,size)
  const marks=tags.map(tag=>{
    const points=tag.corners.map(toFloor)
    // Average both axes. Even a small yaw error at the origin rotates the entire map.
    const [a,b,c,d]=points
    const dx=b.x-a.x+c.x-d.x+c.z-b.z+d.z-a.z
    const dz=b.z-a.z+c.z-d.z-c.x+b.x-d.x+a.x
    const lengths=points.map((p,i)=>distance(p,points[(i+1)%4]))
    lengths.push(distance(points[0],points[2])/Math.SQRT2,distance(points[1],points[3])/Math.SQRT2)
    // A warped or differently scaled print can pull the fitted plane towards
    // itself. Measure its black edge again using only the other prints.
    const heldOut=tag.corners.map(rectify(tags.filter(t=>t!==tag),size))
    const heldOutSize=mean(heldOut.map((p,i)=>distance(p,heldOut[(i+1)%4])))
    const widths=tag.corners.map((_,i)=>side(tag.corners,i))
    const span=Math.max(...widths)
    return {x:mean(points.map(p=>p.x)),z:mean(points.map(p=>p.z)),angle:Math.atan2(dz,dx),
      id:tag.id,heldOutSize,range:focalPx*size/span,incidence:Math.min(...widths)/span,
      sigma:Math.max(...lengths.map(l=>Math.abs(l-size)))}
  })
  const root=inverse(marks[0])
  if(!marks.every(m=>Number.isFinite(m.sigma)&&m.sigma<=size*.04)) throw Error('The prints disagree. Check equal size and flatness, then look more directly down.')
  const c=tags[0].corners
  const pixels=tags.flatMap(t=>t.corners)
  let station:Vec2|undefined
  if(image){
    // Estimated intrinsics are used for a sideways movement check only.
    // A pan or roll can move a print across the image without moving the lens.
    const world=pixels.map(p=>move(toFloor(p),root))
    const H=homographyDLT(world.map(p=>[p.x,p.z]),pixels)
    const [x,z]=cameraCenter(poseFromHomography(H,{...image,fx:focalPx,fy:focalPx,cx:image.width/2,cy:image.height/2,k1:0,k2:0}))
    station=[x,z]
  }
  return {marks:marks.map(m=>({...m,...move(m,root),angle:m.angle+root.angle})),pixels,size,station,
    centre:[mean(c.map(p=>p[0])),mean(c.map(p=>p[1]))],width:mean(c.map((_,i)=>side(c,i)))}
}

export function checkNextView(views:FloorView[],next:FloorView) {
  for(const view of views){
    if(view.size!==next.size || view.marks.length!==next.marks.length || view.marks.some((m,i)=>m.id!==next.marks[i].id))
      throw Error('Keep the same set of tags in each view.')
    const similar=edge(view.centre,next.centre)<view.width*.55 && Math.abs(view.width-next.width)<view.width*.12
    if(similar || (view.station && next.station && !(edge(view.station,next.station)>=.12)))
      throw Error('Take a larger step sideways for a different view. Keep every tag in frame.')
    // A moved interior print can leave the longest span exactly right. Reject
    // any pair for which both views cannot be within 6.35 mm of the same span.
    for(let i=0;i<next.marks.length;i++) for(let j=0;j<i;j++){
      const a=next.marks[i],b=next.marks[j]
      if(Math.abs(distance(a,b)-distance(view.marks[i],view.marks[j]))>2*.00635)
        throw Error(`The gap between tags ${b.id} and ${a.id} changed. Check both prints. Start over if either moved.`)
    }
  }
}

export function combineViews(views:FloorView[]) {
  if(views.length<3) throw Error('Take at least three views.')
  views.forEach((v,i)=>checkNextView(views.slice(0,i),v))
  const initial=views[0].marks.map((p,i)=>{
    const samples=views.map(v=>v.marks[i])
    const sizeRatio=mean(samples.map(a=>a.heldOutSize))/views[0].size
    if(!(Math.abs(sizeRatio-1)<=.015))
      throw Error('The black squares differ in size. Check each edge with a ruler and lay the prints flat.')
    const x=mean(samples.map(a=>a.x)),z=mean(samples.map(a=>a.z))
    const angle=Math.atan2(mean(samples.map(a=>Math.sin(a.angle))),mean(samples.map(a=>Math.cos(a.angle))))
    const scatter=1000*Math.sqrt(samples.reduce((s,a)=>s+distance(a,{x,z})**2,0)/(2*(samples.length-1)))
    const estimates=samples.map(a=>varianceMm({...a,views:samples.length,scatter}))
    const w=estimates.map(v=>1/v)
    const avg=(f:(s:ViewMark)=>number)=>mean(samples.map((s,j)=>f(s)*w[j]))/mean(w)
    const sigma=Math.max(.002, Math.sqrt(1/mean(w))/1000,mean(samples.map(a=>a.sigma))/2)
    if(!Number.isFinite(sigma)||sigma>.025 || samples.some(a=>Math.cos(a.angle-angle)<.995))
      throw Error('The views disagree. Check for a moved print and repeat from closer range.')
    return {id:p.id,x:avg(s=>s.x),z:avg(s=>s.z),angle,sigma}
  })
  return refineMap(initial,views)
}

/** Bundle adjustment on the detected corners. The lowest tag fixes the origin
 * and yaw, the measured square fixes scale. Fit one rigid pose per other print
 * and one free homography per capture, so a guessed FOV cannot scale the room.
 * A Huber loss limits the influence of isolated noisy corners. */
function refineMap(initial:FloorMark[],views:FloorView[]) {
  const h=views[0].size/2
  const square=[{x:-h,z:-h},{x:h,z:-h},{x:h,z:h},{x:-h,z:h}]
  const corners=(marks:FloorMark[])=>marks.flatMap(m=>square.map(p=>move(p,m)))
  const layout=(t:number[])=>initial.map((m,i)=>{
    const k=3*(i-1)
    return i===0 ? m : {...m,x:t[k],z:t[k+1],angle:t[k+2]}
  })
  const world:Vec2[]=corners(initial).map(p=>[p.x,p.z])
  const params=initial.slice(1).flatMap(m=>[m.x,m.z,m.angle])
  let t=params.concat(views.flatMap(v=>homographyDLT(world,v.pixels).slice(0,8)))
  function errors(t:number[]) {
    const pts=corners(layout(t))
    const e:number[]=[]
    views.forEach((v,i)=>{
      const k=params.length+i*8
      pts.forEach(({x,z},j)=>{
        const w=1+t[k+6]*x+t[k+7]*z
        e.push((t[k]*x+t[k+1]*z+t[k+2])/w-v.pixels[j][0],
          (t[k+3]*x+t[k+4]*z+t[k+5])/w-v.pixels[j][1])
      })
    })
    return e
  }
  const knee=.5
  const loss=(e:number[])=>e.reduce((s,r)=>s+(Math.abs(r)<knee ? r*r : knee*(2*Math.abs(r)-knee)),0)
  for(let i=0;i<6;i++){
    const e=errors(t)
    const weights=e.map(r=>Math.min(1,knee/Math.abs(r)))
    const J=t.map((_,j)=>errors(t.map((x,k)=>j===k?x+1e-6:x)).map((v,k)=>(v-e[k])/1e-6))
    const dot=(a:number[],b:number[])=>a.reduce((s,x,j)=>s+weights[j]*x*b[j],0)
    const delta=solve(J.map(a=>J.map(b=>dot(a,b))),J.map(a=>-dot(a,e)))
    if(!delta) break
    const next=t.map((x,j)=>x+delta[j])
    if(!(loss(errors(next))<loss(e))) break
    t=next
  }
  const fitted=layout(t)
  if(errors(t).some(e=>!Number.isFinite(e)||Math.abs(e)>2) ||
    fitted.some((m,i)=>distance(m,initial[i])>.01 || Math.cos(m.angle-initial[i].angle)<.995))
    throw Error('The corners disagree. Check that all tags are flat and still, then repeat.')
  return fitted
}

/** Keep the design frame fixed. Express the surveyed controls in that frame. */
export function mappedTags(map:FloorMap,height:number):TagPlacement[] {
  const t=inverse(map.placement)
  return map.marks.map(m=>{
    const p=move(m,t)
    return {id:m.id,size:map.size,plane:'floor',status:'surveyed',sigma:m.sigma,
      angle:map.placement.angle-m.angle,center:[p.x,-height,p.z]}
  })
}
export function longest(marks:FloorMark[]) {
  let a=marks[0],b=marks[1],span=0
  for(const p of marks) for(const q of marks) if(distance(p,q)>span){
    span=distance(p,q);a=p;b=q
  }
  return {a,b,span}
}
export function mapIssue(map:FloorMap,tolerance:number) {
  const valid=(p:Transform)=>p && [p.x,p.z,p.angle].every(v=>Number.isFinite(v)&&Math.abs(v)<=100)
  if(!map || map.version!==1 || !['camera','measured'].includes(map.method) || !valid(map.placement) ||
    !Number.isFinite(map.size)||map.size<.05||map.size>.3||!Array.isArray(map.marks) ||
    map.marks.length<4 || map.marks.length>8 || !map.marks.every(m=>valid(m)&&Number.isInteger(m.id)&&m.id>=0&&m.id<250&&
    Number.isFinite(m.sigma)&&m.sigma>=.001&&m.sigma<=.05)) return 'Check the coordinates and printed tag size.'
  const {a,b,span}=longest(map.marks)
  if(span<.6 || !map.marks.some(m=>Math.abs((m.x-a.x)*(b.z-a.z)-(m.z-a.z)*(b.x-a.x))>span*.25))
    return 'Spread the tags in both directions across the work area.'
  if(map.marks.some((p,i)=>map.marks.slice(i+1).some(q=>p.id===q.id || distance(p,q)<map.size*1.45)))
    return 'Separate overlapping prints and use unique numbers.'
  if(!Number.isFinite(map.baseline)||Math.abs(map.baseline-span)>Math.min(tolerance,.00635))
    return 'Check the longest span with a tape measure. Adjust the coordinates or scan again if it disagrees.'
  if(map.survey!==undefined && (map.method!=='camera' || !map.survey || !Number.isInteger(map.survey.views) ||
      map.survey.views<3 || !Number.isInteger(map.survey.model) || map.survey.model<1))
    return 'Check the camera survey record.'
  if(map.confirmedAt!==undefined && (typeof map.confirmedAt!=='string' || !Number.isFinite(Date.parse(map.confirmedAt))))
    return 'Check the placement confirmation date.'
}

/** The floor vertex with the most leverage about the control centroid.
 * This is a suggested independent check. It never participates in the fit. */
export function farCheck(lines: LayoutLine[], map: FloorMap) {
  const centre = { x: mean(map.marks.map(m => m.x)), z: mean(map.marks.map(m => m.z)) }
  let far: { label: string; index: number; x: number; z: number; span: number } | undefined
  for (const line of lines) {
    if (line.plane !== 'floor') continue
    for (const [index, [x,,z]] of line.pts.entries()) {
      const point = move({x,z}, map.placement)
      const span = distance(point, centre)
      if (!far || span > far.span) far = { label: line.label, index, ...point, span }
    }
  }
  return far
}
export function floorScene(session:SessionThing) {
  const f=session.features, map=f.site.properties.floorMap
  if(!map) return
  return {shapes:[],floorToCenter:f.site.properties.floorToCenter,tags:mappedTags(map,f.site.properties.floorToCenter),floorOnly:true}
}
export function defaultPlacement(marks:FloorMark[], centre:Point) {
  const p=centre
  return {x:mean(marks.map(a=>a.x))-p.x,z:mean(marks.map(a=>a.z))-p.z,angle:0}
}
