/// <reference types="webxr" />
import { Matrix4, type WebGLRenderer } from 'three'
import { cameraReader, type Binding, type RawView } from './xrCamera'
import { contrastScore, sampleLimit, SplatContrast } from './splatContrast'
import type { cameraTwin } from './cameraTwin'

const fs = `#version 300 es
precision highp float;
uniform sampler2D camera;
uniform vec2 uv[${sampleLimit}];
uniform int count;
out vec4 color;
void main() {
  int i = int(gl_FragCoord.x);
  if (i>=count) discard;
  color = vec4(texture(camera,uv[i]).rgb,1.);
}`

export class XRSplat {
  private binding?: Binding
  private gpu?: ReturnType<typeof cameraReader>
  private last = -Infinity
  private contrast = new SplatContrast()
  constructor(private session:XRSession, private renderer:WebGLRenderer) {}

  reset() {
    this.last = -Infinity
    this.contrast = new SplatContrast()
  }

  observe(time:number, pose:XRViewerPose, twin:ReturnType<typeof cameraTwin>) {
    if (time-this.last<250 || this.session.visibilityState!=='visible' || pose.emulatedPosition) return
    this.last = time
    let score: number | undefined
    try {
      const view = pose.views?.[0] as RawView | undefined
      const camera = view?.camera
      if (!view || !camera || !(camera.width>0 && camera.height>0)) return
      const projection = new Matrix4().fromArray(view.projectionMatrix)
        .multiply(new Matrix4().fromArray(view.transform.inverse.matrix))
      const uv = twin.backdrop(projection)
      if (!uv.length) return
      const gl = this.renderer.getContext() as WebGL2RenderingContext
      if (!gl?.createVertexArray || gl.isContextLost()) return
      this.binding ??= (this.renderer.xr.getBinding?.() ?? new XRWebGLBinding(this.session,gl)) as Binding
      const texture = this.binding.getCameraImage?.(camera)
      if (!texture) return
      this.gpu ??= cameraReader(gl,fs,sampleLimit,1)
      score = this.gpu.sample(texture, program => {
        gl.uniform1i(gl.getUniformLocation(program,'count'),uv.length/2)
        gl.uniform2fv(gl.getUniformLocation(program,'uv[0]'),uv)
      }, pixels => contrastScore(pixels,uv.length/2))
    } catch {
      // Optional raw camera access may disappear between frames.
    } finally {
      twin.tint(this.contrast.choose(score,true))
    }
  }

  dispose() {
    this.gpu?.dispose()
    this.gpu = this.binding = undefined
  }
}
