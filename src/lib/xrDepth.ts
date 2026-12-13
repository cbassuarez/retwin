/// <reference types="webxr" />
import { AlwaysDepth, DataTexture, FloatType, Matrix4, Mesh, NearestFilter, PlaneGeometry, RedFormat, ShaderMaterial, Vector4 } from 'three'

// Real-world occlusion from WebXR depth sensing (cpu-optimized). Chrome reads it from
// ARCore. In the iPhone app, nativeXR.ts reads it from ARKit's LiDAR depth.

/** The depth-sensing request for requestSession. three.js r170 reads depth only through a
 * projection-layer binding, which phones do not have: see hideDepthFromThree. */
export const depthRequest = { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] }

type CPUDepth = { width: number; height: number; data: ArrayBuffer; rawValueToMeters: number; normDepthBufferFromNormView: { matrix: Float32Array } }

/** Depth in meters, row by row from the top, 0 where unknown. */
export function depthMeters(info: Pick<CPUDepth, 'width' | 'height' | 'data' | 'rawValueToMeters'>, format: string, out?: Float32Array<ArrayBuffer>) {
  const count = info.width * info.height
  const raw = format === 'float32' ? new Float32Array(info.data, 0, count) : new Uint16Array(info.data, 0, count)
  const meters = out?.length === count ? out : new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const value = raw[i] * info.rawValueToMeters
    meters[i] = Number.isFinite(value) && value > 0 ? value : 0
  }
  return meters
}

/** three.js r170 calls a WebGL binding's getDepthInformation for any session with depth
 * sensing, and phones have no binding: its frame loop would stop. This code reads the
 * depth itself, so it hides the feature from three.js. Call before setSession. */
export function hideDepthFromThree(session: XRSession) {
  const features = session.enabledFeatures
  if (!features?.includes('depth-sensing')) return false
  Object.defineProperty(session, 'enabledFeatures', { value: features.filter(f => f !== 'depth-sensing'), configurable: true })
  return true
}

const vertexShader = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }'
const fragmentShader = `
uniform sampler2D depthMap;
uniform mat4 uvTransform;
uniform mat4 projection;
uniform vec4 viewport;
uniform bool live;
void main() {
  // Normalized view coordinates start at the top left.
  vec2 view = vec2((gl_FragCoord.x - viewport.x) / viewport.z, 1.0 - (gl_FragCoord.y - viewport.y) / viewport.w);
  vec2 uv = (uvTransform * vec4(view, 0.0, 1.0)).xy;
  float d = live && all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0))) ? texture2D(depthMap, uv).r : 0.0;
  if (d <= 0.0) { gl_FragDepth = 1.0; return; }
  // A little behind the measured surface: the grid and tape on a floor or wall stay in
  // front of it, and anything closer than the surface they lie on hides them.
  d += 0.03 + 0.02 * d;
  vec4 clip = projection * vec4(0.0, 0.0, -d, 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
}`

/** Draw first. It writes the real-world depth and no color. */
export class DepthOcclusion {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>
  private texture?: DataTexture
  private meters?: Float32Array<ArrayBuffer>
  private last?: ArrayBuffer
  constructor(private format: string) {
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, depthTest: true, depthWrite: true, depthFunc: AlwaysDepth, colorWrite: false,
      uniforms: { depthMap: { value: null }, uvTransform: { value: new Matrix4() }, projection: { value: new Matrix4() },
        viewport: { value: new Vector4(0, 0, 1, 1) }, live: { value: false } },
    })
    this.mesh = new Mesh(new PlaneGeometry(2, 2), material)
    this.mesh.name = 'Real depth'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1e6
  }
  update(info: CPUDepth | null | undefined, view: XRView | undefined, viewport: XRViewport | undefined) {
    const u = this.mesh.material.uniforms
    if (!view || !viewport) { u.live.value = false; return }
    u.projection.value.fromArray(view.projectionMatrix)
    u.viewport.value.set(viewport.x, viewport.y, viewport.width, viewport.height)
    // A frame without new depth keeps the last map.
    if (!info) return
    u.uvTransform.value.fromArray(info.normDepthBufferFromNormView.matrix)
    if (info.data === this.last && u.live.value) return
    this.last = info.data
    const { width, height } = info
    if (!this.texture || this.texture.image.width !== width || this.texture.image.height !== height) {
      this.texture?.dispose()
      this.meters = new Float32Array(width * height)
      this.texture = new DataTexture(this.meters, width, height, RedFormat, FloatType)
      this.texture.minFilter = this.texture.magFilter = NearestFilter
      u.depthMap.value = this.texture
    }
    depthMeters(info, this.format, this.meters)
    this.texture.needsUpdate = true
    u.live.value = true
  }
  dispose() {
    this.texture?.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
