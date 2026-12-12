// Load scans from local files only (OBJ, glTF, PLY or SPLAT). Nothing is uploaded.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { decodePoints, invalidCloud, type PointBuffers } from './pointImport'
import type { MeshSamples } from './twinfit'

export interface LoadedScan {
  name: string
  object: THREE.Group
  triangles: number
  points: number
}

export function oneScan(files: File[]) {
  return files.filter(f => /\.(obj|glb|gltf|ply|splat)$/i.test(f.name)).length === 1
}

async function pointScan(file: File): Promise<LoadedScan> {
  // Transfer typed arrays rather than cloning potentially millions of points.
  // The original File stays local and the same decoder handles offline tests.
  const data = typeof Worker === 'undefined' ? await decodePoints(file) : await new Promise<PointBuffers>((resolve,reject) => {
    const worker = new Worker(new URL('../worker/pointImport.worker.ts', import.meta.url), {type:'module'})
    worker.onmessage = ({data}) => {
      worker.terminate()
      if (data.error) reject(new Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = () => { worker.terminate(); reject(new Error(invalidCloud)) }
    worker.postMessage(file)
  })
  const geometry = new THREE.BufferGeometry()
  for (const [name, buffer] of Object.entries(data)) {
    const size = name === 'splatRotation' ? 4 : name === 'splatOpacity' ? 1 : 3
    geometry.setAttribute(name, new THREE.BufferAttribute(buffer, size))
  }
  const material = new THREE.PointsMaterial({ vertexColors: !!data.color, size: .01 })
  const object = new THREE.Group().add(new THREE.Points(geometry,material))
  return { name:file.name.replace(/\.(ply|splat)$/i,''), object, triangles:0, points:data.position.length/3 }
}

export async function loadScanFiles(files: File[]): Promise<LoadedScan> {
  if (!oneScan(files)) throw Error('Open one scan at a time. Include its materials and textures.')
  const cloud = files.find(f => /\.(ply|splat)$/i.test(f.name))
  if (cloud) return pointScan(cloud)
  const urls = new Map<string, string>()
  for (const f of files) urls.set(f.name.toLowerCase(), URL.createObjectURL(f))
  const manager = new THREE.LoadingManager()
  manager.setURLModifier((url) => {
    if (/^data:/i.test(url)) return url
    const base = decodeURIComponent(url.split(/[\\/]/).pop() ?? url).toLowerCase()
    const local = urls.get(base)
    if (local) return local
    if (url.startsWith('blob:')) return url
    throw new Error('A scan file is missing. Select all files for this scan together.')
  })
  try {
    const glb = files.find((f) => /\.(glb|gltf)$/i.test(f.name))
    let object: THREE.Group
    let name: string
    if (glb) {
      const gltf = await new GLTFLoader(manager).loadAsync(urls.get(glb.name.toLowerCase())!)
      object = gltf.scene
      name = glb.name.replace(/\.(glb|gltf)$/i, '')
    } else {
      const obj = files.find((f) => /\.obj$/i.test(f.name))
      if (!obj) throw new Error('Choose an .obj (with its .mtl and textures) or a .glb')
      const mtlFile = files.find((f) => /\.mtl$/i.test(f.name))
      const loader = new OBJLoader(manager)
      if (mtlFile) {
        const mtl = await new MTLLoader(manager).loadAsync(urls.get(mtlFile.name.toLowerCase())!)
        mtl.preload()
        loader.setMaterials(mtl)
      }
      object = await loader.loadAsync(urls.get(obj.name.toLowerCase())!)
      name = obj.name.replace(/\.obj$/i, '')
    }
    // Wait for textures to decode so sampling works.
    const textures: Promise<void>[] = []
    let triangles = 0, points = 0
    object.traverse((o) => {
      if (o instanceof THREE.Points) {
        const {position} = o.geometry.attributes
        if (!position || position.itemSize !== 3) throw Error(invalidCloud)
        for (let i=0; i<position.count; i++) {
          if (!Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i))) throw Error(invalidCloud)
        }
        points += o.geometry.index?.count ?? position.count
        return
      }
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const g = m.geometry as THREE.BufferGeometry
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3
      const mats = Array.isArray(m.material) ? m.material : [m.material]
      for (const mat of mats) {
        const map = (mat as THREE.MeshStandardMaterial).map
        mat.side = THREE.DoubleSide
        if (map && !map.image) textures.push(new Promise((r) => { const iv = setInterval(() => { if (map.image) { clearInterval(iv); r() } }, 50); setTimeout(() => { clearInterval(iv); r() }, 8000) }))
      }
    })
    await Promise.all(textures)
    return { name, object, triangles, points }
  } finally {
    // Object URLs for textures must stay alive while three.js uses them; revoke the mesh files only.
    for (const [n, u] of urls) if (/\.(obj|mtl|glb|gltf)$/.test(n)) URL.revokeObjectURL(u)
  }
}

/** Triangle centroids, normals, areas and texture luminance, in the object's native frame. */
export function meshSamples(root: THREE.Object3D, maxTriangles = 600_000): MeshSamples {
  root.updateMatrixWorld(true)
  let kept = 0, meshes = 0
  let total = 0
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh) meshes++
    if (m.isMesh) total += ((m.geometry as THREE.BufferGeometry).index?.count ?? (m.geometry as THREE.BufferGeometry).attributes.position.count) / 3
  })
  const stride = Math.max(1, Math.ceil(total / maxTriangles))
  const cap = Math.ceil(total/stride)+meshes
  const P=new Float32Array(cap*3), N=new Float32Array(cap*3), L=new Float32Array(cap), A=new Float32Array(cap)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3()
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const g = m.geometry as THREE.BufferGeometry
    const pos = g.attributes.position, uv = g.attributes.uv
    const idx = g.index
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial
    const sampler = mat?.map?.image ? textureSampler(mat.map.image as CanvasImageSource & { width: number; height: number }) : null
    const count = (idx ? idx.count : pos.count) / 3
    for (let t = 0; t < count; t += stride) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2
      a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld)
      b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld)
      c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld)
      ab.subVectors(b, a); ac.subVectors(c, a); n.crossVectors(ab, ac)
      const area = n.length() / 2
      if (area <= 0) continue
      n.normalize()
      P[3*kept]=(a.x+b.x+c.x)/3; P[3*kept+1]=(a.y+b.y+c.y)/3; P[3*kept+2]=(a.z+b.z+c.z)/3
      N[3*kept]=n.x; N[3*kept+1]=n.y; N[3*kept+2]=n.z
      A[kept]=area*stride
      let lum = 0.5
      if (sampler && uv) {
        const u = (uv.getX(i0) + uv.getX(i1) + uv.getX(i2)) / 3, v = (uv.getY(i0) + uv.getY(i1) + uv.getY(i2)) / 3
        lum = sampler(u, mat.map!.flipY ? 1 - v : v)
      }
      L[kept++]=lum
    }
  })
  return { P:P.subarray(0,3*kept), N:N.subarray(0,3*kept), L:L.subarray(0,kept), A:A.subarray(0,kept) }
}

function textureSampler(img: CanvasImageSource & { width: number; height: number }) {
  const W = Math.min(2048, img.width), H = Math.round((W * img.height) / img.width)
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, W, H)
  const d = ctx.getImageData(0, 0, W, H).data
  return (u: number, v: number) => {
    const x = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W)))
    const y = Math.min(H - 1, Math.max(0, Math.floor((v - Math.floor(v)) * H)))
    const i = (y * W + x) * 4
    return (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
  }
}

/** Accept saved row-major frames directly. Omit the frame for the original scan. */
export function trianglesInFrame(root: THREE.Object3D, frame?: THREE.Matrix4 | number[], stride = 1): Float32Array {
  const toKey = Array.isArray(frame) ? new THREE.Matrix4().fromArray(frame).transpose() : frame ?? new THREE.Matrix4()
  root.updateMatrixWorld(true)
  let size=0, offset=0
  root.traverse((o)=>{
    const m=o as THREE.Mesh
    if(m.isMesh) size+=Math.ceil((m.geometry.index?.count??m.geometry.attributes.position.count)/(3*stride))*9
  })
  const out=new Float32Array(size)
  const v = new THREE.Vector3()
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const g = m.geometry as THREE.BufferGeometry
    const pos = g.attributes.position, idx = g.index
    const M = new THREE.Matrix4().multiplyMatrices(toKey, m.matrixWorld)
    const count = (idx ? idx.count : pos.count) / 3
    for (let t = 0; t < count; t += stride) for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + k) : t * 3 + k).applyMatrix4(M)
      out[offset++]=v.x; out[offset++]=v.y; out[offset++]=v.z
    }
  })
  return out
}

// Read one GLB in memory. Never extract archive paths onto the filesystem.
export async function unpackScan(files:File[]) {
  if(files.length!==1 || !/\.zip$/i.test(files[0].name)) return files
  const {unzip}=await import('fflate')
  const zip=files[0]
  const data=new Uint8Array(await zip.arrayBuffer())
  return new Promise<File[]>((resolve,reject)=>{
    let count=0
    unzip(data,{filter(entry){
      if (!/\.glb$/i.test(entry.name) || entry.name.startsWith('__MACOSX/')) return false
      count++
      return count===1 && entry.originalSize<=128e6
    }},(error,entries)=>{
      const file=entries && Object.values(entries)[0]
      if(error || count!==1 || !file || file.byteLength>128e6) {
        reject(new Error('Choose a ZIP with one GLB under 128 MB, or open the GLB directly.'))
        return
      }
      resolve([new File([file as Uint8Array<ArrayBuffer>],zip.name.replace(/\.zip$/i,'.glb'),{type:'model/gltf-binary'})])
    })
  })
}
