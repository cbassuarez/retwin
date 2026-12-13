import { Box3, Group, HemisphereLight, OrthographicCamera, Scene, Vector2, Vector3, WebGLRenderer } from 'three'
import { cameraTwin } from '../lib/cameraTwin'
import type { ScanMeta } from '../lib/session'

// One WebGL context draws every model preview. Each tile is a 2D canvas that
// receives a copy of the shared drawing buffer, so a long list never opens a
// context per tile (iOS Safari limits them and each keeps its own geometry).
// The twin is drawn as in the camera: splat by default, at its real proportions.
type Model = { pivot: Group; twin: ReturnType<typeof cameraTwin>; radius: number; height: number }

const elevation = .42
const thumbs = new Map<string, string>()
/** A still image of a layout's model from the last model step, for the camera's model sheet. */
export const modelThumbnail = (id: string) => thumbs.get(id)

export class Turntable {
  private renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private models = new Map<string, Model>()
  private targets = new Map<HTMLCanvasElement, string>()
  private visible = new Set<HTMLCanvasElement>()
  private observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const canvas = entry.target as HTMLCanvasElement
      if (entry.isIntersecting) this.visible.add(canvas)
      else this.visible.delete(canvas)
    }
    this.wake()
  })
  private size = new Vector2()
  private frame = 0
  private disposed = false
  private wakeOnShow = () => { if (!document.hidden) this.wake() }

  constructor(private still: () => boolean) {
    this.renderer.setPixelRatio(1)
    this.scene.add(new HemisphereLight(0xffffff, 0xcfe1ff, 2.1))
    document.addEventListener('visibilitychange', this.wakeOnShow)
  }

  /** Returns the model's width, depth and height in metres, or null if it has nothing to draw. */
  add(id: string, object: Group, meta: ScanMeta, floorY: number) {
    if (this.disposed) return null
    const twin = cameraTwin({ center: { x: 0, z: 0 } }, { scan: { object, meta }, floorY })
    if (twin.source === 'empty') { twin.dispose(); return null }
    const bounds = new Box3().setFromObject(twin.group)
    const size = bounds.getSize(new Vector3()), center = bounds.getCenter(new Vector3())
    if (bounds.isEmpty() || !Number.isFinite(size.length())) { twin.dispose(); return null }
    // Turn about the model's own vertical axis, standing on its floor.
    twin.group.position.set(-center.x, -bounds.min.y, -center.z)
    const pivot = new Group()
    pivot.add(twin.group)
    pivot.visible = false
    this.scene.add(pivot)
    this.models.set(id, { pivot, twin, radius: Math.max(.001, Math.hypot(size.x, size.z) / 2), height: Math.max(.001, size.y) })
    try {
      this.draw(id, 240, 168, .6)
      thumbs.set(id, this.renderer.domElement.toDataURL('image/png'))
    } catch { /* A missing thumbnail only leaves an icon in the camera sheet. */ }
    this.wake()
    return { width: size.x, depth: size.z, height: size.y }
  }

  attach(canvas: HTMLCanvasElement, id: string) {
    this.targets.set(canvas, id)
    this.observer.observe(canvas)
    this.wake()
  }

  detach(canvas: HTMLCanvasElement) {
    this.targets.delete(canvas)
    this.visible.delete(canvas)
    this.observer.unobserve(canvas)
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    document.removeEventListener('visibilitychange', this.wakeOnShow)
    for (const model of this.models.values()) model.twin.dispose()
    this.models.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  private wake() {
    if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (time: number) => {
    this.frame = 0
    if (this.disposed || document.hidden) return
    const still = this.still()
    // One turn every 12 s. Reduced motion keeps a fixed three-quarter view.
    const angle = still ? .6 : time / 1000 * Math.PI / 6
    let drawn = false
    for (const canvas of this.visible) {
      const id = this.targets.get(canvas)
      if (!id || !this.models.has(id)) continue
      this.draw(id, canvas.width, canvas.height, angle)
      const context = canvas.getContext('2d')
      context?.clearRect(0, 0, canvas.width, canvas.height)
      context?.drawImage(this.renderer.domElement, 0, 0)
      drawn = true
    }
    if (drawn && !still) this.wake()
  }

  private draw(id: string, width: number, height: number, angle: number) {
    const model = this.models.get(id)!
    for (const [key, other] of this.models) other.pivot.visible = key === id
    model.pivot.rotation.y = angle
    const size = this.renderer.getSize(this.size)
    if (size.x !== width || size.y !== height) this.renderer.setSize(width, height, false)
    // Frame the cylinder the model sweeps, so no turn crops it.
    const { radius, height: tall } = model
    let halfH = (tall * Math.cos(elevation) + 2 * radius * Math.sin(elevation)) / 2 * 1.1
    let halfW = radius * 1.1
    const aspect = width / height
    if (halfW / halfH < aspect) halfW = halfH * aspect
    else halfH = halfW / aspect
    const camera = this.camera
    Object.assign(camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH, near: .001, far: (radius + tall) * 12 })
    camera.position.set(0, tall / 2 + Math.sin(elevation) * (radius + tall) * 4, Math.cos(elevation) * (radius + tall) * 4)
    camera.lookAt(0, tall / 2, 0)
    camera.updateProjectionMatrix()
    this.renderer.setClearColor(0, 0)
    this.renderer.render(this.scene, camera)
  }
}
