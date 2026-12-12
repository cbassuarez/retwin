import { readFileSync } from 'node:fs'
import { Matrix4, Points } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { cameraTwin } from './cameraTwin'
import { loadScanFiles, meshSamples, oneScan, trianglesInFrame, type LoadedScan } from './loaders'
import { decodePoints } from './pointImport'

function preview({name, object, triangles}: LoadedScan) {
  const meta = { id:'test', name, visible:true, triangles, blobs:[], toKey:new Matrix4().toArray() }
  const view = cameraTwin({center:{x:0,z:0}}, {scan:{meta,object},floorY:0})
  const points = view.group.children.find(o=>o instanceof Points)
  if (!(points instanceof Points)) throw Error('Missing camera points')
  return {view, geometry:points.geometry}
}

function ply(names: string[], rows: string[]) {
  const fields = names.map(k=>'property '+(k.length===1 && 'rgb'.includes(k)?'uchar':'float')+' '+k)
  return new File([['ply','format ascii 1.0','element vertex '+rows.length,...fields,'end_header',...rows].join('\n')], 'example.PLY')
}

// Tiny binary glTF with a POINTS primitive, optionally sharing accessors
// with a separate TRIANGLES primitive in the same coordinate frame.
function glb(mesh: boolean) {
  const positions = new Float32Array([1,0,0, 0,2,0, 0,0,3])
  let json = JSON.stringify({
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0,translation:[.5,0,0]}],
    meshes:[{primitives:(mesh?[0,4]:[0]).map(mode=>({mode,attributes:{POSITION:0}}))}],
    accessors:[{bufferView:0,componentType:5126,type:'VEC3',count:3,min:[0,0,0],max:[1,2,3]}],
    bufferViews:[{buffer:0, byteLength:36}], buffers:[{byteLength:36}]
  })
  while (json.length % 4) json += ' '
  const file = new ArrayBuffer(json.length+64)
  new Uint32Array(file,0,5).set([0x46546c67,2,file.byteLength,json.length,0x4E4F534A])
  new Uint8Array(file,20,json.length).set(new TextEncoder().encode(json))
  new Uint32Array(file,20+json.length,2).set([36,0x004E4942])
  new Float32Array(file,28+json.length).set(positions)
  return new File([file], 'dots.glb')
}

describe('local point scan import',()=>{
  it('preserves XYZ order, missing faces and source RGB even with reordered properties',async()=>{
    const file = ply(['g','x','b','z','y','r'], ['128 1 0 -3 2 255','0 4 255 6 -5 0'])
    const loaded = await loadScanFiles([file])
    expect(loaded.triangles).toBe(0)
    expect(loaded.points).toBe(2)
    expect(trianglesInFrame(loaded.object)).toHaveLength(0)
    expect(meshSamples(loaded.object).P).toHaveLength(0)
    const {view,geometry} = preview(loaded)
    expect(view.source).toBe('cloud')
    expect(view.styles).toEqual(['splat'])
    expect([...geometry.attributes.position.array]).toEqual([1,2,-3,4,-5,6])
    expect([...geometry.attributes.color.array]).toEqual([1,expect.closeTo(.21586,5),0,0,0,1])
    view.dispose()
  })

  it.each([false,true])('accepts PCL camera metadata after binary vertices, little-endian %s',async little=>{
    const header = ['ply','format binary_'+(little?'little':'big')+'_endian 1.0','element vertex 1',
      'property double x','property float y','property float z','property uchar red','property uchar green','property uchar blue',
      'element camera 1','property int focal','end_header',''].join('\r\n')
    const raw = new DataView(new ArrayBuffer(23))
    raw.setFloat64(0,-2.5,little);raw.setFloat32(8,2.25,little);raw.setFloat32(12,8,little)
    raw.setUint8(16,255);raw.setUint8(17,4);raw.setUint8(18,0);raw.setInt32(19,96,little)
    const decoded = await decodePoints(new File([header,raw.buffer],'camera.ply'))
    expect([...decoded.position]).toEqual([-2.5,2.25,8])
    expect([...decoded.color!]).toEqual([1,expect.closeTo(.001214,5),0])
  })

  it('decodes log scale, WXYZ rotation, logit opacity and SH base color without using view-dependent coefficients',async()=>{
    const file = ply(['x','y','z','f_dc_0','f_dc_1','f_dc_2','f_rest_0','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'],
      ['0 3 -1 0 -3 3 105 0 0 0.693147 -0.693147 0 1 0 0'])
    const {view,geometry} = preview(await loadScanFiles([file]))
    expect(view.source).toBe('gaussian')
    expect([...geometry.attributes.splatOpacity.array]).toEqual([.5])
    expect([...geometry.attributes.splatScale.array]).toEqual([1,expect.closeTo(2),expect.closeTo(.5)])
    expect([...geometry.attributes.splatRotation.array]).toEqual([1,0,0,0])
    expect([...geometry.attributes.color.array]).toEqual([expect.closeTo(.214041,5),0,1])
    view.dispose()
  })

  it('reads the 32-byte SPLAT layout and preserves all shape and color attributes',async()=>{
    const bytes = new ArrayBuffer(32)
    new Float32Array(bytes,0,6).set([1,-2,3,.25,.5,1])
    new Uint8Array(bytes,24).set([0,255,128,64,255,128,128,128])
    const {view,geometry:g} = preview(await loadScanFiles([new File([bytes],'booth.splat')]))
    expect(view.source).toBe('gaussian')
    expect([...g.attributes.position.array]).toEqual([1,-2,3])
    expect([...g.attributes.splatScale.array]).toEqual([.25,.5,1])
    expect([...g.attributes.splatRotation.array]).toEqual([0,0,0,1])
    expect(g.attributes.splatOpacity.getX(0)).toBeCloseTo(64/255)
    expect([...g.attributes.color.array]).toEqual([0,1,expect.closeTo(.21586,5)])
    view.dispose()
  })

  it('rejects ambiguous pairs, truncated scans, bad coordinates, incomplete Gaussians and discarded faces',async()=>{
    const cloud = ply(['x','y','z'], ['1 2 3'])
    expect(oneScan([cloud,glb(true)])).toBe(false)
    const face = (await cloud.text()).replace('end_header','element face 1\nproperty list uchar int vertex_indices\nend_header')
    for (const files of [[cloud,glb(true)],[new File([face],'mesh.ply')],[new File([new ArrayBuffer(31)],'a.splat')],
      [new File([new ArrayBuffer(32)],'a.splat')],[ply(['x','y','z'],['1 NaN 3'])],[ply(['x','y','z','rot_0'],['0 1 2 3'])],
      [new File(['ply\nformat ascii 1.0\nelement vertex 999999999\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3'],'huge.ply')]])
      await expect(loadScanFiles(files)).rejects.toThrow()
  })

  it('recognizes vertex-only OBJ and GLB without inventing a surface, and keeps genuine mixed geometry',async()=>{
    vi.stubGlobal('ProgressEvent',class extends Event {})
    try {
      for (const file of [glb(false),new File(['v 1 0 0\nv 0 2 0\nv 0 0 3\n'],'vertices.obj')]) {
        const loaded = await loadScanFiles([file])
        expect([loaded.points,loaded.triangles]).toEqual([3,0])
        expect(trianglesInFrame(loaded.object)).toHaveLength(0)
      }
      const both = await loadScanFiles([glb(true)])
      expect([both.points,both.triangles]).toEqual([3,1])
      expect([...trianglesInFrame(both.object)]).toEqual([1.5,0,0,.5,2,0,.5,0,3])
      const {view,geometry} = preview(both)
      expect(view.source).toBe('cloud')
      expect(geometry.attributes.position.count).toBe(3)
      expect(view.styles).toContain('surface')
      view.dispose()
    } finally {vi.unstubAllGlobals()}
  })
})

// Optional raw Open3D PCL fragment fixture. Keep the source off the network
// during tests and compare it to the final draw buffers using a separate reader.
it.skipIf(!process.env.RETWIN_TEST_PLY)('reproduces every XYZ and RGB value from the Open3D PCL fragment',async()=>{
  const bytes = readFileSync(process.env.RETWIN_TEST_PLY!)
  const body = bytes.indexOf(10,bytes.indexOf('end_header'))+1
  expect(bytes.toString('ascii',0,body)).toContain('element vertex 196133')
  const loaded = await loadScanFiles([new File([Uint8Array.from(bytes)],'fragment.ply')])
  const {view,geometry} = preview(loaded)
  expect(view.source).toBe('cloud')
  const {position,color} = geometry.attributes
  expect([position.count,color.count]).toEqual([196133,196133])
  let positionError = 0, byteError = 0
  for (let i=0;i<position.count;i++) for(let k=0;k<3;k++){
    const j=body+31*i
    positionError=Math.max(positionError,Math.abs(bytes.readFloatLE(j+4*k)-position.array[3*i+k]))
    const c=color.array[3*i+k]
    const srgb=Math.round(255*(c<=.0031308?12.92*c:1.055*c**(1/2.4)-.055))
    byteError=Math.max(byteError,Math.abs(bytes.readUInt8(j+12+k)-srgb))
  }
  expect({positionError,byteError}).toEqual({positionError:0,byteError:0})
  view.dispose()
})
