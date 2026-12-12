// A synthetic floor at known scale. Both the projection and browser tests use
// these poses. No tag positions, poses or IDs are supplied to the detector.
import { intrinsicsFromHfov, project } from '../src/lib/camera'
import { m3, v3, type Vec2, type Vec3 } from '../src/lib/linalg'
import { floorScene, longest, type FloorMap } from '../src/lib/floorMap'
import { newSession } from '../src/lib/session'
import { tagCorners } from '../src/lib/scene'
import { renderScene } from '../src/lib/render'

const K=intrinsicsFromHfov(1220,960,72)
const marks=[[0,0],[1.25,0],[0,.85],[1.1,.81]].map(([x,z],i)=>({x,z,id:[27,34,48,55][i],angle:i*.09,sigma:.002}))
const map:FloorMap={method:'camera',version:1,size:.15,marks,baseline:longest(marks).span,placement:{x:.61,z:-.7,angle:0}}
const s=newSession('wall')
s.features.site.properties.floorMap=map
const scene=floorScene(s)!
const h=scene.floorToCenter
function frame(x:number) {
  const eye:Vec3=[x,1.68-h,1.9]
  const z=v3.normalize(v3.sub([0,-h,1.15],eye))
  const right=v3.normalize(v3.cross(z,[0,-1,0]))
  const R=[...right,...v3.cross(z,right),...z]
  const pose={R,t:v3.scale(m3.mulVec(R,eye),-1)}
  const tags=scene.tags.map(t=>({id:t.id,refined:true,hamming:0,corners:tagCorners(t).map(p=>project(K,pose,p) as Vec2)}))
  return {pose,eye,tags}
}

export { K, scene, marks, map, frame, s, h }
export function pixels(x: number) {
  return renderScene(scene, K, frame(x).pose, { supersample: 2 }).data
}
