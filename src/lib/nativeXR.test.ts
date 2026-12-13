import { describe, expect, it, vi } from 'vitest'
import { installNativeXR, RigidTransform, type NativeFrame } from './nativeXR'

function host(xr = true, depth = false) {
  const postMessage = vi.fn()
  const h = {
    navigator: {} as { xr?: any },
    __retwinNative: { xr, clip: true, version: 1, depth },
    webkit: { messageHandlers: { retwinXR: { postMessage } } },
    WebGLRenderingContext: class {},
    WebGL2RenderingContext: class {},
  } as any
  return { h, postMessage, sent: () => postMessage.mock.calls.map(c => c[0]) }
}

// A camera 1.5 m up, turned 90° left (looking along -X), and a floor hit 2 m ahead.
const view = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1.5, 0, 1]
const proj = [1.5, 0, 0, 0, 0, .7, 0, 0, 0, 0, -1, -1, 0, 0, -.2, 0]
const hit = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, 0, 0, 1]
const frame = (extra: Partial<NativeFrame> = {}): NativeFrame => ({ state: 'normal', view, proj, ...extra })

async function start(features: { requiredFeatures?: string[]; optionalFeatures?: string[]; depthSensing?: object } = {}, depth = false) {
  const t = host(true, depth)
  expect(installNativeXR(t.h)).toBe(true)
  const session = await t.h.navigator.xr.requestSession('immersive-ar', features)
  const step = (data: NativeFrame) => new Promise<any>(resolve => {
    session.requestAnimationFrame((_: number, f: any) => resolve(f))
    t.h.__retwinXR.frame(data)
  })
  return { ...t, session, step }
}

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => expect(Array.from(a).map(v => +v.toFixed(5))).toEqual(Array.from(b).map(v => +v.toFixed(5)))
const xyzw = (p: { x: number; y: number; z: number; w: number }) => [p.x, p.y, p.z, p.w]

describe('native WebXR bridge', () => {
  it('stays out of browsers without the app', () => {
    const plain = host()
    delete plain.h.webkit
    expect(installNativeXR(plain.h)).toBe(false)
    expect(plain.h.navigator.xr).toBeUndefined()
    const noAR = host(false)
    expect(installNativeXR(noAR.h)).toBe(false)
    expect(noAR.h.navigator.xr).toBeUndefined()
  })

  it('offers immersive AR and the globals three.js needs', async () => {
    const { h, sent } = host()
    installNativeXR(h)
    await expect(h.navigator.xr.isSessionSupported('immersive-ar')).resolves.toBe(true)
    await expect(h.navigator.xr.isSessionSupported('immersive-vr')).resolves.toBe(false)
    expect(typeof h.XRWebGLLayer).toBe('function')
    expect(typeof h.XRRigidTransform).toBe('function')
    await expect(new h.WebGL2RenderingContext().makeXRCompatible()).resolves.toBeUndefined()
    await expect(h.navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['depth-sensing'] })).rejects.toThrow('depth-sensing')
    // DOM overlay needs a root element.
    await expect(h.navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['dom-overlay'] })).rejects.toThrow('dom-overlay')
    expect(sent()).toEqual([])
  })

  it('enables supported features and starts ARKit once', async () => {
    const { session, sent, h } = await start({ requiredFeatures: ['hit-test'], optionalFeatures: ['anchors', 'camera-access', 'plane-detection'] })
    expect(session.enabledFeatures).toEqual(['viewer', 'local', 'hit-test', 'anchors', 'plane-detection'])
    expect(session.renderState).not.toHaveProperty('layers')
    expect(sent()).toEqual([{ type: 'start', planes: true, depth: false }])
    await expect(h.navigator.xr.requestSession('immersive-ar')).rejects.toThrow('already running')
  })

  it('passes LiDAR depth as CPU depth information', async () => {
    const depthSensing = { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] }
    // Without LiDAR, or for GPU depth, depth sensing stays off.
    const plain = await start({ optionalFeatures: ['depth-sensing'], depthSensing })
    expect(plain.session.enabledFeatures).not.toContain('depth-sensing')
    expect(plain.session.depthUsage).toBeUndefined()
    const gpu = await start({ optionalFeatures: ['depth-sensing'], depthSensing: { usagePreference: ['gpu-optimized'] } }, true)
    expect(gpu.session.enabledFeatures).not.toContain('depth-sensing')

    const { session, sent, h, step } = await start({ optionalFeatures: ['depth-sensing'], depthSensing }, true)
    expect(session.enabledFeatures).toContain('depth-sensing')
    expect(session.depthUsage).toBe('cpu-optimized')
    expect(session.depthDataFormat).toBe('luminance-alpha')
    expect(sent()).toEqual([{ type: 'start', planes: false, depth: true }])
    // The page hides the feature from three.js, which would read GPU depth (xrDepth.ts).
    Object.defineProperty(session, 'enabledFeatures', { value: ['viewer', 'local'] })
    // The depth is read during the frame, like a WebXR frame callback.
    const read = (data: NativeFrame) => new Promise<any>(resolve => {
      session.requestAnimationFrame((_: number, f: any) => resolve(f.getDepthInformation({})))
      h.__retwinXR.frame(data)
    })
    expect(await read(frame())).toBeNull()
    // 2×2 map: 1 m, 2 m on top; unknown, 3.5 m below. The view is turned a quarter for the map.
    const values = new Uint16Array([1000, 2000, 0, 3500])
    const mm = Buffer.from(values.buffer).toString('base64')
    const m = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1]
    const depth = await read(frame({ depth: { w: 2, h: 2, mm, m } }))
    expect([depth.width, depth.height, depth.rawValueToMeters]).toEqual([2, 2, .001])
    expect(Array.from(new Uint16Array(depth.data))).toEqual([1000, 2000, 0, 3500])
    close(depth.normDepthBufferFromNormView.matrix, m)
    // View (0.1, 0.1) is map (0.9, 0.1): the top right value.
    expect(depth.getDepthInMeters(.1, .1)).toBe(2)
    expect(depth.getDepthInMeters(.9, .9)).toBe(0)
    expect(() => depth.getDepthInMeters(1.2, 0)).toThrow(RangeError)
    // Frames without new depth keep the last map. A malformed map is dropped.
    expect(await read(frame())).toBe(depth)
    expect(await read(frame({ depth: { w: 3, h: 2, mm, m } }))).toBeNull()
    const ended = await step(frame())
    expect(() => ended.getDepthInformation({})).toThrow('not active')
  })

  it('reports the camera pose and projection, and loses the pose with tracking', async () => {
    const { session, step } = await start()
    const local = await session.requestReferenceSpace('local')
    const viewer = await session.requestReferenceSpace('viewer')
    await expect(session.requestReferenceSpace('local-floor')).rejects.toThrow()
    let f = await step(frame())
    const pose = f.getViewerPose(local)
    close(pose.transform.matrix, view)
    close(pose.views[0].projectionMatrix, proj)
    expect(pose.emulatedPosition).toBe(false)
    close(xyzw(pose.transform.position), [0, 1.5, 0, 1])
    close(f.getPose(viewer, viewer).transform.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    f = await step(frame({ state: 'limited' }))
    expect(f.getViewerPose(local).emulatedPosition).toBe(true)
    f = await step(frame({ state: 'none' }))
    expect(f.getViewerPose(local)).toBeNull()
  })

  it('hits along the camera axis only, relative to any space', async () => {
    const { session, step, sent } = await start({ requiredFeatures: ['hit-test'] })
    const local = await session.requestReferenceSpace('local')
    const viewer = await session.requestReferenceSpace('viewer')
    await expect(session.requestHitTestSource({ space: local })).rejects.toThrow('camera axis')
    const source = await session.requestHitTestSource({ space: viewer })
    expect(sent().at(-1)).toEqual({ type: 'hit', on: true })
    let f = await step(frame({ hit }))
    const [result] = f.getHitTestResults(source)
    close(result.getPose(local).transform.matrix, hit)
    // 2 m ahead of a camera 1.5 m up: 1.5 m below and 2 m along its -Z.
    close(xyzw(result.getPose(viewer).transform.position), [0, -1.5, -2, 1])
    f = await step(frame({ hit: null }))
    expect(f.getHitTestResults(source)).toEqual([])
    source.cancel()
    expect(sent().at(-1)).toEqual({ type: 'hit', on: false })
  })

  it('keeps each plane object while ARKit refines it', async () => {
    const { session, step } = await start({ optionalFeatures: ['plane-detection'] })
    const local = await session.requestReferenceSpace('local')
    const floor = { id: 'A', m: hit, poly: [-1, -1, 1, -1, 1, 1], vertical: false, label: 'floor' }
    let f = await step(frame({ planes: { set: [floor] } }))
    const [plane] = f.detectedPlanes
    expect(plane.semanticLabel).toBe('floor')
    expect(plane.orientation).toBe('horizontal')
    expect(plane.polygon.map((p: any) => [p.x, p.y, p.z])).toEqual([[-1, 0, -1], [1, 0, -1], [1, 0, 1]])
    close(f.getPose(plane.planeSpace, local).transform.matrix, hit)
    f = await step(frame({ planes: { set: [{ ...floor, poly: [-2, -2, 2, -2, 2, 2, -2, 2] }] } }))
    expect([...f.detectedPlanes]).toEqual([plane])
    expect(plane.polygon).toHaveLength(4)
    f = await step(frame())
    expect(f.detectedPlanes.size).toBe(1)
    f = await step(frame({ planes: { removed: ['A'] } }))
    expect(f.detectedPlanes.size).toBe(0)
  })

  it('clears planes when ARKit restarts tracking', async () => {
    const { session, step, h } = await start({ optionalFeatures: ['plane-detection'] })
    const local = await session.requestReferenceSpace('local')
    const reset = vi.fn()
    local.addEventListener('reset', reset)
    await step(frame({ planes: { set: [{ id: 'A', m: hit, poly: [0, 0, 1, 0, 1, 1], vertical: false }] } }))
    h.__retwinXR.reset()
    expect(reset).toHaveBeenCalledOnce()
    expect((await step(frame())).detectedPlanes.size).toBe(0)
  })

  it('creates anchors in ARKit and follows their updates', async () => {
    const { session, step, sent, h } = await start({ optionalFeatures: ['anchors'] })
    const local = await session.requestReferenceSpace('local')
    const viewer = await session.requestReferenceSpace('viewer')
    // Anchors are created during a frame. One meter in front of the camera, which looks along -X.
    let created: Promise<any> | undefined
    let f = await new Promise<any>(resolve => {
      session.requestAnimationFrame((_: number, current: any) => {
        created = current.createAnchor(new RigidTransform({ x: 0, y: 0, z: -1 }), viewer)
        resolve(current)
      })
      h.__retwinXR.frame(frame())
    })
    const anchor = await created!
    const message = sent().at(-1)
    expect(message.type).toBe('anchor')
    close(message.m.slice(12, 15), [-1, 1.5, 0])
    expect(f.trackedAnchors.has(anchor)).toBe(true)
    const moved = [...hit.slice(0, 12), -1.02, 1.5, 0, 1]
    f = await step(frame({ anchors: { [anchor.id]: moved } }))
    close(f.getPose(anchor.anchorSpace, local).transform.matrix, moved)
    anchor.delete()
    expect(sent().at(-1)).toEqual({ type: 'unanchor', id: anchor.id })
    expect(f.trackedAnchors.size).toBe(0)
    await expect(f.createAnchor(new RigidTransform(), local)).rejects.toThrow()
  })

  it('ends from the page or from ARKit, once', async () => {
    const page = await start()
    const ended = vi.fn()
    page.session.addEventListener('end', ended)
    const later = vi.fn()
    page.session.requestAnimationFrame(later)
    await page.session.end()
    expect(page.sent().at(-1)).toEqual({ type: 'end' })
    page.h.__retwinXR.frame(frame())
    expect(later).not.toHaveBeenCalled()
    await page.session.end()
    expect(ended).toHaveBeenCalledOnce()
    // The page can start again after the end.
    await expect(page.h.navigator.xr.requestSession('immersive-ar')).resolves.toBeTruthy()

    const app = await start()
    const onend = vi.fn()
    app.session.onend = onend
    app.h.__retwinXR.ended('camera')
    expect(onend).toHaveBeenCalledOnce()
    expect(app.sent().map((m: any) => m.type)).toEqual(['start'])
  })

  it('reports visibility changes from the app', async () => {
    const { session, h } = await start()
    const changed = vi.fn()
    session.addEventListener('visibilitychange', changed)
    h.__retwinXR.visibility('hidden')
    h.__retwinXR.visibility('hidden')
    expect(session.visibilityState).toBe('hidden')
    h.__retwinXR.visibility('visible')
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('composes and inverts rigid transforms', () => {
    const half = Math.SQRT1_2
    const t = new RigidTransform({ x: 1, y: 2, z: 3 }, { x: 0, y: half, z: 0, w: half })
    close([t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w], [0, half, 0, half])
    close(xyzw(t.inverse.position), [3, -2, -1, 1])
    const back = t.inverse.inverse
    close(back.matrix, t.matrix)
    expect(() => new RigidTransform({}, { x: 0, y: 0, z: 0, w: 0 })).toThrow()
  })
})
