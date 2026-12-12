/// <reference types="webxr" />
import { Matrix4, Vector3, type Group, type WebGLRenderer } from 'three'
import type { RoomGuide } from './roomGuide'

// WebXR Raw Camera Access is optional. The image and the pose must come
// from the same XRView, inside the XRSession's animation frame. Never
// sample the composited framebuffer (it includes Retwin's own virtual tape).
type Camera = { width: number; height: number }
type RawView = XRView & { camera?: Camera | null }
type Binding = XRWebGLBinding & { getCameraImage?: (camera: Camera) => WebGLTexture | null }
export type Check = {
  message: string; visualOnly?: boolean; point?: Vector3; correction?: Vector3
  // Signed meters along the sampled strip's across vector. Zero is a reading.
  offset?: number; evidence?: 'steady' | 'multiview'
}
type RGB = [number, number, number]
type Strip = {
  center: Vector3; along: Vector3; across: Vector3; width: number; color?: RGB
  samples?: { center: Vector3; across: Vector3 }[]
}
const shortRun = 'Compare this short section by eye. Check the ends separately.'
const fallback = 'Compare the tape with the guide by eye, or use Retwin Field for a camera check.'
const steady = 'Aim at a straight stretch of tape. Move closer and keep both edges in view.'
const acquiring = 'Hold still with both tape edges in view.'
const columns = 161, rows = 9, spacing = .010
const half = (columns - 1) / 2
// Rectify onto the floor at about one millimetre per sample. Use a
// slightly wider window on broad stock so both backgrounds stay visible.
const pitch = (width: number) => Math.max(.001, width / 60)
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

function sameInk(ink: RGB, expected?: RGB) {
  if (!expected) return true
  const hi = Math.max(...expected), lo = Math.min(...expected)
  const max = Math.max(...ink), min = Math.min(...ink)
  if (hi - lo < 40) {
    if (max - min > 80) return false
    return hi < 90 ? max < 132 : lo > 170 ? min > 105 : true
  }
  if (max - min < 26) return false
  return ink.every((x, i) => Math.abs((x - min) / (max - min) - (expected[i] - lo) / (hi - lo)) < .48)
}

// Opposing signed RGB edges must bracket a uniform strip at the physical
// roll width. An isolated seam, flat shadow or competing pair is ambiguous.
function rowOffset(pixels: Uint8Array, row: number, width: number, expected?: RGB) {
  const at = (x: number, c: number) => pixels[(row * columns + x) * 4 + c]
  const step = pitch(width), span = width / step
  const delta = Math.max(1, Math.min(3, Math.floor(span / 7)))
  const magnitude = new Float32Array(columns)
  const edges: number[] = []
  for (let i = delta; i < columns - delta; i++) {
    let m = 0
    for (let c = 0; c < 3; c++) m += (at(i + delta, c) - at(i - delta, c)) ** 2
    magnitude[i] = Math.sqrt(m)
  }
  for (let i = delta + 2; i < columns - delta - 2; i++) {
    if (magnitude[i] >= 52 && magnitude[i] >= magnitude[i - 1] && magnitude[i] > magnitude[i + 1]) edges.push(i)
  }
  let result: number | undefined
  function midpoint(i: number) {
    let weight = 0, sum = 0
    for (let j = i - delta; j <= i + delta; j++) {
      if (j < 1 || j >= columns) continue
      let s = 0
      for (let c = 0; c < 3; c++) s += (at(j, c) - at(j - 1, c)) ** 2
      const m = Math.sqrt(s)
      weight += m; sum += m * (j - .5)
    }
    return weight ? sum / weight : i
  }
  for (let a = 0; a < edges.length; a++) for (let b = a + 1; b < edges.length; b++) {
    const i = edges[a], j = edges[b]
    if (Math.abs(j - i - span) > span * .13 + 2 || i <= delta * 2 || j >= columns - delta * 2) continue
    const left = midpoint(i), right = midpoint(j)
    if (Math.abs(right - left - span) > Math.max(1.5, span * .12)) continue
    const ink: RGB = [0, 0, 0]
    let contrast = 0, rightContrast = 0, alignment = 0, noise = 0
    for (let c = 0; c < 3; c++) {
      const sample = (t: number) => at(Math.round(left + t * (right - left)), c)
      const center = (sample(.24) + sample(.5) + sample(.76)) / 3
      ink[c] = center
      const x = center - at(i - 2 * delta, c), y = center - at(j + 2 * delta, c)
      alignment += x * y
      contrast += x * x; rightContrast += y * y
      for (let k = 0; k < 7; k++) noise += (sample(.20 + .10 * k) - center) ** 2 / 7
    }
    if (Math.min(contrast, rightContrast) < 55 ** 2 || alignment < .7 * Math.sqrt(contrast * rightContrast) ||
      noise > Math.min(30 ** 2, .06 * Math.min(contrast, rightContrast)) || !sameInk(ink, expected)) continue
    const shift = ((left + right) / 2 - half) * step
    if (result != null && Math.abs(shift - result) > .002) return
    result = shift
  }
  return result
}

/** Signed cross-track error in metres. Pixels are a 161 × 9 RGBA strip
 * rectified at pitch(width) metres per column, 10 mm between stations. */
export function tapeOffset(pixels: Uint8Array, width: number, expected?: RGB) {
  if (!Number.isFinite(width) || width < .009 || width > .12 || pixels.length !== rows * columns * 4) return
  const observations: number[] = []
  for (let row = 0; row < rows; row++) {
    const v = rowOffset(pixels, row, width, expected)
    if (v != null) observations.push(v)
  }
  if (observations.length < 7) return
  const m = median(observations)
  if (observations.some(x => Math.abs(x - m) > .0035) ||
    Math.abs(median(observations.slice(0, 3)) - median(observations.slice(-3))) > .003) return
  return m
}

type Run = RoomGuide['runs'][number] & { color?: RGB }

// Precompute the actual band centreline including the selected tape side.
// The eye can move along any portion of a run, including dense scan meshes.
export function tapeStrip(plan: RoomGuide, index: number) {
  const run: Run = plan.runs[index]
  if (!run) return
  const path: Vector3[] = []
  const station: number[] = []
  let length = 0
  const [a, b] = run.band
  for (let i = 0; i < a.length; i++) {
    const p = new Vector3((a[i][0] + b[i][0]) / 2 - plan.center.x, 0, (a[i][2] + b[i][2]) / 2 - plan.center.z)
    if (path.length) {
      const d = p.distanceTo(path[path.length - 1])
      if (d < .0001) continue
      length += d
    }
    path.push(p); station.push(length)
  }
  if (length < .12) return
  function point(d: number) {
    let lo = 0, hi = station.length - 1
    while (hi - lo > 1) {
      const i = (lo + hi) >> 1
      if (station[i] < d) lo = i
      else hi = i
    }
    return path[lo].clone().lerp(path[hi], (d - station[lo]) / (station[hi] - station[lo]))
  }
  return (world: Matrix4, eye: Matrix4): Strip | undefined => {
    const origin = new Vector3().setFromMatrixPosition(eye)
    const forward = new Vector3(0, 0, -1).transformDirection(eye)
    if (forward.y > -.45) return
    const depth = (world.elements[13] - origin.y) / forward.y
    if (!(depth > .18 && depth < 2.4)) return
    const target = origin.addScaledVector(forward, depth).applyMatrix4(world.clone().invert())
    let best = .25 ** 2, d = 0
    for (let i = 1; i < path.length; i++) {
      const p = path[i - 1], q = path[i], dx = q.x - p.x, dz = q.z - p.z
      const t = Math.max(0, Math.min(1, ((target.x - p.x) * dx + (target.z - p.z) * dz) / (dx * dx + dz * dz)))
      const distance = (target.x - p.x - t * dx) ** 2 + (target.z - p.z - t * dz) ** 2
      if (distance >= best) continue
      best = distance; d = station[i - 1] + t * (station[i] - station[i - 1])
    }
    if (best >= .25 ** 2) return
    d = Math.max(.06, Math.min(length - .06, d))
    // Rectify nine separate local normals on the curve. Check both bend
    // radius and conditioning of the offset curve: around a tight corner two
    // adjacent cross sections could sample the very same physical pixels.
    function patch(mid: number) {
      const samples: { center: Vector3; across: Vector3 }[] = []
      const tangent = point(mid + .035).sub(point(mid - .035)).normalize()
      for (let k = -4; k <= 4; k++) {
        const here = mid + k * spacing
        const center = point(here)
        const ahead = point(here + .016), back = point(here - .016)
        const dir = ahead.clone().sub(back).normalize()
        if (dir.dot(tangent) < .90 || center.distanceTo(ahead.lerp(back, .5)) > .0025) return
        const across = new Vector3(-dir.z, 0, dir.x).normalize().transformDirection(world)
        const previous = samples[samples.length - 1]
        if (previous && previous.across.distanceTo(across) * pitch(run.width) * half > spacing * .8) return
        samples.push({ center: center.applyMatrix4(world), across })
      }
      return { ...samples[4], along: tangent.transformDirection(world), width: run.width, color: run.color, samples }
    }
    for (const shift of [0, -.024, .024, -.05, .05, -.08, .08, -.12, .12, -.16, .16, -.20, .20]) {
      const mid = d + shift
      if (mid < .06 || mid > length - .06 || target.distanceTo(point(mid)) > .25) continue
      const result = patch(mid)
      if (result) return result
    }
  }
}

// The camera is a read-only opaque texture. Project floor coordinates per
// fragment in the same XRView. Read back only 1,449 texels, never a frame.
const vs = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p*2.-1.,0.,1.);
}`
const fs = `#version 300 es
precision highp float;
uniform sampler2D camera;
uniform mat4 projection;
uniform vec3 center[9], across[9];
out vec4 color;
void main() {
  int row=int(gl_FragCoord.y);
  vec3 p = center[row] + (gl_FragCoord.x-80.5)*across[row];
  vec4 clip = projection * vec4(p,1.);
  color = vec4(texture(camera,.5+.5*clip.xy/clip.w).rgb,1.);
}`

function compile(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()
  if (!program) throw Error()
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)
      if (!shader) throw Error()
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error()
    return program
  } catch (e) {
    gl.deleteProgram(program)
    throw e
  }
}

function reader(gl: WebGL2RenderingContext) {
  const program = compile(gl)
  const fbo = gl.createFramebuffer(), output = gl.createTexture(), vao = gl.createVertexArray()
  const pixels = new Uint8Array(columns * rows * 4)
  const dispose = () => {
    gl.deleteProgram(program); gl.deleteFramebuffer(fbo)
    gl.deleteTexture(output); gl.deleteVertexArray(vao)
    pixels.fill(0)
  }
  if (!fbo || !output || !vao) { dispose(); throw Error() }
  let allocated = false
  function sample(texture: WebGLTexture, projection: Matrix4, strip: Strip) {
    // Restore all shared Three state even on a permission/lifetime failure.
    const state = (key: number) => gl.getParameter(key)
    const flags = [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE, gl.RASTERIZER_DISCARD].filter(flag => gl.isEnabled(flag))
    const draw = state(gl.DRAW_FRAMEBUFFER_BINDING), read = state(gl.READ_FRAMEBUFFER_BINDING)
    const active = state(gl.ACTIVE_TEXTURE), viewport = state(gl.VIEWPORT), previous = state(gl.CURRENT_PROGRAM)
    const oldMask = state(gl.COLOR_WRITEMASK), array = state(gl.VERTEX_ARRAY_BINDING)
    const pack = state(gl.PIXEL_PACK_BUFFER_BINDING)
    const params = [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS, gl.PACK_ALIGNMENT]
    const saved = params.map(state)
    gl.activeTexture(gl.TEXTURE0)
    const previousTexture = state(gl.TEXTURE_BINDING_2D), sampler = state(gl.SAMPLER_BINDING)
    try {
      flags.forEach(flag => gl.disable(flag))
      gl.bindVertexArray(vao)
      gl.useProgram(program)
      gl.colorMask(true, true, true, true)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.bindSampler(0, null)
      if (!allocated) {
        gl.bindTexture(gl.TEXTURE_2D, output)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, columns, rows)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error()
        allocated = true
      }
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.viewport(0, 0, columns, rows)
      gl.uniform1i(gl.getUniformLocation(program, 'camera'), 0)
      gl.uniformMatrix4fv(gl.getUniformLocation(program, 'projection'), false, projection.elements)
      const samples = strip.samples!
      gl.uniform3fv(gl.getUniformLocation(program, 'center[0]'), samples.flatMap(p => p.center.toArray()))
      gl.uniform3fv(gl.getUniformLocation(program, 'across[0]'), samples.flatMap(p => p.across.clone().multiplyScalar(pitch(strip.width)).toArray()))
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      params.forEach(k => gl.pixelStorei(k, k === gl.PACK_ALIGNMENT ? 1 : 0))
      pixels.fill(0)
      gl.readPixels(0, 0, columns, rows, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return tapeOffset(pixels, strip.width, strip.color)
    } finally {
      pixels.fill(0)
      params.forEach((k, i) => gl.pixelStorei(k, saved[i]))
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack)
      gl.bindTexture(gl.TEXTURE_2D, previousTexture)
      gl.bindSampler(0, sampler)
      gl.activeTexture(active)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3])
      gl.colorMask(oldMask[0], oldMask[1], oldMask[2], oldMask[3])
      gl.bindVertexArray(array)
      gl.useProgram(previous)
      flags.forEach(flag => gl.enable(flag))
    }
  }
  return { sample, dispose }
}

// Exclude clipped, grazing and poorly sampled views. Resolution is measured
// perpendicular to the projected run, accounting for foreshortening.
export function visibleStrip(strip: Strip, camera: Camera, projection: Matrix4) {
  const { center, across, along, width } = strip
  if (!(camera.width > 0 && camera.height > 0 && width >= .009 && width <= .12)) return false
  function image(u: number, v: number, base = center, normal = across) {
    const p = base.clone().addScaledVector(normal, u).addScaledVector(along, v)
    const m = projection.elements
    if (!(m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15] > .05)) return
    p.applyMatrix4(projection)
    if (!(Math.abs(p.x) < .96 && Math.abs(p.y) < .96 && Math.abs(p.z) < 1)) return
    return { x: camera.width * p.x / 2, y: camera.height * p.y / 2 }
  }
  const extent = pitch(width) * half, halfLength = spacing * 4
  for (const sign of [-1, 1]) for (const end of [-1, 1]) {
    if (!image(extent * sign, halfLength * end)) return false
  }
  for (const sample of strip.samples ?? []) {
    if (!image(-extent, 0, sample.center, sample.across) || !image(extent, 0, sample.center, sample.across)) return false
  }
  const a = image(0, -halfLength), b = image(0, halfLength), c = image(-width / 2, 0), d = image(width / 2, 0)
  if (!a || !b || !c || !d) return false
  const dx = b.x - a.x, dy = b.y - a.y, span = Math.hypot(dx, dy)
  const px = Math.abs(dx * (d.y - c.y) - dy * (d.x - c.x)) / span
  return span >= 32 && px >= Math.max(12, width / .0025)
}

// A half degree about any axis. Use the trace of the relative rotation
// to include camera roll even if the optical center has stayed put.
const rotationLimit = 1 + 2 * Math.cos(Math.PI / 360)
function still(a: Matrix4, b: Matrix4) {
  const p = a.elements, q = b.elements
  let trace = 0
  for (let i = 0; i < 12; i++) if (i % 4 !== 3) trace += p[i] * q[i]
  return trace >= rotationLimit && Math.hypot(p[12]-q[12], p[13]-q[13], p[14]-q[14]) <= .006
}

type Reading = {
  offset: number; time: number; eye: Vector3; point: Vector3; normal: Vector3; view?: Matrix4
}
function sameView(a: Reading, b: Reading) {
  return a.eye.distanceTo(b.eye) <= .006 && a.point.distanceTo(b.point) <= .008 &&
    a.normal.dot(b.normal) >= .9999 && (a.view && b.view ? still(a.view,b.view) : a.view === b.view)
}

// Both paths estimate the local offset against the locked guide. Repeated
// samples from one phone pose cannot verify the AR frame or reduce its bias.
// Never use the observation to correct the world pose being assessed.
export class EdgeHistory {
  private reads: Reading[] = []
  private mounted = false
  clear() { this.reads = []; this.mounted = false }
  check(strip: Strip, eye: Vector3, offset: number | undefined, time: number, view?: Matrix4): Check {
    const { center, across } = strip
    if (offset == null || ![offset,time,...eye.toArray(),...center.toArray(),...across.toArray()].every(Number.isFinite) ||
      (view && !view.elements.every(Number.isFinite))) {
      this.clear()
      return { message: 'Show both edges of the laid tape against a clear floor.' }
    }
    const next = { offset, time, eye: eye.clone(), point: center.clone(), normal: across.clone(), view: view?.clone() }
    const last = this.reads.at(-1)
    if (last && (time <= last.time || time - last.time > 420 || Math.abs(offset - last.offset) > .004 ||
      (this.mounted && !sameView(last,next)))) this.clear()
    this.reads = this.reads.filter(r =>
      time - r.time < 1350 && center.distanceTo(r.point) < .12 && across.dot(r.normal) > .99
    )
    this.reads.push(next)
    this.mounted = false
    const elapsed = time - this.reads[0].time
    if (this.reads.length < 3 || elapsed < 200) return { message: acquiring }
    const offsets = this.reads.map(r => r.offset)
    const value = median(offsets)
    if (offsets.some(n => Math.abs(n - value) > .003)) {
      this.clear()
      return { message: 'The edges moved between views. Look again.' }
    }
    const multiview = this.reads.some(r => r.eye.distanceTo(eye) > .025)
    if (!multiview) {
      if (this.reads.length < 7 || elapsed < 800 || Math.max(...offsets) - Math.min(...offsets) > .002 ||
        !this.reads.every(r => sameView(r,next))) return { message: acquiring }
      this.mounted = true
    }
    const evidence = multiview ? 'multiview' : 'steady'
    if (Math.abs(value) < .005) return {
      message: 'Tape appears close to the guide here. Check critical marks separately.', offset: value, evidence
    }
    const correction = across.clone().multiplyScalar(-value)
    return {
      message: 'Tape appears offset here. Check the arrow against a physical mark.',
      point: center.clone().sub(correction), correction, offset: value, evidence
    }
  }
}

export class XRTape {
  private binding?: Binding
  private gpu?: ReturnType<typeof reader>
  private history = new EdgeHistory()
  private find?: ReturnType<typeof tapeStrip>
  private run = -1
  private last = -Infinity
  private closed = false
  private current: Check = { message: steady }
  private lastEye?: Matrix4
  private lastWorld?: Matrix4

  constructor(private session: XRSession, private renderer: WebGLRenderer, private plan: RoomGuide) { }

  clear() {
    this.run = -1
    this.find = undefined
    this.reset(steady)
  }

  private reset(message: string) {
    this.last = -Infinity
    this.lastEye = this.lastWorld = undefined
    this.history.clear()
    this.current = { message, visualOnly: message===fallback || message===shortRun }
    return this.current
  }

  observe(frame: XRFrame, pose: XRViewerPose, mesh: Group, run: number): Check {
    if (this.closed || run < 0 || !this.plan.runs[run] || !mesh.visible || pose.emulatedPosition ||
      frame.session !== this.session || this.session.visibilityState !== 'visible') return this.reset(steady)
    const view = pose.views?.[0] as RawView | undefined
    try {
      const camera = view?.camera
      if (!view || !camera) return this.reset(fallback)
      if (this.run !== run) {
        this.reset(steady)
        this.run = run
        this.find = tapeStrip(this.plan, run)
      }
      if (!this.find) return this.reset(shortRun)
      const now = performance.now()
      const eye = new Matrix4().fromArray(view.transform.matrix)
      if (!eye.elements.every(Number.isFinite) || now < this.last) return this.reset(steady)
      mesh.updateWorldMatrix(true, false)
      if (this.lastEye && now - this.last < 120) {
        if (eye.elements.some((n, i) => Math.abs(n - this.lastEye!.elements[i]) > .08)) return this.reset(steady)
        if (this.current.evidence) {
          // An XR camera texture is valid for exactly one frame. Withdraw
          // even a cached reading if access, the viewpoint or the guide changed.
          if (!this.binding?.getCameraImage?.(camera)) return this.reset(fallback)
          if (!still(this.lastEye,eye) || !this.lastWorld || !still(this.lastWorld,mesh.matrixWorld)) {
            if (this.current.evidence === 'steady') return this.reset(acquiring)
            this.current = { message: acquiring }
          }
        }
        return this.current
      }
      if (now - this.last > 420) this.history.clear()
      this.last = now
      this.lastEye = eye
      this.lastWorld = mesh.matrixWorld.clone()
      const projection = new Matrix4().fromArray(view.projectionMatrix).multiply(new Matrix4().fromArray(view.transform.inverse.matrix))
      const strip = this.find(mesh.matrixWorld, eye)
      if (!strip || !visibleStrip(strip, camera, projection)) {
        this.history.clear()
        return this.current = { message: steady }
      }
      const gl = this.renderer.getContext() as WebGL2RenderingContext
      if (!gl?.createVertexArray || gl.isContextLost() || typeof XRWebGLBinding === 'undefined') return this.reset(fallback)
      this.binding ??= (this.renderer.xr.getBinding?.() ?? new XRWebGLBinding(this.session, gl)) as Binding
      const texture = this.binding?.getCameraImage?.(camera)
      if (!texture) return this.reset(fallback)
      this.gpu ??= reader(gl)
      const offset = this.gpu.sample(texture, projection, strip)
      return this.current = this.history.check(strip, new Vector3().setFromMatrixPosition(eye), offset, now, eye)
    } catch {
      // A UA can revoke raw access or invalidate an opaque texture at any
      // time. Never convert that into a positive check or abort placement.
      return this.reset(fallback)
    }
  }

  dispose() {
    this.closed = true
    this.gpu?.dispose()
    this.gpu = undefined
    this.binding = undefined
    this.clear()
  }
}
