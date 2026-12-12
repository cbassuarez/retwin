import { localModel, type LocalTwin } from './surveyGrid'
import { Color, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three'
import { witnessIndices } from './roomControl'
import type { RoomGuide } from './roomGuide'

// Coordinates stay in metres. Bake the transform for Quick Look, and share
// exactly the same triangles with the one rigid, horizontal WebXR anchor.
export function roomMesh(plan: RoomGuide, marks=true) {
  const inks = new Map<string, number[]>()
  const white: number[] = []
  type Point = [number, number]
  function tri(buffer: number[], a: Point, b: Point, c: Point) {
    const cross = (b[1]-a[1])*(c[0]-a[0]) - (b[0]-a[0])*(c[1]-a[1])
    if (Math.abs(cross) < 1e-12) return
    if (cross < 0) [b,c] = [c,b]
    buffer.push(a[0],.001,a[1], b[0],.001,b[1], c[0],.001,c[1])
  }
  for (const {band: [a,b], width, side, color} of plan.runs) {
    const rgb = color.join(',')
    const tape = inks.get(rgb) ?? []
    inks.set(rgb, tape)
    const centered = side === 'center', stripe = Math.min(.25, .004 / width)
    const stops = centered ? [0, .5-stripe/2, .5+stripe/2, 1] : [0, stripe, 1]
    const row = (i: number) => stops.map((t): Point => [
      a[i][0] + (b[i][0]-a[i][0])*t - plan.center.x,
      a[i][2] + (b[i][2]-a[i][2])*t - plan.center.z,
    ])
    let prev = row(0)
    for (let i=1; i<a.length; i++) {
      const next = row(i)
      for (let k=0; k<stops.length-1; k++) {
        const buffer = k === (centered ? 1 : 0) ? white : tape
        tri(buffer, prev[k], prev[k+1], next[k])
        tri(buffer, next[k], prev[k+1], next[k+1])
      }
      prev = next
    }
  }
  // The centres of these two sights identify the *same* baseline used by
  // the two-distance instructions. Only their separation comes from the
  // drawing. The user remeasures it on the floor before marking any corner.
  const amber: number[] = []
  const radius = Math.min(.042, plan.span / 14)
  if(marks) for (const point of [plan.a, plan.b]) {
    const x = point.x - plan.center.x, z = point.z - plan.center.z
    const polar = (i: number, r: number): Point => [
      x + r*radius*Math.cos(i*Math.PI/24), z + r*radius*Math.sin(i*Math.PI/24)
    ]
    for (const size of point===plan.a ? [1] : [1,.62]) {
      for (let i=0; i<48; i++) {
        const a = polar(i,size), b = polar(i+1,size), c = polar(i,size-.16), d = polar(i+1,size-.16)
        tri(amber,a,b,c)
        tri(amber,c,b,d)
      }
    }
    const h = radius*.32, w = radius*.045
    for (const [u,v] of [[h,w],[w,h]]) {
      tri(amber,[x-u,z-v],[x+u,z-v],[x-u,z+v])
      tri(amber,[x+u,z+v],[x+u,z-v],[x-u,z+v])
    }
  }
  // Check spots are visible only on the finished overlay. Hollow diamonds
  // leave the exact tape reference visible in the middle.
  if(marks) witnessIndices(plan).forEach((index,i)=>{
    const spot = plan.corners[index]
    const x = spot.x-plan.center.x, z = spot.z-plan.center.z
    const vertex = (k:number,r:number):Point => [x+Math.cos(k*Math.PI/2)*r,z+Math.sin(k*Math.PI/2)*r]
    for (const r of i===0 ? [.05] : [.05,.032]) {
      for (let k=0;k<4;k++) {
        const a = vertex(k,r), b = vertex(k+1,r)
        const c = vertex(k,r-.010), d = vertex(k+1,r-.010)
        tri(amber,a,b,c)
        tri(amber,c,b,d)
      }
    }
  })
  const root = new Group()
  const layers: [number[], Color | number][] = []
  for (const [rgb, positions] of inks) layers.push([positions, new Color('rgb('+rgb+')')])
  layers.push([white,0xffffff], [amber,0xff7300])
  for (const [positions,color] of layers) {
    if(!positions.length)continue
    const geometry = new BufferGeometry()
    geometry.setAttribute('position',new Float32BufferAttribute(positions,3))
    if (positions === amber) geometry.translate(0, .002, 0)
    geometry.computeVertexNormals()
    root.add(new Mesh(geometry, new MeshStandardMaterial({color, roughness: .9})))
  }
  return root
}

export function disposeRoom(root: Group) {
  root.traverse(child => {
    if (!(child instanceof Mesh)) return
    child.geometry.dispose()
    child.material.dispose()
  })
}

export async function roomUSDZ(plan: RoomGuide, marks=true, local?:LocalTwin) {
  const { USDZExporter } = await import('three/examples/jsm/exporters/USDZExporter.js')
  const mesh = roomMesh(plan,marks)
  try {
    if(local && !marks)mesh.add(localModel(plan,local))
    const data = await new USDZExporter().parseAsync(mesh, {quickLookCompatible:true})
    return new Blob([new Uint8Array(data)], {type:'model/vnd.usdz+zip'})
  } finally { disposeRoom(mesh) }
}
