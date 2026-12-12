import { BufferGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { chainSegments, lineLength, simplify } from './layout'
import type { Vec3 } from './linalg'
import { previewFrame } from './previewFrame'
import type { RoomGuide } from './roomGuide'
import type { ScanMeta } from './session'

export type LocalTwin = { scan?: {meta:ScanMeta;object:Group}; floorY:number }

function surface(root: Group, vertices:number[], color:number, opacity:number) {
  if (!vertices.length) return
  const g=new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(vertices,3))
  g.computeVertexNormals()
  const m=new MeshStandardMaterial({color,opacity,transparent:true,depthWrite:false,roughness:1})
  const sheet=new Mesh(g,m)
  sheet.renderOrder=-5+root.children.length
  root.add(sheet)
}

// The four subdivisions of the home drawing become real quarter meters.
// All vertices are in meters. Never scale a plan or parent it to the grid.
export function surveyGrid(width:number,depth:number,paper=false,camera=false){
  const root=new Group()
  root.name='Floor grid'
  const x=Math.min(24,Math.max(1,Math.ceil(width*2)/4))
  const z=Math.min(24,Math.max(1,Math.ceil(depth*2)/4))
  const rect=(to:number[],a:number,b:number,c:number,d:number,h:number)=>{
    to.push(a,h,b, a,h,d, c,h,b, c,h,b, a,h,d, c,h,d)
  }
  const wash:number[]=[],fine:number[]=[],major:number[]=[],crosses:number[]=[]
  rect(wash,-x,-z,x,z,0)
  for(let i=-x*4;i<=x*4;i++){
    const t=i/4,r=camera?(i%4?.0038:.007):(i%4?.0014:.0027)
    rect(i%4?fine:major,t-r,-z,t+r,z,.0002)
  }
  for(let i=-z*4;i<=z*4;i++){
    const t=i/4,r=camera?(i%4?.0038:.007):(i%4?.0014:.0027)
    rect(i%4?fine:major,-x,t-r,x,t+r,.0002)
  }
  if(!paper){
    const step=camera?.5:1
    for(let a=-Math.floor(x);a<=x;a+=step)for(let b=-Math.floor(z);b<=z;b+=step){
      const r=camera?.005:.002
      rect(crosses,a-.024,b-r,a+.024,b+r,.0004)
      rect(crosses,a-r,b-.024,a+r,b+.024,.0004)
    }
    if(!camera)surface(root,wash,0x0059bd,.115)
  }
  surface(root,fine,paper?0x0059bd:0xf8f7f1,paper?.105:.32)
  surface(root,major,paper?0x0059bd:0xf8f7f1,paper?.2:.66)
  surface(root,crosses,camera?0xffffff:0xbef21a,.94)
  return root
}

// Dense scans can contain many thousands of short edges in one horizontal
// slice. Join them before making ribbon triangles. Only the translucent
// visual uses this reduction, never the tape paths or placement tests.
class Section {
  private edges: [Vec3,Vec3][]=[]
  private strokes: {path:Vec3[];length:number}[]=[]

  add(a:Vector3,b:Vector3){
    this.edges.push([[a.x,a.y,a.z],[b.x,b.y,b.z]])
    if(this.edges.length>=4096)this.flush()
  }

  private flush(){
    if(!this.edges.length)return
    for(const line of chainSegments(this.edges,.00025)){
      // Keep recursion bounded even on long, ragged contours.
      for(let i=0;i<line.length-1;i+=512){
        const path=simplify(line.slice(i,i+513),.004)
        const length=lineLength(path)
        if(length>1e-5)this.strokes.push({path,length})
      }
    }
    this.edges=[]
    this.strokes.sort((a,b)=>b.length-a.length)
    // Prefer complete strips to a partial traversal of a large mesh.
    let count=0
    this.strokes=this.strokes.filter(({path})=>{
      if(count+path.length-1>2048)return false
      count+=path.length-1
      return true
    })
  }

  paths(){
    this.flush()
    // Suppress floating specks on coherent surfaces. A fragmented
    // scan may have only short sections, which must stay disconnected.
    const coherent=this.strokes.filter(s=>s.length>=.04)
    return (coherent.length ? coherent : this.strokes).map(s=>s.path)
  }
}

function ribbons(slices:Map<number,Section>,points:number[]){
  // Spread the USDZ vertex budget over all observed heights. Never connect
  // two disjoint strips or invent a segment at a missing level.
  const layers=Array.from(slices.values(),s=>s.paths())
  let left=9000
  for(let i=0;left>0&&layers.some(paths=>i<paths.length);i++){
    for(const paths of layers){
      const path=paths[i]
      if(!path||path.length-1>left)continue
      left-=path.length-1
      for(let j=1;j<path.length;j++){
        const [x,h,z]=path[j-1], [u,,v]=path[j]
        const lo=h-.003,hi=h+.003
        const offset=points.length
        points.push(x,lo,z,u,lo,v,x,hi,z,u,lo,v,u,hi,v,x,hi,z)
        for(let k=offset+15;k>=offset;k-=3)points.push(points[k],points[k+1],points[k+2])
      }
    }
  }
}

// Quick Look anchors to the lowest vertex. Preserve the floor at y=0 and
// add a translucent, texture-free copy of the actual scan above it. Avoid
// oversize ASCII USD assets by drawing real horizontal sections on dense
// scans. The full-resolution tape is a separate, unchanged mesh.
export function localModel(plan:RoomGuide,{scan,floorY}:LocalTwin){
  const root=surveyGrid(plan.width+.35,plan.depth+.35)
  if(!scan?.meta.toKey)return root
  const {placement}=previewFrame(scan.meta,floorY)
  placement.elements[12]-=plan.center.x
  placement.elements[14]-=plan.center.z
  scan.object.updateMatrixWorld(true)
  const points:number[]=[]
  const slices=new Map<number,Section>()
  let triangles=0
  scan.object.traverse(obj=>{
    if(obj instanceof Mesh)triangles+=(obj.geometry.index?.count??obj.geometry.attributes.position?.count??0)/3
  })
  const dense=triangles>32000
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  const p=new Vector3(),q=new Vector3()
  scan.object.traverse(obj=>{
    if(!(obj instanceof Mesh))return
    const geom=obj.geometry, pos=geom.attributes.position
    if(!pos)return
    const map=new Matrix4().multiplyMatrices(placement,obj.matrixWorld)
    const vertex=(v:Vector3,i:number)=>v.fromBufferAttribute(pos,geom.index?geom.index.getX(i):i).applyMatrix4(map)
    const count=geom.index?.count??pos.count
    for(let i=0;i+2<count;i+=3){
      vertex(a,i);vertex(b,i+1);vertex(c,i+2)
      const top=Math.max(a.y,b.y,c.y),bottom=Math.min(a.y,b.y,c.y)
      if(top<.02||bottom>6||!Number.isFinite(top+bottom))continue
      if(!dense){
        for(const v of [a,b,c])points.push(v.x,Math.max(0,v.y),v.z)
        continue
      }
      if(top-bottom<1e-6)continue
      for(let h=Math.max(.25,Math.ceil(bottom*4)/4);h<=6&&h<top;h+=.25){
        let n=0
        const cut=(u:Vector3,v:Vector3)=>{
          if((u.y>h)!==(v.y>h))(n++?q:p).lerpVectors(u,v,(h-u.y)/(v.y-u.y))
        }
        cut(a,b);cut(b,c);cut(c,a)
        if(n!==2||p.distanceToSquared(q)<1e-10)continue
        let slice=slices.get(h)
        if(!slice){slice=new Section();slices.set(h,slice)}
        slice.add(p,q)
      }
    }
  })
  if(dense)ribbons(slices,points)
  surface(root,points,0x0059bd,dense?.42:.17)
  return root
}
