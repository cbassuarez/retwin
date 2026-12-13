// On iPhone, the retwin App Clip and app show this site in a web view over
// ARKit's camera view. Safari has no WebXR. The native side sends each ARKit
// frame here, and this file presents it to the camera code as WebXR: one
// immersive-ar session with local and viewer spaces, a hit test along the
// camera axis, detected planes, anchors and a DOM overlay. In every other
// browser it does nothing, and Chrome keeps its own WebXR.
//
// Protocol (see native/clip/Shared/XRBridge.swift):
//   page → app   webkit.messageHandlers.retwinXR.postMessage({ type, … })
//                start { planes }, end, depth { near, far }, hit { on },
//                anchor { id, m }, unanchor { id }
//   app → page   __retwinXR.frame(data), .ended(reason), .visibility(state), .reset()
// Matrices are 16 numbers, column-major, in meters. The local space is ARKit's
// world: gravity-aligned, Y up, with its origin where the camera started.

type Mat = Float32Array
type Point = Readonly<{ x: number; y: number; z: number; w: number }>

/** Set by the app's web view before any page script runs. */
export interface NativeInfo { xr: boolean; clip: boolean; version: number
  /** The device has LiDAR depth (ARKit scene depth). */
  depth?: boolean }

export interface NativePlane {
  id: string
  /** The plane's pose. Its Y axis is the plane normal. */
  m: number[]
  /** Boundary as x, z pairs in the plane's own space. */
  poly: number[]
  vertical: boolean
  label?: string
}

export interface NativeFrame {
  state: 'normal' | 'limited' | 'none'
  /** Camera pose in the local space, turned for the screen. */
  view: number[]
  proj: number[]
  /** Nearest surface along the camera axis. Its Y axis is the surface normal. */
  hit?: number[] | null
  anchors?: Record<string, number[]>
  planes?: { set?: NativePlane[]; removed?: string[] }
  /** The latest LiDAR depth. Frames in between keep the last one. */
  depth?: NativeDepth
}

export interface NativeDepth {
  w: number
  h: number
  /** Base64 of little-endian 16-bit millimeters, row by row from the top. 0 is unknown. */
  mm: string
  /** Normalized view coordinates to normalized depth-map coordinates, column-major. Both start at the top left. */
  m: number[]
}

interface Receiver {
  frame(data: NativeFrame): void
  ended(reason: string): void
  visibility(state: 'visible' | 'hidden'): void
  reset(): void
}

type Host = typeof globalThis & {
  __retwinNative?: NativeInfo
  __retwinXR?: Receiver
  webkit?: { messageHandlers?: { retwinXR?: { postMessage(message: unknown): void } } }
}

const supported = ['viewer', 'local', 'hit-test', 'dom-overlay', 'plane-detection', 'anchors']

function identity(): Mat {
  const m = new Float32Array(16)
  m[0] = m[5] = m[10] = m[15] = 1
  return m
}

function multiply(a: Mat, b: Mat): Mat {
  const out = new Float32Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let sum = 0
    for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k]
    out[c * 4 + r] = sum
  }
  return out
}

/** Inverse of a pose. ARKit poses are rigid: rotation and translation only. */
function invert(m: Mat): Mat {
  const out = new Float32Array(16)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[c * 4 + r] = m[r * 4 + c]
  for (let r = 0; r < 3; r++) out[12 + r] = -(out[r] * m[12] + out[4 + r] * m[13] + out[8 + r] * m[14])
  out[15] = 1
  return out
}

function matrix(values: number[] | null | undefined): Mat | null {
  if (!Array.isArray(values) || values.length !== 16) return null
  const m = Float32Array.from(values)
  return m.every(Number.isFinite) ? m : null
}

const point = (x: number, y: number, z: number, w = 1): Point => Object.freeze({ x, y, z, w })

function compose(p: Partial<Point>, q: Partial<Point>): Mat {
  let x = q.x ?? 0, y = q.y ?? 0, z = q.z ?? 0, w = q.w ?? 1
  const length = Math.hypot(x, y, z, w)
  if (!(length > 0)) throw new DOMException('The orientation has zero length.', 'InvalidStateError')
  x /= length; y /= length; z /= length; w /= length
  const m = identity()
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w)
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w)
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y)
  m[12] = p.x ?? 0; m[13] = p.y ?? 0; m[14] = p.z ?? 0
  return m
}

function rotation(m: Mat): Point {
  const trace = m[0] + m[5] + m[10]
  if (trace > 0) {
    const s = .5 / Math.sqrt(trace + 1)
    return point((m[6] - m[9]) * s, (m[8] - m[2]) * s, (m[1] - m[4]) * s, .25 / s)
  }
  if (m[0] > m[5] && m[0] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[5] - m[10])
    return point(.25 * s, (m[4] + m[1]) / s, (m[8] + m[2]) / s, (m[6] - m[9]) / s)
  }
  if (m[5] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[5] - m[0] - m[10])
    return point((m[4] + m[1]) / s, .25 * s, (m[9] + m[6]) / s, (m[8] - m[2]) / s)
  }
  const s = 2 * Math.sqrt(1 + m[10] - m[0] - m[5])
  return point((m[8] + m[2]) / s, (m[9] + m[6]) / s, .25 * s, (m[1] - m[4]) / s)
}

export class RigidTransform {
  readonly matrix: Mat
  readonly position: Point
  readonly orientation: Point
  #inverse?: RigidTransform
  constructor(position?: Partial<Point> | Mat, orientation?: Partial<Point>) {
    this.matrix = position instanceof Float32Array ? position : compose(position ?? {}, orientation ?? {})
    this.position = point(this.matrix[12], this.matrix[13], this.matrix[14])
    this.orientation = rotation(this.matrix)
  }
  get inverse() { return this.#inverse ??= new RigidTransform(invert(this.matrix)) }
}

class Space extends EventTarget {
  constructor(readonly locate: () => Mat | null, readonly viewer = false) { super() }
}

class ReferenceSpace extends Space {
  onreset: ((event: Event) => void) | null = null
  getOffsetReferenceSpace(offset: RigidTransform) {
    return new ReferenceSpace(() => {
      const origin = this.locate()
      return origin && multiply(origin, offset.matrix)
    }, this.viewer)
  }
}

function pose(space: Space, base: Space, emulated: boolean) {
  const a = space.locate(), b = base.locate()
  if (!a || !b) return null
  return { transform: new RigidTransform(multiply(invert(b), a)), emulatedPosition: emulated }
}

class Plane {
  readonly planeSpace: Space
  polygon: Point[] = []
  orientation: 'horizontal' | 'vertical' = 'horizontal'
  semanticLabel?: string
  lastChangedTime = 0
  #pose: Mat
  constructor(data: NativePlane, time: number) {
    this.#pose = identity()
    this.planeSpace = new Space(() => this.#pose)
    this.update(data, time)
  }
  update(data: NativePlane, time: number) {
    const m = matrix(data.m)
    if (!m || !Array.isArray(data.poly) || data.poly.length % 2) return
    this.#pose = m
    this.polygon = Array.from({ length: data.poly.length / 2 }, (_, i) => point(data.poly[2 * i], 0, data.poly[2 * i + 1]))
    this.orientation = data.vertical ? 'vertical' : 'horizontal'
    this.semanticLabel = data.label || undefined
    this.lastChangedTime = time
  }
}

class Anchor {
  readonly anchorSpace: Space
  constructor(private session: Session, readonly id: string, public pose: Mat) {
    this.anchorSpace = new Space(() => this.pose)
  }
  delete() {
    if (this.session.anchors.delete(this.id)) this.session.post({ type: 'unanchor', id: this.id })
  }
}

class HitSource {
  constructor(private session: Session) {}
  cancel() {
    this.session.hitSources.delete(this)
    if (!this.session.hitSources.size) this.session.post({ type: 'hit', on: false })
  }
}

/** WebXR's XRCPUDepthInformation, in 16-bit millimeters. */
class CPUDepth {
  readonly rawValueToMeters = .001
  readonly normDepthBufferFromNormView: { readonly matrix: Mat }
  #values: Uint16Array
  constructor(readonly width: number, readonly height: number, readonly data: ArrayBuffer, m: Mat) {
    this.normDepthBufferFromNormView = Object.freeze({ matrix: m })
    this.#values = new Uint16Array(data)
  }
  getDepthInMeters(x: number, y: number) {
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new RangeError('The point is outside the view.')
    const m = this.normDepthBufferFromNormView.matrix
    const u = m[0] * x + m[4] * y + m[12], v = m[1] * x + m[5] * y + m[13]
    const column = Math.min(this.width - 1, Math.max(0, Math.floor(u * this.width)))
    const row = Math.min(this.height - 1, Math.max(0, Math.floor(v * this.height)))
    return this.#values[row * this.width + column] * this.rawValueToMeters
  }
}

function depthFrom(data: NativeDepth | undefined) {
  const { w, h, mm } = data ?? {}
  const m = matrix(data?.m)
  if (!m || !Number.isInteger(w) || !Number.isInteger(h) || w! < 1 || h! < 1 || w! * h! > 1 << 18 || typeof mm !== 'string') return null
  let bytes: Uint8Array
  try {
    const decode = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array }).fromBase64
    bytes = decode ? decode(mm) : Uint8Array.from(atob(mm), c => c.charCodeAt(0))
  } catch { return null }
  if (bytes.byteLength !== w! * h! * 2) return null
  return new CPUDepth(w!, h!, bytes.slice().buffer, m)
}

class Frame {
  active = true
  constructor(readonly session: Session, readonly predictedDisplayTime: number) {}
  get detectedPlanes() {
    return this.session.has('plane-detection') ? new Set(this.session.planes.values()) : undefined
  }
  get trackedAnchors() {
    return this.session.has('anchors') ? new Set(this.session.anchors.values()) : undefined
  }
  getViewerPose(base: Space) {
    const { proj } = this.session
    const found = proj && pose(this.session.viewer, base, this.session.emulated)
    if (!found) return null
    const view = {
      eye: 'none', projectionMatrix: proj, transform: found.transform,
      recommendedViewportScale: null, requestViewportScale() {},
    }
    return { ...found, views: [view] }
  }
  getPose(space: Space, base: Space) {
    return pose(space, base, (space.viewer || base.viewer) && this.session.emulated)
  }
  getDepthInformation(_view: unknown) {
    // Not enabledFeatures: the page may hide depth sensing from three.js there (xrDepth.ts).
    if (!this.session.depthUsage) throw new DOMException('Depth sensing is off.', 'NotSupportedError')
    if (!this.active) throw new DOMException('The frame is not active.', 'InvalidStateError')
    return this.session.depth
  }
  getHitTestResults(source: HitSource) {
    const hit = this.session.hit
    if (!hit || !this.session.hitSources.has(source)) return []
    const space = new Space(() => hit)
    return [{
      getPose: (base: Space) => pose(space, base, false),
      createAnchor: () => this.createAnchor(new RigidTransform(hit), this.session.local),
    }]
  }
  createAnchor(transform: RigidTransform, space: Space) {
    const session = this.session
    if (!session.has('anchors')) return Promise.reject(new DOMException('Anchors are off.', 'NotSupportedError'))
    const origin = space.locate()
    if (!this.active || session.ended || !origin)
      return Promise.reject(new DOMException('The frame is not active.', 'InvalidStateError'))
    const anchor = new Anchor(session, crypto.randomUUID(), multiply(origin, transform.matrix))
    session.anchors.set(anchor.id, anchor)
    session.post({ type: 'anchor', id: anchor.id, m: Array.from(anchor.pose) })
    return Promise.resolve(anchor)
  }
}

// WebXR shows only the overlay element over the camera. Hide the rest of the
// page, including dialogs and popovers in the top layer, without changing layout.
// Dialogs the camera opens, such as its tape picker, are inside the overlay and stay
// visible: a hidden modal dialog would leave every camera button inert.
// Like Chrome's DOM overlay, the overlay itself is in the top layer (a manual popover):
// iOS WebKit clips a fixed element to a scrolling dialog it sits in.
const style = `
html.native-xr, html.native-xr body { background: transparent !important; }
html.native-xr body { visibility: hidden !important; overflow: hidden !important; }
html.native-xr dialog:not([data-native-xr-overlay], [data-native-xr-overlay] *), html.native-xr [popover]:not([data-native-xr-overlay], [data-native-xr-overlay] *) { visibility: hidden !important; }
html.native-xr ::backdrop { visibility: hidden !important; background: transparent !important; }
html.native-xr [data-native-xr-overlay] { visibility: visible !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important;
  width: auto !important; height: auto !important; max-width: none !important; max-height: none !important;
  margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; }
html.native-xr canvas[data-native-xr-layer] { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; z-index: 2147483646 !important; pointer-events: none !important; }`

class Session extends EventTarget {
  readonly mode = 'immersive-ar'
  readonly environmentBlendMode = 'alpha-blend'
  readonly interactionMode = 'screen-space'
  readonly inputSources: never[] = []
  readonly domOverlayState: { type: 'screen' } | null
  readonly renderState: { baseLayer: WebGLLayer | null; depthNear: number; depthFar: number; inlineVerticalFieldOfView: null } =
    { baseLayer: null, depthNear: .1, depthFar: 1000, inlineVerticalFieldOfView: null }
  visibilityState: 'visible' | 'hidden' = 'visible'
  onend: ((event: Event) => void) | null = null
  ended = false
  state: NativeFrame['state'] = 'none'
  view: Mat | null = null
  proj: Mat | null = null
  hit: Mat | null = null
  depth: CPUDepth | null = null
  readonly depthUsage?: 'cpu-optimized'
  readonly depthDataFormat?: 'luminance-alpha' | 'unsigned-short'
  readonly planes = new Map<string, Plane>()
  readonly anchors = new Map<string, Anchor>()
  readonly hitSources = new Set<HitSource>()
  readonly local = new ReferenceSpace(identity)
  readonly viewer = new ReferenceSpace(() => this.view, true)
  canvas?: HTMLCanvasElement
  attached = false
  #popover = false
  #callbacks = new Map<number, (time: number, frame: Frame) => void>()
  #next = 0

  constructor(readonly enabledFeatures: readonly string[], private overlay: Element | undefined,
    readonly post: (message: Record<string, unknown>) => void, private done: () => void,
    depthFormat?: 'luminance-alpha' | 'unsigned-short') {
    super()
    if (depthFormat && this.has('depth-sensing')) { this.depthUsage = 'cpu-optimized'; this.depthDataFormat = depthFormat }
    this.domOverlayState = overlay ? { type: 'screen' } : null
    if (overlay) {
      if (!document.getElementById('native-xr-style'))
        document.head.append(Object.assign(document.createElement('style'), { id: 'native-xr-style', textContent: style }))
      overlay.setAttribute('data-native-xr-overlay', '')
      document.documentElement.classList.add('native-xr')
      if (overlay instanceof HTMLElement && typeof overlay.showPopover === 'function' && !overlay.hasAttribute('popover')) {
        overlay.setAttribute('popover', 'manual')
        try { overlay.showPopover(); this.#popover = true } catch { overlay.removeAttribute('popover') }
      }
    }
  }
  get emulated() { return this.state !== 'normal' }
  has(feature: string) { return this.enabledFeatures.includes(feature) }

  updateRenderState(init: Partial<Session['renderState']> = {}) {
    if (this.ended) throw new DOMException('The session has ended.', 'InvalidStateError')
    const { depthNear, depthFar } = this.renderState
    Object.assign(this.renderState, init)
    if (this.renderState.depthNear !== depthNear || this.renderState.depthFar !== depthFar)
      this.post({ type: 'depth', near: this.renderState.depthNear, far: this.renderState.depthFar })
  }
  async requestReferenceSpace(type: string) {
    if (type === 'local') return this.local
    if (type === 'viewer') return this.viewer
    throw new DOMException(`The ${type} space is not supported.`, 'NotSupportedError')
  }
  requestAnimationFrame(callback: (time: number, frame: Frame) => void) {
    const id = ++this.#next
    if (!this.ended) this.#callbacks.set(id, callback)
    return id
  }
  cancelAnimationFrame(id: number) { this.#callbacks.delete(id) }
  async requestHitTestSource(options: { space: Space; offsetRay?: { origin: Point; direction: Point } }) {
    if (!this.has('hit-test') || this.ended) throw new DOMException('Hit tests are off.', 'NotSupportedError')
    const ray = options.offsetRay
    const straight = !ray || (ray.origin.x === 0 && ray.origin.y === 0 && ray.origin.z === 0 &&
      ray.direction.x === 0 && ray.direction.y === 0 && ray.direction.z < 0)
    // The app tests along the camera axis only.
    if (options.space !== this.viewer || !straight) throw new DOMException('Only the camera axis is supported.', 'NotSupportedError')
    const source = new HitSource(this)
    if (!this.hitSources.size) this.post({ type: 'hit', on: true })
    this.hitSources.add(source)
    return source
  }
  async end() { this.finish(true) }

  deliver(data: NativeFrame) {
    if (this.ended) return
    const time = performance.now()
    this.state = data.state === 'normal' || data.state === 'limited' ? data.state : 'none'
    this.view = this.state === 'none' ? null : matrix(data.view)
    this.proj = matrix(data.proj)
    this.hit = matrix(data.hit)
    if (data.depth && this.depthUsage) this.depth = depthFrom(data.depth)
    for (const id of data.planes?.removed ?? []) this.planes.delete(id)
    for (const p of data.planes?.set ?? []) {
      const plane = this.planes.get(p.id)
      if (plane) plane.update(p, time)
      else this.planes.set(p.id, new Plane(p, time))
    }
    for (const [id, values] of Object.entries(data.anchors ?? {})) {
      const anchor = this.anchors.get(id), m = matrix(values)
      if (anchor && m) anchor.pose = m
    }
    const callbacks = [...this.#callbacks.values()]
    this.#callbacks.clear()
    const frame = new Frame(this, time)
    for (const callback of callbacks) {
      try { callback(time, frame) } catch (error) { setTimeout(() => { throw error }) }
    }
    frame.active = false
  }
  setVisibility(state: 'visible' | 'hidden') {
    if (this.ended || this.visibilityState === state) return
    this.visibilityState = state
    this.dispatchEvent(new Event('visibilitychange'))
  }
  finish(notify: boolean) {
    if (this.ended) return
    this.ended = true
    this.#callbacks.clear()
    this.hitSources.clear()
    this.depth = null
    if (notify) this.post({ type: 'end' })
    if (this.overlay) {
      if (this.#popover && this.overlay instanceof HTMLElement) {
        try { this.overlay.hidePopover() } catch { /* Already closed with its page. */ }
        this.overlay.removeAttribute('popover')
      }
      this.overlay.removeAttribute('data-native-xr-overlay')
      document.documentElement.classList.remove('native-xr')
    }
    this.canvas?.removeAttribute('data-native-xr-layer')
    if (this.attached) this.canvas?.remove()
    this.done()
    const event = Object.assign(new Event('end'), { session: this })
    this.onend?.(event)
    this.dispatchEvent(event)
  }
}

class WebGLLayer {
  readonly framebuffer = null
  readonly antialias: boolean
  readonly ignoreDepthValues = false
  fixedFoveation: number | null = null
  readonly framebufferWidth: number
  readonly framebufferHeight: number
  constructor(session: Session, gl: WebGLRenderingContext | WebGL2RenderingContext, init: { antialias?: boolean; framebufferScaleFactor?: number } = {}) {
    if (!(session instanceof Session) || session.ended) throw new DOMException('The session has ended.', 'InvalidStateError')
    this.antialias = init.antialias ?? true
    // Three device pixels per point is more than the overlay needs. Two keeps it sharp and fast.
    const scale = Math.min(Math.max(init.framebufferScaleFactor ?? 1, .2), 1) * Math.min(devicePixelRatio || 1, 2)
    this.framebufferWidth = Math.max(1, Math.round(innerWidth * scale))
    this.framebufferHeight = Math.max(1, Math.round(innerHeight * scale))
    const canvas = gl.canvas
    if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) {
      // WebXR draws to the headset. Here the page's own canvas sits under the overlay.
      canvas.setAttribute('data-native-xr-layer', '')
      session.canvas = canvas
      if (!canvas.isConnected) { document.body.append(canvas); session.attached = true }
    }
  }
  getViewport() { return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight } }
  static getNativeFramebufferScaleFactor() { return 1 }
}

class System extends EventTarget {
  active?: Session
  constructor(private info: NativeInfo, private post: (message: Record<string, unknown>) => void) { super() }
  async isSessionSupported(mode: string) { return mode === 'immersive-ar' && this.info.xr }
  async requestSession(mode: string, init: { requiredFeatures?: string[]; optionalFeatures?: string[]; domOverlay?: { root: Element };
    depthSensing?: { usagePreference?: string[]; dataFormatPreference?: string[] } } = {}) {
    if (mode !== 'immersive-ar' || !this.info.xr) throw new DOMException(`The ${mode} mode is not supported.`, 'NotSupportedError')
    if (this.active) throw new DOMException('A camera session is already running.', 'InvalidStateError')
    const root = init.domOverlay?.root
    // LiDAR depth arrives on the CPU as 16-bit millimeters, like Chrome's luminance-alpha data.
    const usage = init.depthSensing?.usagePreference ?? [], formats = init.depthSensing?.dataFormatPreference ?? []
    const depthFormat = !this.info.depth || !init.depthSensing || (usage.length && !usage.includes('cpu-optimized')) ? undefined
      : formats.length ? formats.find((f): f is 'luminance-alpha' | 'unsigned-short' => f === 'luminance-alpha' || f === 'unsigned-short') : 'luminance-alpha'
    const usable = (feature: string) => feature === 'depth-sensing' ? !!depthFormat
      : supported.includes(feature) && (feature !== 'dom-overlay' || !!root)
    const missing = (init.requiredFeatures ?? []).filter(f => !usable(f))
    if (missing.length) throw new DOMException(`Not supported: ${missing.join(', ')}.`, 'NotSupportedError')
    const features = [...new Set(['viewer', 'local', ...(init.requiredFeatures ?? []), ...(init.optionalFeatures ?? []).filter(usable)])]
    const session = new Session(Object.freeze(features), features.includes('dom-overlay') ? root : undefined,
      this.post, () => { if (this.active === session) this.active = undefined }, depthFormat)
    this.active = session
    this.post({ type: 'start', planes: features.includes('plane-detection'), depth: features.includes('depth-sensing') })
    return session
  }
}

/** Present ARKit as WebXR when this page runs in the retwin app's web view. */
export function installNativeXR(host = globalThis as Host) {
  const info = host.__retwinNative, handler = host.webkit?.messageHandlers?.retwinXR
  if (!info?.xr || !handler || host.__retwinXR) return false
  const post = (message: Record<string, unknown>) => handler.postMessage(message)
  const system = new System(info, post)
  Object.defineProperty(host.navigator, 'xr', { value: system, configurable: true })
  for (const [name, value] of [['XRRigidTransform', RigidTransform], ['XRWebGLLayer', WebGLLayer]] as const)
    Object.defineProperty(host, name, { value, configurable: true, writable: true })
  // Every context can already draw this layer. Replace any built-in version too:
  // it would wait for a WebXR device that this web view does not have.
  for (const context of [host.WebGLRenderingContext, host.WebGL2RenderingContext])
    if (context) Object.defineProperty(context.prototype, 'makeXRCompatible', { value: async () => {}, configurable: true, writable: true })
  host.__retwinXR = Object.freeze({
    frame: (data: NativeFrame) => system.active?.deliver(data),
    ended: () => system.active?.finish(false),
    visibility: (state: 'visible' | 'hidden') => system.active?.setVisibility(state),
    reset: () => {
      // ARKit restarted tracking: earlier planes and the world origin are gone.
      system.active?.planes.clear()
      system.active?.local.dispatchEvent(new Event('reset'))
    },
  })
  return true
}
