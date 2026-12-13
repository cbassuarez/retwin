import { describe, expect, it } from 'vitest'
import { DepthOcclusion, depthMeters, hideDepthFromThree } from './xrDepth'

const matrix = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1])

describe('real-world depth for occlusion', () => {
  it('reads 16-bit and float depth in meters, with unknown as 0', () => {
    const short = new Uint16Array([1500, 0, 65535, 250])
    expect(Array.from(depthMeters({ width: 2, height: 2, data: short.buffer, rawValueToMeters: .001 }, 'luminance-alpha'))
      .map(v => +v.toFixed(4))).toEqual([1.5, 0, 65.535, .25])
    const float = new Float32Array([2, NaN, -1, Infinity])
    expect(Array.from(depthMeters({ width: 2, height: 2, data: float.buffer, rawValueToMeters: 1 }, 'float32'))).toEqual([2, 0, 0, 0])
  })

  it('hides depth sensing from three.js, which would stop the frame loop on a phone', () => {
    const session = { enabledFeatures: ['local', 'depth-sensing', 'hit-test'] } as unknown as XRSession
    expect(hideDepthFromThree(session)).toBe(true)
    expect(session.enabledFeatures).toEqual(['local', 'hit-test'])
    expect(hideDepthFromThree(session)).toBe(false)
    expect(hideDepthFromThree({} as XRSession)).toBe(false)
  })

  it('writes depth only, before everything else, and keeps the last map between depth frames', () => {
    const occlusion = new DepthOcclusion('luminance-alpha')
    const { material } = occlusion.mesh
    expect([material.colorWrite, material.depthWrite, occlusion.mesh.frustumCulled]).toEqual([false, true, false])
    expect(occlusion.mesh.renderOrder).toBeLessThan(-1000)
    const view = { projectionMatrix: matrix } as unknown as XRView
    const viewport = { x: 0, y: 0, width: 400, height: 800 } as XRViewport
    occlusion.update(null, view, viewport)
    expect(material.uniforms.live.value).toBe(false)
    const data = new Uint16Array([1000, 2000]).buffer
    occlusion.update({ width: 2, height: 1, data, rawValueToMeters: .001, normDepthBufferFromNormView: { matrix } }, view, viewport)
    expect(material.uniforms.live.value).toBe(true)
    expect(Array.from(material.uniforms.depthMap.value.image.data)).toEqual([1, 2])
    expect(material.uniforms.viewport.value.toArray()).toEqual([0, 0, 400, 800])
    occlusion.update(undefined, view, viewport)
    expect(material.uniforms.live.value).toBe(true)
    // No view, no occlusion.
    occlusion.update(undefined, undefined, undefined)
    expect(material.uniforms.live.value).toBe(false)
    occlusion.dispose()
  })
})
