import { describe, expect, it, vi } from 'vitest'
import {
  BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Float32BufferAttribute, Group,
  Matrix4, Mesh, MeshBasicMaterial, Points, PointsMaterial, Raycaster, RingGeometry, Vector3,
  PerspectiveCamera, Scene, ShaderMaterial, type WebGLRenderer, type Vector4,
} from 'three'
import { cameraTwin } from './cameraTwin'
import type { ScanMeta } from './session'

const plan = {center:{x:0,z:0}}
function makeScan(object: Group) {
  const meta: ScanMeta = {name:'fixture',id:'sample',toKey:new Matrix4().toArray(),visible:true,triangles:0,blobs:[]}
  return {object,meta}
}
const fromFront = (x:number,y:number) => new Raycaster(new Vector3(x,y,8),new Vector3(0,0,-1))
function pointLayer(group: Group | Points) {
  const points = group.children.find(o=>o instanceof Points)
  if (!(points instanceof Points)) throw Error('Missing point layer')
  return points
}

describe('source-faithful camera appearances',()=>{
  it('does not invent a twin for a plan without its local visual asset or placement',()=>{
    const scan = makeScan(new Group().add(new Mesh(new BoxGeometry())))
    delete scan.meta.toKey
    for (const input of [{scan,floorY:0},{floorY:0}]) {
      const view = cameraTwin(plan,input)
      expect(view.source).toBe('empty')
      expect(view.group.children).toHaveLength(0)
      expect(view.styles).toEqual([])
      expect(view.hit(fromFront(0,0))).toBe(false)
      view.dispose()
    }
  })

  it('keeps dense captured coordinates, colors, draw order and native attributes intact with a mesh present',()=>{
    const count = 200_001
    const xyz = new Float32Array(count*3), rgb = new Uint8Array(count*3)
    const indices = new Uint32Array(count)
    for (let i=0;i<count;i++) {
      xyz[i*3] = (i%512)/512 + 2
      xyz[i*3+1] = Math.floor(i/512)/512
      rgb[i*3] = i%251
      rgb[i*3+2] = 197
      indices[i] = count-i-1
    }
    const native = new BufferGeometry()
    native.setAttribute('position',new BufferAttribute(xyz,3))
    native.setAttribute('color',new BufferAttribute(rgb,3,true))
    native.setIndex(new BufferAttribute(indices,1))
    const cloud = new Points(native,new PointsMaterial())
    const release = vi.spyOn(native,'dispose')
    const drop = vi.spyOn(cloud.material,'dispose')
    const scan = makeScan(new Group().add(cloud,new Mesh(new BoxGeometry())))
    const view = cameraTwin(plan,{scan,floorY:0})
    expect(view.source).toBe('cloud')
    const copy = pointLayer(view.group)
    const g = copy.geometry
    expect(g.attributes.position.count).toBe(count)
    expect(g.attributes.position.array).toBe(xyz)
    expect(g.attributes.color.array).toBe(rgb)
    expect(g.attributes.color.normalized).toBe(true)
    expect(g.index!.array).toBe(indices)
    expect(g.attributes.radius).toBeUndefined()
    expect(copy.material.vertexColors).toBe(true)
    const depth = pointLayer(copy)
    const disposeDepth = vi.spyOn(depth.material,'dispose')
    expect(depth.geometry).toBe(g)
    expect(depth.material.colorWrite).toBe(false)
    expect(depth.material.depthWrite).toBe(true)
    expect(depth.renderOrder).toBeLessThan(copy.renderOrder)
    expect(view.group.children.filter(o=>o.visible)).toEqual([copy])
    expect(view.hit(fromFront(0,0))).toBe(false)
    view.style('surface')
    expect(view.hit(fromFront(0,0))).toBe(true)
    view.style('splat')
    view.dispose()
    expect(release).not.toHaveBeenCalled()
    expect(drop).not.toHaveBeenCalled()
    expect(disposeDepth).toHaveBeenCalledTimes(1)
    expect(native.index!.array[0]).toBe(count-1)
    expect(cloud.parent).toBe(scan.object)
  })

  it('applies a nested pose, row-major transform, source floor, plan center and anchor exactly once',()=>{
    const data = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([1,2,3],3))
    const cloud = new Points(data)
    cloud.position.set(1,0,1)
    const parent = new Group().add(cloud)
    parent.scale.setScalar(.5)
    parent.position.set(2,0,2)
    const scan = makeScan(new Group().add(parent))
    // Local (1,2,3) -> native (3,1,4) -> keyed (18,3,-4).
    scan.meta.toKey = [0,0,2,10, 0,2,0,1, -2,0,0,2, 0,0,0,1]
    scan.meta.section = {cut:.05,sourceHeight:1.7}
    const view = cameraTwin({center:{x:15,z:-5}},{scan,floorY:-1})
    const anchor = new Group().add(view.group)
    anchor.position.set(-2,0,1)
    anchor.updateMatrixWorld()
    const points = pointLayer(view.group)
    expect(view.styles).toEqual(['splat'])
    expect(new Vector3(1,2,3).applyMatrix4(points.matrixWorld).toArray()).toEqual([1,4.7,2])
    const eye = fromFront(1,4.7)
    const threshold = eye.params.Points.threshold
    expect(view.hit(eye)).toBe(true)
    expect(eye.params.Points.threshold).toBe(threshold)
    expect(view.hit(fromFront(1.3,4.7))).toBe(false)
    view.opacity(0)
    expect(points.visible).toBe(false)
    expect(view.hit(eye)).toBe(false)
    view.opacity(.5)
    expect(points.visible).toBe(true)
    anchor.visible=false
    expect(view.hit(eye)).toBe(false)
    view.dispose()
    expect(anchor.children).toHaveLength(0)
    expect(cloud.position.toArray()).toEqual([1,0,1])
  })

  it('renders oriented Gaussian attributes and sorts only a private index when the camera turns',()=>{
    const g = new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute([0,0,-1, 0,0,-3, 0,0,-2],3))
    g.setAttribute('splatScale',new Float32BufferAttribute([.04,.01,.02, .03,.02,.01, .03,.03,.01],3))
    g.setAttribute('splatRotation',new Float32BufferAttribute([0,0,0,1, 0,0,.6,.8, 0,0,0,1],4))
    g.setAttribute('splatOpacity',new Float32BufferAttribute([1,.8,0],1))
    const scan = makeScan(new Group().add(new Points(g)))
    const view = cameraTwin(plan,{scan,floorY:0})
    expect(view.source).toBe('gaussian')
    const p = pointLayer(view.group)
    const renderer = {getCurrentViewport:(v: Vector4)=>v.set(0,0,390,845)} as WebGLRenderer
    const camera = new PerspectiveCamera()
    const update = () => p.onBeforeRender(renderer,new Scene(),camera,p.geometry,p.material,new Group())
    update()
    expect(p.material).toBeInstanceOf(ShaderMaterial)
    expect(p.material.defines.GAUSSIAN).toBe(1)
    expect(Array.from(p.geometry.index!.array)).toEqual([1,2,0])
    camera.rotateY(Math.PI)
    camera.updateMatrixWorld()
    update()
    expect(Array.from(p.geometry.index!.array)).toEqual([0,2,1])
    expect(g.index).toBeNull()
    expect(p.geometry.attributes.splatRotation.array).toBe(g.attributes.splatRotation.array)
    view.dispose()
  })

  it('samples triangle area deterministically and uses real two-sided hit surfaces in every style',()=>{
    const surface = new Mesh(new RingGeometry(.4,1,64),new MeshBasicMaterial({side:DoubleSide}))
    const scan = makeScan(new Group().add(surface))
    const view = cameraTwin(plan,{scan,floorY:0})
    const repeat = cameraTwin(plan,{scan,floorY:0})
    const points = pointLayer(view.group)
    const xyz = points.geometry.attributes.position
    expect(xyz.count).toBeGreaterThan(5000)
    expect(xyz.array).toEqual(pointLayer(repeat.group).geometry.attributes.position.array)
    const v = new Vector3()
    for (let i=0;i<xyz.count;i++){
      v.fromBufferAttribute(xyz,i)
      if (v.z!==0 || v.length()<.399 || v.length()>1.001) throw Error('A synthetic point left the actual ring')
    }
    expect(view.source).toBe('mesh')
    const anchor = new Group().add(view.group)
    const matrix = anchor.matrix.clone()
    for (const mode of view.styles) {
      view.style(mode)
      expect(view.hit(fromFront(0,0))).toBe(false)
      expect(view.hit(fromFront(.8,0))).toBe(true)
      expect(view.hit(new Raycaster(new Vector3(.8,0,-2),new Vector3(0,0,1)))).toBe(true)
      view.opacity(0)
      expect(view.hit(fromFront(.8,0))).toBe(false)
      view.opacity(.66)
      expect(points.material.uniforms.visibility.value).toBe(.66)
      expect(anchor.matrix.equals(matrix)).toBe(true)
    }
    const dispose = vi.spyOn(points.geometry,'dispose')
    view.dispose()
    view.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
    repeat.dispose()
  })
})
