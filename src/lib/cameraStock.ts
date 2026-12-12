import { snapHull } from './gridSnap'
import type { RoomGuide } from './roomGuide'
import type { SessionThing } from './session'
import { laneGeometry, type TapeStock } from './tape'

const listeners=new WeakMap<HTMLElement,(stock:TapeStock)=>boolean>()
// A calibrated rim can be larger than the visible reference shape. Apply
// the same clearance as Setup at the existing height before editing the walk.
export function clearsCameraRim(session:SessionThing) {
  const {site,twin}=session.features
  const scans=twin.properties.scans
  const fit=scans.length===1 && session.attributes.profileId==='rim' && scans[0].keyFit
  if(!fit)return true
  const radius=fit.calibration ? fit.calibration.diameter/2 : fit.radius ?? 0
  return site.properties.floorToCenter > radius + site.properties.tapeWidth
}

export function changeCameraTape(root:HTMLElement, stock:TapeStock){
  return listeners.get(root)?.(stock)??false
}
export function registerCameraTape(root:HTMLElement,apply:(stock:TapeStock)=>boolean,signal:AbortSignal){
  listeners.set(root,apply)
  signal.addEventListener('abort',()=>{
    if(listeners.get(root)===apply)listeners.delete(root)
  },{once:true})
}

export function cameraFootprint(plan:RoomGuide){
  return [snapHull(plan.runs.flatMap(run=>run.band.map(edge=>edge.map(([x,,z])=>({
    x:x-plan.center.x,z:z-plan.center.z
  })))))]
}

// The adhesive band may change. Its reference path and all plan observations
// are immutable. Never silently replace an intentional mix of different rolls.
export function withCameraStock(plan:RoomGuide,stock:TapeStock):RoomGuide|null{
  if(!plan.runs.length||!(stock.width>0&&stock.width<=1)||stock.color.length!==3||
    !stock.color.every(x=>Number.isFinite(x)&&x>=0&&x<=255))return null
  const first=plan.runs[0]
  if(plan.runs.some(run=>run.width!==first.width||run.color.some((c,i)=>c!==first.color[i])||
      run.stockId!==first.stockId))return null
  const runs=plan.runs.map(run=>{
    const {band}=laneGeometry(run.line.pts,'floor',run.side,stock.width,run.line.lane?.towards)
    return {...run,band,width:stock.width,color:stock.color,stockId:stock.id}
  })
  if(runs.some(run=>run.band.some(edge=>edge.some(vertex=>!vertex.every(Number.isFinite)))))return null
  return {...plan,runs}
}
