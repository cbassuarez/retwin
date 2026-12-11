// three.js ghost of the keyed twin, drawn with the solved camera so it sits on the live view.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import type { Intrinsics, Pose } from '../lib/camera'

export interface OverlayMesh {
  id: string
  /** Object already expressed in key coordinates. */
  object: THREE.Object3D
  color: string
}

export function TwinOverlay({ meshes, pose, K, opacity = 0.45 }: { meshes: OverlayMesh[]; pose: Pose; K: Intrinsics; opacity?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const st = useRef<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.Camera } | null>(null)

  useEffect(() => {
    const canvas = ref.current!
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    r.setClearColor(0x000000, 0)
    const scene = new THREE.Scene()
    scene.add(new THREE.AmbientLight(0xffffff, 1.2))
    const cam = new THREE.Camera()
    cam.matrixAutoUpdate = false
    st.current = { r, scene, cam }
    return () => { r.dispose(); st.current = null }
  }, [])

  useEffect(() => {
    const s = st.current
    if (!s) return
    const group = new THREE.Group()
    for (const m of meshes) {
      const clone = m.object.clone(true)
      clone.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
        // Textured ghost: the scan's own texture, faded. Untextured scans get the accent tint.
        mesh.material = new THREE.MeshBasicMaterial({ map: src?.map ?? null, color: src?.map ? 0xffffff : m.color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })
      })
      group.add(clone)
    }
    s.scene.add(group)
    return () => {
      s.scene.remove(group)
      group.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.Material | undefined; mm?.dispose?.() })
    }
  }, [meshes, opacity])

  useEffect(() => {
    const s = st.current, canvas = ref.current
    if (!s || !canvas) return
    const parent = canvas.parentElement!
    const rect = parent.getBoundingClientRect()
    const sc = Math.min(rect.width / K.width, rect.height / K.height)
    const w = K.width * sc, h = K.height * sc
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
    canvas.style.left = `${(rect.width - w) / 2}px`
    canvas.style.top = `${(rect.height - h) / 2}px`
    s.r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    s.r.setSize(w, h, false)
    // OpenCV camera -> OpenGL camera.
    const n = 0.05, f = 60
    const P = new THREE.Matrix4().set(
      (2 * K.fx) / K.width, 0, 1 - (2 * K.cx) / K.width, 0,
      0, (2 * K.fy) / K.height, (2 * K.cy) / K.height - 1, 0,
      0, 0, -(f + n) / (f - n), (-2 * f * n) / (f - n),
      0, 0, -1, 0,
    )
    const R = pose.R, t = pose.t
    const V = new THREE.Matrix4().set(
      R[0], R[1], R[2], t[0],
      -R[3], -R[4], -R[5], -t[1],
      -R[6], -R[7], -R[8], -t[2],
      0, 0, 0, 1,
    )
    s.cam.projectionMatrix.copy(P)
    s.cam.projectionMatrixInverse.copy(P).invert()
    s.cam.matrixWorldInverse.copy(V)
    s.cam.matrixWorld.copy(V).invert()
    s.r.render(s.scene, s.cam)
  }, [pose, K, meshes, opacity])

  return <canvas ref={ref} className="pointer-events-none absolute" />
}
