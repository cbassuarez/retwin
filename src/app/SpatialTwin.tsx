import { modelFrames } from './pageLayers'
import { t as tr } from '../i18n'
import { surveyGrid } from '../lib/surveyGrid'
import { disposeRoom } from '../lib/roomMesh'
import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Eye, RotateCcw, Play } from 'lucide-react'
import type { LiveScan } from './ctx'
import type { Placement } from '../lib/preparation'
import type { SessionThing } from '../lib/session'
import { laneGeometry, stockById, type LaneSide } from '../lib/tape'
import { previewFrame } from '../lib/previewFrame'
import { useReducedMotion } from './motion'

type Props = {
  session: SessionThing; scan?: LiveScan; choices?: Placement[]; selected?: number
  onChoose?:(i:number)=>void; focus:number; onFocus:(i:number)=>void
  onEdge?:(s:LaneSide)=>void; excluded?:number[]; watch?:number[]
  onFallback:()=>void; replay?:boolean
}
const V = T.Vector3
const flat = {transparent:true,depthTest:false,depthWrite:false}
function line(points:T.Vector3[], color:number, dashed=false) {
  const g = new T.BufferGeometry().setFromPoints(points)
  const m = dashed ? new T.LineDashedMaterial({...flat,color,dashSize:.025,gapSize:.025}) : new T.LineBasicMaterial({...flat,color})
  const obj = new T.Line(g,m)
  obj.computeLineDistances()
  obj.renderOrder = 6
  return obj
}
function dispose(group:T.Object3D) {
  group.traverse(o=>{
    if(o instanceof T.Mesh || o instanceof T.Line) {
      o.geometry.dispose()
      o.material.dispose()
    }
  })
  group.clear()
}

// The camera stays in the first source frame even when another reference wins.
// Transform the alternatives back through the file, never fit one tape to another.
function spatial(canvas:HTMLCanvasElement,loupe:HTMLCanvasElement,props:Props,still:boolean,lost:()=>void) {
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const scene=new T.Scene(), twin=new T.Group(), guides=new T.Group(), keys=new T.Group()
  scene.add(twin,keys,guides)
  const floor=-props.session.features.site.properties.floorToCenter
  const activeScan=props.session.features.twin.properties.scans.find(m=>m.id===props.scan?.meta.id)
  const base=activeScan?.sourceScale || activeScan?.keyFit?.calibration || activeScan?.section?.sourceHeight != null
    ? activeScan : props.choices?.[0] ?? activeScan
  const initial = base?.toKey ? previewFrame(base,floor).placement : new T.Matrix4().makeTranslation(0,-floor,0)
  const frameFor=(item:Placement)=>initial.clone().multiply(new T.Matrix4().fromArray(item.toKey).transpose().invert())
  const bounds=new T.Box3()
  const surface:T.MeshBasicMaterial[]=[]
  const clay:T.ShaderMaterial[]=[]
  const clipping = new T.Plane(new V(0,-1,0),0)
  renderer.localClippingEnabled=true
  if(props.scan && base?.toKey) {
    props.scan.object.updateMatrixWorld(true)
    props.scan.object.traverse(o=>{
      if(!(o instanceof T.Mesh) || !o.geometry.attributes.position)return
      const g=new T.BufferGeometry()
      for (const k of ['position','uv']) if(o.geometry.attributes[k])g.setAttribute(k,o.geometry.attributes[k])
      g.setIndex(o.geometry.index)
      const src=Array.isArray(o.material)?o.material[0]:o.material
      const textured=src?.map && g.attributes.uv
      const shared={side:T.DoubleSide,transparent:true,clippingPlanes:[clipping]}
      const mat=textured ? new T.MeshBasicMaterial({...shared,map:src.map}) : new T.ShaderMaterial({
        side:T.DoubleSide,transparent:true,uniforms:{level:{value:1e4},alpha:{value:1}},
        vertexShader:'varying vec3 p; void main(){ p=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }',
        fragmentShader:`varying vec3 p;uniform float level,alpha;
          void main(){if(p.y>level) discard;
          vec3 n=normalize(cross(dFdx(p),dFdy(p)));
          float light=dot(n,normalize(vec3(-.4,.79,.62)));
          vec3 c=mix(vec3(.31,.405,.49),vec3(.9,.925,.955),.43+.54*light);
          gl_FragColor=vec4(c*(.72+.28*smoothstep(.0,.35,p.y)),alpha);}`
      })
      if(mat instanceof T.MeshBasicMaterial)surface.push(mat); else clay.push(mat)
      const mesh=new T.Mesh(g,mat)
      mesh.matrixAutoUpdate=false
      mesh.matrix.multiplyMatrices(initial,o.matrixWorld)
      mesh.renderOrder=1
      twin.add(mesh)
    })
    bounds.setFromObject(twin)
  }
  for (const l of props.session.features.layout.properties.lines)for(const [x,y,z] of l.pts)
    bounds.expandByPoint(new V(x,y-floor,z))
  if(bounds.isEmpty()) bounds.setFromCenterAndSize(new V(),new V(1,1,1))
  const target=bounds.getCenter(new V()), size=bounds.getSize(new V())
  const radius=Math.max(.6,size.length()), grid=surveyGrid(radius*5,radius*5,true)
  grid.position.set(target.x,0,target.z)
  grid.renderOrder=0
  scene.add(grid)
  const camera=new T.OrthographicCamera(-1,1,1,-1,.001,radius*28)
  camera.position.copy(target).addScaledVector(new V(.48,props.scan ? .77 : 1.1,1).normalize(),radius*5)
  // Fit what the lens sees. Sparse scan bounds may include empty corners.
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const projected=new T.Box3(), point=new V()
  const inv=camera.matrixWorldInverse
  for(const o of twin.children)if(o instanceof T.Mesh){
    const pos=o.geometry.attributes.position
    const m=new T.Matrix4().multiplyMatrices(inv,o.matrix)
    for(let i=0;i<pos.count;i++)projected.expandByPoint(point.fromBufferAttribute(pos,i).applyMatrix4(m))
  }
  for(const l of props.session.features.layout.properties.lines)for(const [x,y,z] of l.pts)
    projected.expandByPoint(point.set(x,y-floor,z).applyMatrix4(inv))
  const extent=projected.getSize(new V()), offset=projected.getCenter(new V())
  offset.z=0;offset.applyQuaternion(camera.quaternion)
  camera.position.add(offset)
  target.add(offset)
  const orbit=new OrbitControls(camera,canvas)
  orbit.target.copy(target)
  orbit.maxPolarAngle=Math.PI*.49
  orbit.minZoom=.32
  orbit.maxZoom=60
  orbit.update()
  orbit.saveState()
  let changing=-Infinity
  let current=props, start=performance.now(), raf=0, peeled=false, hover=-1, hand=false
  const opening=props.replay!==false && !!props.scan
  let finished=still || !opening
  const draw=()=>{
    if (raf) return
    raf=requestAnimationFrame(now=>{
      raf=0
      const t=finished ? 2 : (now-start)/1000
      const transition=T.MathUtils.smoothstep(now-changing,0,300)
      const amount=T.MathUtils.smoothstep(t,.47,1.44)
      const descent=T.MathUtils.smoothstep(t,.78,1.53)
      const intro=1-amount
      const alpha=peeled?.095:hand?.28:.52+.43*intro
      clipping.constant=peeled?.25:1e5
      for (const m of surface) {m.opacity=alpha;m.color.setScalar(.86+.14*intro)}
      for (const m of clay){ m.uniforms.level.value=clipping.constant;m.uniforms.alpha.value=alpha }
      const projection=current.session.features.twin.properties.scans[0]?.section?.cut ?? .05
      guides.position.y=projection*(1-descent)
      guides.visible=t>.42
      for(const obj of guides.children){
        if(obj instanceof T.Mesh && obj.userData.changes)
          obj.material.uniforms.fade.value=obj.userData.opacity*(.21+.79*transition)
        const geom=(obj as T.Mesh).geometry
        const n=geom.index?.count??geom.attributes.position.count
        const step=obj instanceof T.LineSegments?2:obj instanceof T.Mesh?3:1
        geom.setDrawRange(0,Math.ceil(n*amount/step)*step)
      }
      for(const obj of keys.children){
        const l=obj as T.Line<T.BufferGeometry,T.LineBasicMaterial>
        const active=l.userData.choice===current.selected
        const progress=T.MathUtils.smoothstep(t,0,.61)
        l.geometry.setDrawRange(0,Math.ceil(l.geometry.attributes.position.count*progress))
        l.material.opacity=hover===l.userData.choice ? 1 : active ? .96-.55*descent : .85
        if(l.userData.center) l.visible=progress>.94
      }
      try{renderer.render(scene,camera)}catch{lost();return}
      if(t<1.56||transition<1)draw()
      else if(!finished){finished=true; if(document.hasFocus()&&navigator.userActivation?.isActive) navigator.vibrate?.(10)}
    })
  }
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h)return
    renderer.setSize(w,h,false)
    const ppm=.88*Math.min(w/Math.max(.26,extent.x),Math.max(1,h-46)/Math.max(.26,extent.y))
    camera.left=-w/(2*ppm);camera.right=-camera.left;camera.top=(h-29)/(2*ppm);camera.bottom=camera.top-h/ppm
    camera.updateProjectionMatrix();draw()
  }
  const ro=new ResizeObserver(resize)
  ro.observe(canvas)
  resize()
  orbit.addEventListener('change',draw)
  canvas.addEventListener('webglcontextlost',lost)
  function update(p:Props){
    const before=current
    if(!still && (p.selected!==current.selected || p.session.features.layout.properties.lines.some((l,i)=>{
      const old=before.session.features.layout.properties.lines[i]
      return old?.lane?.side!==l.lane?.side || (old&&l.pts.length===old.pts.length&&l.pts[0].some((v,j)=>v!==old.pts[0][j]))
    })))changing=performance.now()
    current=p
    dispose(guides);dispose(keys)
    const f=p.session.features, s=f.site.properties, y=-s.floorToCenter
    const selected=p.selected??0, plan=p.choices?.[selected]
    const meta=f.twin.properties.scans.find(m=>m.id===p.scan?.meta.id)
    const A=plan && meta?.toKey ? frameFor({...plan,toKey:meta.toKey}) : new T.Matrix4()
    const view=(v:number[])=>{
      const a=new V(v[0],v[1],v[2]).applyMatrix4(A)
      a.y=v[1]-y
      return a
    }
    if(plan && p.choices&&!peeled){
      for(const i of [selected,...(plan.source?.alternatives??[])]){
        const candidate=p.choices[i], frame=frameFor(candidate)
        const active=i===selected, c=active ? 0x0069ed : 0xce5f0c
        const add=(points:T.Vector3[],dash=false,center=false)=>{
          const obj=line(points.map(v=>v.applyMatrix4(frame)),c,dash)
          obj.userData={choice:i,center};keys.add(obj)
        }
        const r=candidate.keyFit?.radius
        if(r){
          const support=candidate.source?.rimSupport
          // Two strokes grow around the supported ring. Unobserved arcs stay dashed.
          for(const sign of [1,-1]){
            const pts=(k:number)=>new V(r*Math.cos(k*Math.PI/108),r*Math.sin(k*Math.PI/108),0)
            let points=[pts(0)], dash=false
            for(let k=1;k<=108;k++){
              const index=Math.floor(((sign*(k-.5)+216)%216)*(support?.length??0)/216)
              const gap=support ? !support[index] : (candidate.keyFit?.coverageDeg??0)<350
              if(gap!==dash){if(points.length>1)add(points,dash);points=[pts(sign*(k-1))];dash=gap}
              points.push(pts(sign*k))
            }
            add(points,dash)
          }
          for(const v of [new V(.05,0,0),new V(0,.05,0)])add([v.clone().negate(),v],false,true)
        }else if(candidate.wallFit){
          const {start,end}=candidate.wallFit
          const edge=line([new V(...start),new V(...end)].map(v=>v.applyMatrix4(initial)),c)
          edge.userData.choice=i;keys.add(edge)
        }
      }
    }
    f.layout.properties.lines.forEach((l,i)=>{
      const stock=stockById(l.lane?.stockId??s.tapeStockId,s.customStock)
      const width=l.lane?.stockId && l.lane.stockId!==s.tapeStockId ? stock.width : s.measuredTapeWidth??s.tapeWidth??stock.width
      const {band}=laneGeometry(l.pts,l.plane,l.lane?.side??'center',width,l.lane?.towards)
      const excluded=p.excluded?.includes(i), focused=p.focus===i
      const warn=p.watch?.includes(i)
      const changes=warn ? plan?.source?.runs[i]?.segments : undefined
      const path=l.pts.map(view)
      const ref=line(path, excluded?0x778694:focused?0x0054ca:warn&&!changes?.length?0xb94700:0x25588f,excluded)
      ref.userData.run=i
      ref.material.opacity=excluded?.48:focused?1:.77
      guides.add(ref)
      if(excluded)return
      const coords:number[]=[],idx:number[]=[]
      for(let j=0;j<l.pts.length;j++){
        const a=j*2
        for(const side of band)coords.push(...view(side[j]).toArray())
        if(j)idx.push(a-2,a-1,a,a-1,a+1,a)
      }
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(coords,3))
      g.setIndex(idx)
      const color=new T.Color('rgb('+stock.color.join(',')+')')
      const mat=new T.ShaderMaterial({...flat,side:T.DoubleSide,uniforms:{ink:{value:color},fade:{value:p.focus>=0&&!focused?.36:1}},
        vertexShader:'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:`uniform vec3 ink;uniform float fade;varying vec3 p;
        void main(){float grain=fract(sin(dot(floor(p.xz*820.),vec2(12.9898,78.233)))*43758.54);
          gl_FragColor=vec4(ink*(.85+.22*grain)+.015*grain,fade);
          #include <colorspace_fragment>
        }`})
      const tape=new T.Mesh(g,mat)
      const old=before.session.features.layout.properties.lines[i]
      tape.userData.opacity=mat.uniforms.fade.value
      tape.userData.changes= !old || old.lane?.side!==l.lane?.side || old.pts.length!==l.pts.length ||
        l.pts.some((v,k)=>Math.hypot(v[0]-old.pts[k][0],v[2]-old.pts[k][2])>.0001)
      tape.renderOrder=focused?5:3
      guides.add(tape)
      if(!focused && changes?.length){
        const gaps=plan?.source?.runs[i]?.gaps
        const points=gaps ? gaps.flatMap(([j,a,b])=>j+1<path.length ?
          [path[j].clone().lerp(path[j+1],a),path[j].clone().lerp(path[j+1],b)] : []) :
          changes.flatMap(j=>j+1<path.length?[path[j],path[j+1]]:[])
        const traces=new T.LineSegments(new T.BufferGeometry().setFromPoints(points),
          new T.LineBasicMaterial({...flat,color:0xf87200}))
        traces.renderOrder=7;traces.userData.run=i;guides.add(traces)
      }
      if(focused || (warn && !changes?.length)){
        for(const edge of band){
          const outline=line(edge.map(view),focused?0x0092ff:0xe67405)
          outline.userData.run=i
          guides.add(outline)
        }
      }
    })
    draw()
  }
  function pick(e:PointerEvent){
    const r=canvas.getBoundingClientRect(), ray=new T.Raycaster()
    ray.params.Line.threshold=(camera.right-camera.left)*14/(r.width*camera.zoom)
    ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-2*(e.clientY-r.top)/r.height),camera)
    const hits=ray.intersectObjects([...keys.children,...guides.children].filter(o=>o instanceof T.Line))
    hits.sort((a,b)=>ray.ray.distanceSqToPoint(a.point)-ray.ray.distanceSqToPoint(b.point))
    const hit=hits[0]
    if(!hit)return
    const info=hit.object.userData
    if(info.choice!=null && current.choices?.[current.selected??0].source?.alternatives.length)return {choice:info.choice}
    const i=info.run as number
    if(i==null)return
    const p=ray.ray.intersectPlane(new T.Plane(new V(0,1,0),0),new V())
    let edge:LaneSide|undefined
    if(p && current.focus===i && current.onEdge){
      const ref=guides.children.find(o=>o.userData.run===i) as T.Line
      const verts=ref.geometry.attributes.position
      let nearest=Infinity
      for(let j=1;j<verts.count;j++){
        const a=new V().fromBufferAttribute(verts,j-1),b=new V().fromBufferAttribute(verts,j)
        const q=new T.Line3(a,b).closestPointToPoint(p,true,new V())
        const d=q.distanceTo(p)
        if(d<nearest){ nearest=d; edge=new V(0,1,0).cross(b.sub(a)).dot(p.clone().sub(q))>0?'left':'right' }
      }
    }
    return {i,edge}
  }
  let down:PointerEvent|undefined
  function inspect(e:PointerEvent){
    if(e.buttons && !down)return
    if(down && Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>6){cancel();return}
    const hit=pick(e)
    hover=hit?.choice??-1
    if(hit && (down || hover>=0)){
      const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top
      const ctx=loupe.getContext('2d')
      if(ctx){
        // Re-render the detail with the same transform and a tight frustum,
        // so two nearby physical edges stay distinct above the finger.
        const zoom=camera.clone()
        const across=(camera.right-camera.left)/camera.zoom
        const high=(camera.top-camera.bottom)/camera.zoom
        const midX=(camera.right+camera.left)/2+(x/rect.width-.5)*across
        const midY=(camera.top+camera.bottom)/2+(.5-y/rect.height)*high
        const half=across/rect.width*16
        zoom.zoom=1
        zoom.left=midX-half;zoom.right=midX+half
        zoom.top=midY+half;zoom.bottom=midY-half
        zoom.updateProjectionMatrix()
        renderer.render(scene,zoom)
        ctx.clearRect(0,0,240,240)
        ctx.drawImage(canvas,0,0,240,240)
        renderer.render(scene,camera)
        ctx.fillStyle='#ff7900';ctx.fillRect(116,116,8,8)
        loupe.style.left=Math.max(58,Math.min(rect.width-58,x))+'px'
        loupe.style.top=(y>138?y-80:y+82)+'px'
        loupe.hidden=false
      }
    } else loupe.hidden=true
    canvas.style.cursor=hit?'pointer':'grab'
    draw()
  }
  function begin(e:PointerEvent){if(!e.isPrimary){cancel();return} down=e;inspect(e)}
  function cancel(){down=undefined;loupe.hidden=true;hover=-1;draw()}
  function end(e:PointerEvent){
    const tap=down && e.isPrimary && Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)<6
    cancel()
    if(!tap)return
    const hit=pick(e)
    if(hit?.choice!=null)current.onChoose?.(hit.choice)
    else if(hit?.edge)current.onEdge?.(hit.edge)
    else current.onFocus(hit?.i??-1)
    if(hit && !still)navigator.vibrate?.(9)
  }
  canvas.addEventListener('pointerdown',begin)
  canvas.addEventListener('pointermove',inspect)
  canvas.addEventListener('pointerup',end)
  canvas.addEventListener('pointercancel',cancel)
  canvas.addEventListener('pointerleave',cancel)
  modelFrames.set(canvas, () => renderer.render(scene, camera))
  return {update,reset:()=>{orbit.reset();draw()},peel:(v:boolean)=>{peeled=v;draw()},
    spotlight:(v:boolean)=>{hand=v;draw()},
    play:()=>{if(!still){start=performance.now();finished=false;draw()}},
    dispose:()=>{
      modelFrames.delete(canvas)
      ro.disconnect();orbit.dispose()
      canvas.removeEventListener('pointerdown',begin);canvas.removeEventListener('pointerup',end)
      canvas.removeEventListener('pointermove',inspect);canvas.removeEventListener('pointerleave',cancel)
      canvas.removeEventListener('pointercancel',cancel);canvas.removeEventListener('webglcontextlost',lost)
      cancelAnimationFrame(raf)
      dispose(twin);dispose(guides);dispose(keys)
      disposeRoom(grid)
      renderer.dispose()
    }}
}
export default function SpatialTwin(props:Props){
  const canvas=useRef<HTMLCanvasElement>(null), detail=useRef<HTMLCanvasElement>(null)
  const engine=useRef<ReturnType<typeof spatial>>()
  const still=useReducedMotion()
  const [failed,fail]=useState(false), [peel,cut]=useState(false)
  const source=props.scan?.object
  const active=props.session.features.twin.properties.scans.find(m=>m.id===props.scan?.meta.id)
  const scale=active?.sourceScale?.factor ?? active?.keyFit?.calibration?.scale
  useEffect(()=>{
    if(!canvas.current||!detail.current)return
    try{engine.current=spatial(canvas.current,detail.current,props,still,()=>fail(true))}
    catch{fail(true)}
    return ()=>{engine.current?.dispose();engine.current=undefined}
  },[source,still,scale,active?.section?.sourceHeight])
  useEffect(()=>{const e=engine.current;e?.peel(peel);e?.update(props);e?.spotlight(props.focus>=0)},[props,peel,still])
  if(failed)return <div className="sp-fallback">{tr("3D view unavailable.")} <button onClick={props.onFallback}>{tr("Open drawing")}</button></div>
  return <div className="sp-model">
    <canvas ref={canvas} aria-label={tr("Full-size tape on the twin. Drag to orbit, pinch to zoom, tap an edge to select.")}/>
    <canvas ref={detail} width="240" height="240" className="sp-loupe" hidden aria-hidden/>
    <div className="sp-tools">
      {source && <button aria-pressed={peel} onClick={()=>cut(!peel)}><Eye size={16}/>{peel?tr("Show twin"):tr("Isolate tape")}</button>}
      {source&&!still&&<button title={tr("Replay projection")} aria-label={tr("Replay projection")} onClick={()=>engine.current?.play()}><Play size={16}/></button>}
      <button aria-label={tr("Reset view")} title={tr("Reset view")} onClick={()=>engine.current?.reset()}><RotateCcw size={16}/></button>
    </div>
  </div>
}
