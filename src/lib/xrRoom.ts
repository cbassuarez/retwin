/// <reference types="webxr" />
import { Matrix4,Vector3 } from 'three'
import { snapHull, type Point, type Barrier } from './gridSnap'
import type { Hit } from './floorAim'

function normalToward(p:Point,eye:Point,x:number,z:number){
  const factor=((eye.x-p.x)*x+(eye.z-p.z)*z<0?-1:1)/Math.hypot(x,z)
  return {x:x*factor,z:z*factor}
}
type Sample={base:Point;normal:Point;lo:number;hi:number;first:number;last:number;count:number}

// The plane API is optional. In hit-test-only sessions keep finite, repeatedly
// observed wall strips. A single glimpse must never steer the layout.
export class XRRoom {
  private sightings:Sample[]=[]
  private raised:{x:number;z:number;y:number;first:number;last:number;count:number;barrier?:Barrier}[]=[]
  // Only current, observed geometry is printable. Collision tracking below
  // also keeps historical barriers, padded strips and raised furniture.
  private planeWalls: {a:Point;b:Point}[]=[]
  get observedWalls(){
    const walls=this.planeWalls.slice()
    for(const s of this.sightings){
      if(s.count<3||s.last-s.first<75||s.hi-s.lo<.04)continue
      const at=(t:number)=>({x:s.base.x+t*s.normal.z,z:s.base.z-t*s.normal.x})
      walls.push({a:at(s.lo),b:at(s.hi)})
    }
    return walls
  }
  private mapped=false
  private lastPlanes=new Map<XRPlane,Barrier[]>()
  private unavailable=false
  walls:Barrier[]=[]
  floors:Point[][]=[]
  valid=true
  private ray(hit:XRPose|null,eye:Hit,time:number){
    const m=hit?.transform.matrix
    if(!m || Math.abs(m[5])>.1 || Math.hypot(m[4],m[6])<.98)return
    const base={x:m[12],z:m[14]},normal=normalToward(base,eye,m[4],m[6])
    const match=this.sightings.find(s=>{
      const x=base.x-s.base.x,z=base.z-s.base.z
      const along=x*s.normal.z-z*s.normal.x
      return s.normal.x*normal.x+s.normal.z*normal.z>.998 &&
        Math.abs(x*s.normal.x+z*s.normal.z)<.018 && along>s.lo-.45 && along<s.hi+.45
    })
    if(!match){
      this.sightings=this.sightings.filter(s=>s.count>=3||time-s.last<500)
      if(this.sightings.length>=48){this.unavailable=true;return}
      this.sightings.push({base,normal,lo:0,hi:0,count:1,first:time,last:time})
    }else{
      const t=(base.x-match.base.x)*match.normal.z-(base.z-match.base.z)*match.normal.x
      match.lo=Math.min(match.lo,t);match.hi=Math.max(match.hi,t)
      if(time-match.last>25){match.count++;match.last=time}
    }
  }

  // A browser with hit tests alone can still see a step or a tabletop.
  // Remember only the small area actually sampled, never an invented edge.
  private sampleHeight(hit:XRPose|null,time:number,level:number){
    const m=hit?.transform.matrix
    if(!m||m[5]<.98||Math.abs(m[13]-level)<.04||Math.abs(m[13]-level)>1.8)return
    const x=m[12],z=m[14],y=m[13]
    this.raised=this.raised.filter(s=>s.barrier||time-s.last<400)
    const sample=this.raised.find(s=>Math.hypot(s.x-x,s.z-z)<.075&&Math.abs(s.y-y)<.025)
    if(!sample){
      if(this.raised.length>=96){this.unavailable=true;return}
      this.raised.push({x,z,y,first:time,last:time,count:1})
      return
    }
    if(sample.barrier||time-sample.last<25)return
    sample.last=time
    if(++sample.count<3||time-sample.first<75)return
    const obstacle=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>({x:sample.x+.08*u,z:sample.z+.08*v}))
    sample.barrier={a:obstacle[0],b:obstacle[1],normal:{x:0,z:1},obstacle}
  }

  observe(frame:XRFrame,space:XRReferenceSpace,eye:Hit,hit:XRPose|null,time:number,floorY?:number){
    this.ray(hit,eye,time)
    this.planeWalls=[]
    this.floors=[]
    this.walls=[]
    this.valid=!this.unavailable
    if(floorY==null)return
    const planes=frame.detectedPlanes
    // Once a device reports real planes, an unrelated table must not
    // silently become a floor just because its upper face is level.
    if (planes?.size) this.mapped=true
    if(!this.mapped)this.sampleHeight(hit,time,floorY)
    if(this.unavailable)this.valid=false
    for(const sample of this.raised)if(sample.barrier)this.walls.push(sample.barrier)
    if(planes){
      for(const plane of planes){
        const pose=frame.getPose(plane.planeSpace,space)
        if(!pose||pose.emulatedPosition||plane.polygon.length<3)continue
        const m=pose.transform.matrix
        if(!m.every(Number.isFinite)||plane.polygon.length>2048){this.valid=false;continue}
        const transform=new Matrix4().fromArray(m)
        const points=plane.polygon.map(v=>new Vector3(v.x,v.y,v.z).applyMatrix4(transform))
        if(points.some(p=>!Number.isFinite(p.x+p.y+p.z))){this.valid=false;continue}
        const y=points.map(p=>p.y-floorY)
        const low=Math.min(...y),high=Math.max(...y)
        const furniture=/table|chair|couch|seat|desk|bed|shelf|sofa|counter|cabinet/i.test(plane.semanticLabel??'')
        if(Math.abs(m[5])>.98&&low>=-.035&&high<=.035){
          if(furniture||/ceiling/i.test(plane.semanticLabel??''))continue
          this.floors.push(points.map(({x,z})=>({x,z})))
          this.mapped=true
        }else if(!furniture&&Math.abs(m[5])<.15&&low<1.8&&high>.04){
          const normal=normalToward(points[0],eye,m[4],m[6])
          const along=(p:Point)=>p.x*normal.z-p.z*normal.x
          let a=points[0],b=a
          for(const p of points){
            if(along(p)<along(a))a=p
            if(along(p)>along(b))b=p
          }
          if(along(b)-along(a)>.04){
            this.lastPlanes.set(plane,[{a,b,normal}])
            this.planeWalls.push({a,b})
          }
        }else if(low<1.8 && high>.04 && (furniture || (low>.04 && Math.abs(m[5])>.97))){
          // An observed tabletop or step is an obstacle, not more floor.
          // A tabletop has no observer-facing safe side. Keep one bounded
          // polygon so moving the camera cannot turn its interior into a floor.
          const obstacle=snapHull([points])
          if(obstacle.length<3){this.valid=false;continue}
          const [a,b]=obstacle
          const length=Math.hypot(b.x-a.x,b.z-a.z)
          const normal=length>0?{x:(b.z-a.z)/length,z:(a.x-b.x)/length}:{x:1,z:0}
          this.lastPlanes.set(plane,[{a,b,normal,obstacle}])
        }
      }
    }
    if(this.mapped && !this.floors.length)this.valid=false
    for(const barriers of this.lastPlanes.values())this.walls.push(...barriers)
    for(const s of this.sightings){
      if(s.count<3||s.last-s.first<75)continue
      const at=(t:number)=>({x:s.base.x+t*s.normal.z,z:s.base.z-t*s.normal.x})
      this.walls.push({a:at(s.lo-.08),b:at(s.hi+.08),normal:s.normal})
    }
    if(this.walls.length>192||this.floors.length>64)this.valid=false
  }
}
