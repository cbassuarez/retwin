import { describe, expect, it, vi } from 'vitest'
import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, Points,
  Vector3, type WebGLRenderer,
} from 'three'
import { cameraTwin } from './cameraTwin'
import { blueprint, citron, contrastScore, projectedSamples, sampleLimit, SplatContrast, splatProbes } from './splatContrast'
import { XRSplat } from './xrSplat'

const pixel = (rgb:number)=>new Uint8Array([rgb>>16,rgb>>8,rgb,255])
const score = (rgb:number)=>contrastScore(pixel(rgb),1)!
const identity = new Matrix4()
function placed(object:Group){
  const meta={id:'local',name:'test',blobs:[],triangles:0,visible:true,toKey:identity.toArray()}
  return cameraTwin({center:{x:0,z:0}},{floorY:0,scan:{object,meta}})
}

describe('splat contrast',()=>{
  it('distinguishes lighting and hue, scoring patches before averaging',()=>{
    expect(score(0x181818)).toBeGreaterThan(0)
    expect(score(0xeeeeee)).toBeLessThan(0)
    expect(score(blueprint)).toBeGreaterThan(0)
    expect(score(citron)).toBeLessThan(0)
    // Similar brightness, different hues.
    expect(score(0x4488ee)).toBeGreaterThan(0)
    expect(score(0xbb8844)).toBeLessThan(0)
    expect(contrastScore(new Uint8Array([...pixel(blueprint),...pixel(citron)]),2)).toBeCloseTo(0)
    expect(contrastScore(new Uint8Array(4),1)).toBeUndefined()
  })

  it('ignores noise, single flashes and missing frames before accepting a sustained change',()=>{
    const choice=new SplatContrast()
    expect(choice.choose(undefined,true)).toBe(blueprint)
    expect(choice.choose(.4,true)).toBe(citron)
    for(const s of [-.02,-.01,-.4,undefined,-.4,.2,-.4])expect(choice.choose(s,true)).toBe(citron)
    expect(choice.choose(-.4,true)).toBe(blueprint)
    expect(choice.choose(.4,false)).toBe(citron)
  })

  it('samples actual occupied cells, honoring draw range, transforms, visibility and clipping',()=>{
    const geometry=new BufferGeometry()
      .setAttribute('position',new Float32BufferAttribute([0,0,0, .5,0,0, .5,.5,0, -.5,.5,0],3))
      .setAttribute('splatOpacity',new Float32BufferAttribute([1,0,1,1],1))
      .setIndex([2,1,0,0,3])
    geometry.setDrawRange(1,3)
    const probes=splatProbes([{geometry,matrix:new Matrix4().makeTranslation(.5,-.5,0)}])
    expect(projectedSamples(probes,identity)).toEqual([.75,.25])
    expect(projectedSamples(probes,new Matrix4().makeTranslation(2,0,0))).toEqual([])
    expect(projectedSamples(probes,identity.clone().multiplyScalar(-1))).toEqual([])
    const dense=Array.from({length:4096},(_,i)=>new Vector3((i%64)/32-1,Math.floor(i/64)/32-1,0))
    expect(projectedSamples(dense,identity)).toHaveLength(2*sampleLimit)
  })

  it('spreads the probe budget across organized rows without favoring a single column',()=>{
    const xyz=new Float32Array(3*1024*32)
    for(let i=0;i<xyz.length/3;i++)xyz[i*3]=i%32
    const geometry=new BufferGeometry().setAttribute('position',new Float32BufferAttribute(xyz,3))
    const probes=splatProbes([{geometry,matrix:identity}])
    expect(probes).toHaveLength(1024)
    expect(new Set(probes.map(p=>p.x)).size).toBe(32)
  })

  it('reads only visible placed splats and follows the parent through a move',()=>{
    const twin=placed(new Group().add(new Mesh(new BoxGeometry())))
    const anchor=new Group().add(twin.group)
    expect(twin.backdrop(identity).length).toBeGreaterThan(0)
    anchor.position.x=2
    expect(twin.backdrop(identity)).toEqual([])
    anchor.position.x=0
    twin.style('surface')
    expect(twin.backdrop(identity)).toEqual([])
    twin.style('splat')
    twin.opacity(0)
    expect(twin.backdrop(identity)).toEqual([])
    twin.opacity(1)
    anchor.visible=false
    expect(twin.backdrop(identity)).toEqual([])
    twin.dispose()
  })

  it('uses the current XR view at a bounded rate, surviving camera revocation without changing the source',()=>{
    const geometry=new BufferGeometry()
      .setAttribute('position',new Float32BufferAttribute([0,0,0],3))
      .setAttribute('color',new Float32BufferAttribute([1,0,0],3))
      .setAttribute('splatScale',new Float32BufferAttribute([.03,.04,.02],3))
      .setAttribute('splatRotation',new Float32BufferAttribute([0,0,0,1],4))
      .setAttribute('splatOpacity',new Float32BufferAttribute([.8],1))
    const twin=placed(new Group().add(new Points(geometry)))
    const points=twin.group.children.find(o=>o instanceof Points)!
    const tint=()=>points.material.uniforms.splatInk.value.getHex()
    const view={camera:{width:640,height:480},projectionMatrix:identity.elements,
      transform:{inverse:{matrix:new Matrix4().makeTranslation(.5,0,0).elements}}}
    const pose={views:[view]} as unknown as XRViewerPose
    const binding={getCameraImage:vi.fn(():object|null=>({}))}
    const uniform2fv=vi.fn()
    const gl={createVertexArray:vi.fn(),isContextLost:()=>false,getUniformLocation:vi.fn(),uniform1i:vi.fn(),uniform2fv}
    const renderer={getContext:()=>gl,xr:{getBinding:()=>binding}} as unknown as WebGLRenderer
    const observer=new XRSplat({visibilityState:'visible'} as XRSession,renderer)
    let background=0x151515
    const gpu={dispose:vi.fn(),sample:vi.fn((_:unknown,configure:()=>void,reduce:(p:Uint8Array)=>number)=>{
      configure()
      return reduce(pixel(background))
    })}
    Object.assign(observer,{gpu})
    observer.observe(0,pose,twin)
    expect(uniform2fv).toHaveBeenCalledWith(undefined,[.75,.5])
    expect(tint()).toBe(citron)
    observer.observe(100,pose,twin)
    expect(gpu.sample).toHaveBeenCalledOnce()
    binding.getCameraImage.mockReturnValueOnce(null)
    observer.observe(250,pose,twin)
    expect(tint()).toBe(citron)
    background=0xfafafa
    observer.observe(500,pose,twin)
    observer.observe(750,pose,twin)
    expect(tint()).toBe(blueprint)
    expect(Array.from(geometry.attributes.color.array)).toEqual([1,0,0])
    observer.dispose()
    expect(gpu.dispose).toHaveBeenCalledOnce()
    twin.dispose()
  })
})
