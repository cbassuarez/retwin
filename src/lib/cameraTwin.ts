import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, EdgesGeometry, Float16BufferAttribute, Group, InterleavedBuffer,
  InterleavedBufferAttribute, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, Points,
  ShaderMaterial, Vector3, type IUniform, type Raycaster,
} from 'three'
import { cameraPoints, isGaussian } from './cameraPoints'
import { projectedSamples, splatProbes } from './splatContrast'
import { gaussianHit } from './gaussianHit'
import { previewFrame } from './previewFrame'
import type { RoomGuide } from './roomGuide'
import type { LocalTwin } from './surveyGrid'

export type CameraStyle = 'splat' | 'surface' | 'wireframe'
export type CameraSource = 'mesh' | 'cloud' | 'gaussian' | 'empty'
type Part = { geometry: BufferGeometry; matrix: Matrix4 }
type Levels = [number, number]

// Renderer-owned wrappers share immutable array storage, never GPU handles.
// Disposing a camera view cannot release buffers used by the source inspector.
function attribute(a: BufferAttribute | InterleavedBufferAttribute) {
  if (a instanceof InterleavedBufferAttribute) {
    return new InterleavedBufferAttribute(new InterleavedBuffer(a.data.array, a.data.stride), a.itemSize, a.offset, a.normalized)
  }
  if (a instanceof Float16BufferAttribute) return a.clone()
  return new BufferAttribute(a.array, a.itemSize, a.normalized)
}
function geometryFor(src: BufferGeometry, cloud: boolean) {
  const g = new BufferGeometry()
  const keys = ['position']
  if (cloud) {
    if (src.attributes.color) keys.push('color')
    if (isGaussian(src)) keys.push('splatScale','splatRotation','splatOpacity')
  }
  for (const name of keys) g.setAttribute(name, attribute(src.attributes[name]))
  if (src.index) g.setIndex(new BufferAttribute(src.index.array, 1))
  g.setDrawRange(src.drawRange.start, src.drawRange.count)
  return g
}

// Read each triangle in the same metric frame used by the tape. Systematic
// area sampling avoids concentrating dots on highly tessellated parts.
function triangles(parts: Part[], visit:(a:Vector3,ab:Vector3,ac:Vector3,area:number)=>void) {
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3()
  for (const {geometry:g, matrix} of parts) {
    const {position} = g.attributes, {index,drawRange} = g
    const end = Math.min(drawRange.start + drawRange.count, index?.count ?? position.count)
    for (let i = drawRange.start; i + 2 < end; i += 3) {
      a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix)
      b.fromBufferAttribute(position, index ? index.getX(i+1) : i+1).applyMatrix4(matrix).sub(a)
      c.fromBufferAttribute(position, index ? index.getX(i+2) : i+2).applyMatrix4(matrix).sub(a)
      const area = n.crossVectors(b, c).length() * .5
      if (area > 0 && Number.isFinite(area)) visit(a,b,c,area)
    }
  }
}

function samples(parts: Part[]) {
  let area = 0, bottom = Infinity, top = -Infinity
  triangles(parts,(a,b,c,size) => {
    area += size
    bottom = Math.min(bottom,a.y,a.y+b.y,a.y+c.y)
    top = Math.max(top,a.y,a.y+b.y,a.y+c.y)
  })
  if (!Number.isFinite(area) || area <= 0) return
  // Only synthesized display samples have a budget. Captured points bypass it.
  const count = Math.min(160_000, Math.max(256,Math.ceil(area*2450)))
  const positions = new Float32Array(3*count), radii = new Float32Array(count)
  const spacing = area/count, diameter = Math.sqrt(spacing)*2.14
  const p = new Vector3()
  let cursor = 0, written = 0, seed = 4982
  const random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296)
  triangles(parts, (a,b,c,size) => {
    cursor += size
    while (written < count && (written+.5)*spacing <= cursor) {
      let x = random(), y = random()
      if (x+y > 1) { x=1-x; y=1-y }
      p.copy(a).addScaledVector(b,x).addScaledVector(c,y).toArray(positions,written*3)
      radii[written++] = diameter*(1+random())
    }
  })
  const g = new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(positions,3))
  g.setAttribute('radius',new BufferAttribute(radii,1))
  return { g, levels:[bottom, Math.max(.001,top-bottom)] as Levels }
}

function glass(matrix: Matrix4, levels: Levels, visibility: IUniform<number>) {
  // Shader contours are in metric object space. They follow the twin, while
  // the tracked floor grid remains independently attached to the room.
  const m = new ShaderMaterial({
    side: DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
    uniforms: { frame: {value:matrix}, levels: {value:levels}, wire: {value:false}, visibility },
    vertexShader: `
      uniform mat4 frame;
      varying vec3 metric;
      varying vec3 eye;
      void main(){
        metric = (frame * vec4(position,1.)).xyz;
        vec4 v = modelViewMatrix * vec4(position,1.);
        eye = -v.xyz;
        gl_Position = projectionMatrix * v;
      }
    `,
    fragmentShader: `
      varying vec3 metric;
      varying vec3 eye;
      uniform vec2 levels;
      uniform bool wire;
      uniform float visibility;
      float line(float t) {
        float px = max(.0001,fwidth(t));
        return (1.-smoothstep(.15,1.15,abs(fract(t+.5)-.5)/px))*(1.-smoothstep(.10,.3,px));
      }
      void main(){
        vec3 v = normalize(eye);
        vec3 n = normalize(cross(dFdx(eye),dFdy(eye)));
        vec3 r = reflect(-v,n);
        float rim = pow(1.-min(abs(dot(n,v)),1.),2.);
        float h = clamp((metric.y-levels.x)/levels.y,0.,1.);
        float sky = smoothstep(-.25,.45,r.y);
        float wash = exp(-abs(r.x+.22*r.y+.55)*10.);
        vec3 color = mix(vec3(.025,.27,.68),vec3(.41,.84,1.),.12+.52*h+.28*sky);
        color = mix(color,vec3(.8,.965,1.),.32*rim+.34*wash+.16*sky);
        float alpha = .50+.16*rim+.09*wash;
        if (wire) {
          vec3 q = metric/.2;
          vec3 tangent = 1.-abs(normalize(cross(dFdx(metric),dFdy(metric))));
          vec3 lines = vec3(line(q.x),line(q.y),line(q.z))*smoothstep(vec3(.025),vec3(.35),tangent);
          float ink = max(lines.x,max(lines.y,lines.z));
          color = mix(color,vec3(.005,.255,.585),ink);
          alpha = mix(.16+.16*rim,.89,ink);
        }
        gl_FragColor = vec4(color,visibility*alpha*mix(.24,1.,smoothstep(.005,.04,abs(metric.y))));
      }
    `,
  })
  return m
}

function attach<T extends Mesh|Points|LineSegments>(parent: Group, part: T, matrix?:Matrix4) {
  if (matrix) {
    part.matrixAutoUpdate = false
    part.matrix.copy(matrix)
  }
  part.renderOrder = -2
  parent.add(part)
  return part
}

export function cameraTwin(plan: Pick<RoomGuide,'center'>, {scan,floorY}: LocalTwin) {
  const group = new Group(), visibility = {value:1}
  const meshes:Part[] = [], clouds:Part[] = []
  if (scan?.meta.toKey) {
    const { placement } = previewFrame(scan.meta, floorY)
    placement.elements[12] -= plan.center.x
    placement.elements[14] -= plan.center.z
    scan.object.updateWorldMatrix(true,true)
    scan.object.traverseVisible(node => {
      if (!(node instanceof Mesh || node instanceof Points)) return
      const g = node.geometry as BufferGeometry
      if (!g.attributes.position?.count || g.drawRange.count === 0 || g.index?.count===0) return
      const part = {geometry:geometryFor(g,node instanceof Points), matrix:new Matrix4().multiplyMatrices(placement,node.matrixWorld)}
      if (node instanceof Points) clouds.push(part)
      else meshes.push(part)
    })
  }
  const sample = !clouds.length && meshes.length ? samples(meshes) : undefined
  const source: CameraSource = clouds.length ? (clouds.some(p=>isGaussian(p.geometry)) ? 'gaussian' : 'cloud')
    : sample ? 'mesh' : 'empty'
  const styles: CameraStyle[] = source==='empty' ? [] : meshes.length ? ['splat','surface','wireframe'] : ['splat']
  // Plain RGB point clouds retain their recorded colors. The placement
  // renderer opts into contrast only after the source thumbnails are drawn.
  const splatInk = new Color(0)
  const adaptive = sample ? [{geometry:sample.g,matrix:new Matrix4()}]
    : clouds.filter(({geometry:g})=>isGaussian(g) || !g.attributes.color)
  const probes = splatProbes(adaptive)
  const points = clouds.map(p=>attach(group,cameraPoints(p.geometry,visibility,splatInk),p.matrix))
  if (sample) points.push(attach(group,cameraPoints(sample.g,visibility,splatInk,sample.levels)))
  const levels: Levels = sample?.levels ?? [0,2]
  const panels = meshes.map(p=>attach(group,new Mesh(p.geometry, glass(p.matrix,levels,visibility)),p.matrix))
  // Small CAD files benefit from crisp cut-edge highlights. A scanned mesh's
  // millions of irregular edges would obliterate the interior and stall AR.
  const vertices = meshes.reduce((n,p)=>n+(p.geometry.index?.count ?? p.geometry.attributes.position.count),0)
  // A compact solid paired with Gaussians also tells us which parts of the
  // tape sit behind it. Write depth after blending the splats so the far
  // tape can recede without filling any holes in the visible point layer.
  const masks = source==='gaussian' && vertices<=30000 ? meshes.map(({geometry,matrix})=>{
    const mask=attach(group,new Mesh(geometry,new MeshBasicMaterial({
      colorWrite:false, depthWrite:true, transparent:true, side:DoubleSide, forceSinglePass:true,
    })),matrix)
    mask.renderOrder=-1
    return mask
  }) : []
  const contours:LineSegments<EdgesGeometry, LineBasicMaterial>[] = []
  if (vertices <= 30000) for (const {geometry,matrix} of meshes) {
    if (!geometry.attributes.position.count) continue
    const edges = new EdgesGeometry(geometry, 28)
    const material = new LineBasicMaterial({transparent:true,depthWrite:false})
    contours.push(attach(group,new LineSegments(edges,material),matrix))
  }
  const ink = new Color(0xcff8ff), section = new Color(0x1058aa)
  let selected: CameraStyle = 'splat', disposed = false
  function style(value: CameraStyle) {
    if (!styles.includes(value) || disposed) return
    selected = value
    for (const p of points) p.visible = visibility.value>0 && value==='splat'
    for (const mask of masks) mask.visible=visibility.value>0 && value==='splat'
    for (const m of panels) {
      m.visible = visibility.value>0 && value!=='splat'
      m.material.uniforms.wire.value = value==='wireframe'
    }
    for (const edge of contours) {
      edge.visible = visibility.value>0 && (!clouds.length || value!=='splat')
      edge.material.color = value==='wireframe' ? section : value==='splat' && splatInk.getHex() ? splatInk : ink
    }
  }
  function tint(rgb:number) {
    if (splatInk.getHex()===rgb) return
    splatInk.setHex(rgb)
    if (selected==='splat') for (const edge of contours) edge.material.color = splatInk
  }
  function backdrop(projectionView: Matrix4) {
    if (!probes.length || selected!=='splat' || !visibility.value || disposed) return []
    for (let node:typeof group.parent = group; node; node=node.parent) if (!node.visible) return []
    group.updateWorldMatrix(true,false)
    return projectedSamples(probes, new Matrix4().multiplyMatrices(projectionView,group.matrixWorld))
  }
  function opacity(value: number) {
    const hidden = visibility.value===0
    visibility.value = Number.isFinite(value) ? Math.max(0, Math.min(1,value)) : 0
    // Stop sorting and drawing hidden samples. The group itself is reserved
    // for parent tracking visibility and must never be re-enabled by a fade.
    if (hidden !== (visibility.value===0)) style(selected)
    for (const edge of contours) edge.material.opacity = .9*visibility.value
  }
  function hit(ray: Raycaster, touch?: { projectionView: Matrix4; x: number; y: number }) {
    if (disposed || visibility.value <= .001) return false
    for (let node:typeof group.parent = group; node; node=node.parent) if (!node.visible) return false
    group.updateWorldMatrix(true,true)
    // Raycast the original triangles, even when dots are representing them.
    // Bounding boxes would catch empty doorways and holes.
    if (selected!=='splat' || !clouds.length) return panels.some(p=>ray.intersectObject(p,false).length>0)
    const threshold = ray.params.Points.threshold
    try {
      for (const p of points) {
        if (touch && isGaussian(p.geometry)) {
          const [w,h] = p.material.uniforms.viewport.value
          const clip = new Matrix4().multiplyMatrices(touch.projectionView,p.matrixWorld)
          if (gaussianHit(p.geometry,clip,w,h,touch.x,touch.y)) return true
          continue
        }
        // THREE's default 1 m point threshold can span an entire opening.
        ray.params.Points.threshold = Math.min(threshold,.018) / Math.max(1e-8,p.matrixWorld.getMaxScaleOnAxis())
        const g = p.geometry
        if (ray.intersectObject(p,false).some(({index})=>index!==undefined &&
          (!g.attributes.splatOpacity || g.attributes.splatOpacity.getX(index)>.001) &&
          (g.attributes.color?.itemSize!==4 || g.attributes.color.getW(index)>.001))) return true
      }
      return false
    } finally { ray.params.Points.threshold = threshold }
  }
  style(selected)
  opacity(1)
  return {group,source,styles,style,opacity,hit,backdrop,tint,hasMask:masks.length>0,
    get occlusion(){return selected==='splat'?visibility.value:0},dispose() {
    if (disposed) return
    disposed = true
    group.removeFromParent()
    for (const obj of [...panels,...points,...contours]) {
      obj.geometry.dispose()
      obj.material.dispose()
    }
    for (const mask of masks) mask.material.dispose()
    group.clear()
  }}
}
