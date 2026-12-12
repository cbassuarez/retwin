// The keyed twin in 3D, drawn with the solved camera (pose and intrinsics) so it sits on the live
// view. A depth pre-pass draws only the nearest surface, so the ghost does not show its own back
// faces; untextured scans are lit by a light at the camera, so their shape reads in 3D.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import type { Intrinsics, Pose } from '../lib/camera'
import { fieldViewport } from '../lib/fieldDisplay'
import { glProjection, glView, attachRadialProjection } from '../lib/glcam'

export interface OverlayMesh {
  id: string
  /** The scan as loaded (scan coordinates). */
  object: THREE.Object3D
  /** Scan to key, row-major 4x4. */
  toKey: number[]
  color: string
}

export default function TwinOverlay({ meshes, pose, K, aspect, opacity = 0.45 }: { meshes: OverlayMesh[]; pose: Pose; K: Intrinsics; aspect?: number; opacity?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const st = useRef<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.Camera; light: THREE.DirectionalLight; radial: THREE.Uniform<THREE.Vector2> } | null>(null)

  useEffect(() => {
    const canvas = ref.current!
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    r.setClearColor(0x000000, 0)
    const scene = new THREE.Scene()
    scene.add(new THREE.AmbientLight(0xffffff, 0.55))
    // A headlight: at the camera, along its view, so every surface the camera sees is lit.
    const light = new THREE.DirectionalLight(0xffffff, 1.1)
    scene.add(light, light.target)
    const cam = new THREE.Camera()
    cam.matrixAutoUpdate = false
    st.current = { r, scene, cam, light, radial: new THREE.Uniform(new THREE.Vector2()) }
    return () => { r.dispose(); st.current = null }
  }, [])

  useEffect(() => {
    const s = st.current
    if (!s) return
    const group = new THREE.Group()
    const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })
    attachRadialProjection(depthOnly, s.radial)
    for (const m of meshes) {
      // Pass 1 writes depth only; pass 2 draws colour where its depth is the nearest (LessEqual).
      const depth = m.object.clone(true)
      depth.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.material = depthOnly
        mesh.renderOrder = 0
      })
      const colour = m.object.clone(true)
      colour.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
        mesh.renderOrder = 1
        if (src?.map) {
          // A scan texture already has the room's light in it: show it as it is, faded.
          mesh.material = new THREE.MeshBasicMaterial({ map: src.map, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
        } else {
          if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals()
          mesh.material = new THREE.MeshLambertMaterial({ color: m.color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
        }
        attachRadialProjection(mesh.material, s.radial)
      })
      // Scan to key coordinates.
      const placed = new THREE.Group()
      placed.matrixAutoUpdate = false
      placed.matrix.set(...(m.toKey as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]))
      placed.add(depth, colour)
      group.add(placed)
    }
    s.scene.add(group)
    return () => {
      s.scene.remove(group)
      group.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.Material | undefined; mm?.dispose?.() })
      depthOnly.dispose()
    }
  }, [meshes, opacity])

  const { width, height } = K
  useEffect(() => {
    const s = st.current, canvas = ref.current
    if (!s || !canvas) return
    const parent = canvas.parentElement!
    const size = () => {
      const rect = parent.getBoundingClientRect()
      const { width: w, height: h, left, top } = fieldViewport({ width, height }, rect, aspect)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      canvas.style.left = `${left}px`
      canvas.style.top = `${top}px`
      // Supply integer backing dimensions so the GL viewport and the
      // drawing buffer round to exactly the same number of device pixels.
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      s.r.setSize(Math.round(w * dpr), Math.round(h * dpr), false)
    }
    size()
    // A photo has no incoming frames to trigger a redraw after a resize.
    const observer = new ResizeObserver(() => { size(); s.r.render(s.scene, s.cam) })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [width, height, aspect])

  useEffect(() => {
    const s = st.current
    if (!s) return
    // OpenCV camera -> OpenGL camera (glcam.test.ts: same pixels as the solver's project()).
    s.radial.value.set(K.k1, K.k2)
    const P = glProjection(K)
    const V = glView(pose)
    const R = pose.R, t = pose.t
    s.cam.projectionMatrix.copy(P)
    s.cam.projectionMatrixInverse.copy(P).invert()
    s.cam.matrixWorldInverse.copy(V)
    s.cam.matrixWorld.copy(V).invert()
    // Headlight at the camera centre c = -Rᵀt, pointing along the optical axis Rᵀ[0,0,1].
    const c = new THREE.Vector3(-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2]))
    s.light.position.copy(c)
    s.light.target.position.set(c.x + R[6], c.y + R[7], c.z + R[8])
    s.light.target.updateMatrixWorld()
    s.r.render(s.scene, s.cam)
  }, [pose, K, aspect, meshes, opacity])

  return <canvas ref={ref} className="pointer-events-none absolute" />
}
