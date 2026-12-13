/// <reference types="webxr" />
// WebXR Raw Camera Access is optional. The image and the pose must come
// from the same XRView, inside the XRSession's animation frame. Never
// sample the composited framebuffer (it includes Retwin's own virtual tape).
export type Camera = { width: number; height: number }
export type RawView = XRView & { camera?: Camera | null }
export type Binding = XRWebGLBinding & { getCameraImage?: (camera: Camera) => WebGLTexture | null }

const vs = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p*2.-1.,0.,1.);
}`

function compile(gl: WebGL2RenderingContext, fs: string) {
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

// Keep camera pixels inside the draw call. Only the reduced result escapes.
export function cameraReader(gl: WebGL2RenderingContext, fs: string, columns: number, rows: number) {
  const program = compile(gl, fs)
  const fbo = gl.createFramebuffer(), output = gl.createTexture(), vao = gl.createVertexArray()
  const pixels = new Uint8Array(columns * rows * 4)
  const dispose = () => {
    gl.deleteProgram(program); gl.deleteFramebuffer(fbo)
    gl.deleteTexture(output); gl.deleteVertexArray(vao)
    pixels.fill(0)
  }
  if (!fbo || !output || !vao) { dispose(); throw Error() }
  let allocated = false
  function sample<T>(texture: WebGLTexture, configure: (program: WebGLProgram) => void, reduce: (pixels: Uint8Array) => T) {
    // Restore all shared Three state even on a permission/lifetime failure.
    const state = (key: number) => gl.getParameter(key)
    const flags = [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE, gl.RASTERIZER_DISCARD].filter(flag => gl.isEnabled(flag))
    const draw = state(gl.DRAW_FRAMEBUFFER_BINDING), read = state(gl.READ_FRAMEBUFFER_BINDING)
    const active = state(gl.ACTIVE_TEXTURE), viewport = state(gl.VIEWPORT), previous = state(gl.CURRENT_PROGRAM)
    // A just-disposed Three material can still be bound. Switching programs
    // completes its deletion, so it cannot be rebound in the finally block.
    const restore = previous && !gl.getProgramParameter(previous,gl.DELETE_STATUS) ? previous : null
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
      configure(program)
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      params.forEach(k => gl.pixelStorei(k, k === gl.PACK_ALIGNMENT ? 1 : 0))
      pixels.fill(0)
      gl.readPixels(0, 0, columns, rows, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      return reduce(pixels)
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
      gl.useProgram(restore)
      flags.forEach(flag => gl.enable(flag))
    }
  }
  return { sample, dispose }
}
