// Regenerate the built-in metrology fixture with node training/reference.mjs.
// Geometry only. No Retwin placement, dimensions or answers in GLB extras.
import { writeFileSync } from 'node:fs'
import { Group, Mesh, MeshStandardMaterial, DoubleSide, PlaneGeometry, CylinderGeometry, BufferGeometry, Float32BufferAttribute } from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

// The Three exporter reads its binary buffers through the browser FileReader.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

const room = new Group()
function add(name, geometry, color, x, y, z, yaw = 0) {
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, side: DoubleSide }))
  mesh.name = name
  mesh.position.set(x, y, z)
  mesh.rotation.y = yaw
  room.add(mesh)
}

// One inch per modelling unit. Everything is exported in metres, Y up.
// Viewed from inside. Asymmetric jambs make handedness observable.
const walls = [[-54, 96], [-54, 0], [66, 0], [66, 64], [48, 64], [48, 96]]
for (const [i, [x,z]] of walls.slice(1).entries()) {
  const [u,v] = walls[i]
  if (i === 1) {
    add('Plinth',new PlaneGeometry(120,12,10,2), 0x74828b, 6,6,0)
    add('Recess',new PlaneGeometry(120,100,10,10), 0x29404d, 6,62,-1.5)
    continue
  }
  add('Panel ' + (i+1), new PlaneGeometry(Math.hypot(x-u,z-v), 112, 10, 10),
      0xd3dadc, (x+u)/2, 56, (z+v)/2, Math.atan2(v-z,x-u))
}
add('Floor',new PlaneGeometry(120,64,12,8).rotateX(-Math.PI/2), 0x949c9e, 6,0,32)
add('Apron',new PlaneGeometry(102,32,12,4).rotateX(-Math.PI/2), 0x949c9e, -3,0,80)
// The front face is a fan. Its triangle centres are only 2/3 of the way out.
add('Datum',new CylinderGeometry(42,42,1.5,384,1).rotateX(Math.PI/2), 0xf2ba44, 0,60,-0.75)
// Independent 45 degree taper. The 20 in square shrinks 2 in per inch of cut.
const points = []
for (let i = 0; i < 4; i++) {
  const corner = (k, h) => [[-1,-1],[-1,1],[1,1],[1,-1]][k%4].map(t=>t*(10-h))
  const vertex = (k, h) => { const [x,z] = corner(k,h); return [x,h,z] }
  const a=vertex(i,0), b=vertex(i+1,0), c=vertex(i+1,8), d=vertex(i,8)
  points.push(...a,...b,...c,...a,...c,...d,...d,...c,0,8,0)
}
const taper = new BufferGeometry()
taper.setAttribute('position',new Float32BufferAttribute(points,3))
taper.computeVertexNormals()
add('Taper',taper,0xc85c34,-29,0,54)

room.rotation.y = 0.53
room.position.set(1.37,-0.74,0.93)
room.scale.setScalar(0.0254)
const glb = await new GLTFExporter().parseAsync(room,{binary:true})
writeFileSync(new URL('../public/reference-room.glb',import.meta.url), new Uint8Array(glb))
