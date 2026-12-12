import { describe, expect, it, vi } from 'vitest'
import { Group, Matrix4, PerspectiveCamera, Vector3, type WebGLRenderer } from 'three'
import { roomGuide } from './roomGuide'
import { newSession } from './session'
import { EdgeHistory, tapeOffset, tapeStrip, visibleStrip, XRTape } from './xrTape'

const blue: [number, number, number] = [35, 68, 192]
// Render observed irregular edges onto the rectified floor patch. This
// exercises the same pixel path as the WebGL readback. No visible guides.
function image(bands: number[], width = 48, slope = 0, ink = blue, clutter = 0) {
  const b = new Uint8Array(161 * 9 * 4)
  for (let y = 0; y < 9; y++)for (let x = 0; x < 161; x++) {
    const tape = bands.some(shift => Math.abs(x - 80 - shift - (y - 4) * slope - .2) < width / 2)
    const noise = (x * 13 + y * 19) % 9 - 4
    for (let c = 0; c < 3; c++) b[(y * 161 + x) * 4 + c] = Math.min(255, Math.max(0, (tape ? ink[c] : 185) + noise + (x % 3 === 0 && tape ? clutter : 0)))
    b[(y * 161 + x) * 4 + 3] = 255
  }
  return b
}

function fixture(side: 'left' | 'right' | 'center' = 'center', corner = false) {
  const s = newSession('rim')
  s.features.site.properties.tapeWidth = .048
  s.features.layout.properties.lines = [{
    id: 'a', source: 'manual', label: 'line', plane: 'floor',
    lane: { side }, pts: corner ? [[0, 0, 0], [1, 0, 0], [1, 0, 1]] : [[3, 0, 4], [4, 0, 4], [5, 0, 4]]
  }]
  return roomGuide(s)!
}
const down = (x = 0, y = 1, z = 0) => new Matrix4().makeRotationX(-Math.PI / 2).setPosition(x, y, z)
const strip = { center: new Vector3(), along: new Vector3(1, 0, 0), across: new Vector3(0, 0, 1), width: .048 }

describe('raw camera tape checks', () => {
  it.each([-25, -12, 0, 19, 37])('recovers a signed %i mm cross-track offset', mm => {
    const observed = tapeOffset(image([mm]), .048, blue)
    expect(observed).toBeDefined()
    expect(Math.abs(observed! * 1000 - mm)).toBeLessThan(1)
  })
  it('accepts neutral black and white tape on a contrasting floor', () => {
    expect(tapeOffset(image([0], 48, 0, [20, 20, 20]), .048, [10, 10, 10])).toBeDefined()
    expect(tapeOffset(image([0], 48, 0, [252, 252, 252]), .048, [241, 241, 242])).toBeDefined()
  })
  it('withholds guidance for one edge, two plausible strips, mismatched ink, wrong width, missing signal, noise or a bend', () => {
    for (const bad of [
      image([]), image([74]), image([-34, 34]), image([0], 48, 0, [180, 40, 35]),
      image([0], 29), image([0], 48, 0, [179, 184, 190]), image([0], 48, 1.5),
      image([0], 48, 0, blue, 112), new Uint8Array()
    ]) expect(tapeOffset(bad, .048, blue)).toBeUndefined()
    const covered = image([10])
    covered.fill(0, 0, 161 * 4 * 3)
    expect(tapeOffset(covered, .048, blue)).toBeUndefined()
  })
  it('respects band side, world rotation, run-relative floor origin and vertical camera projection', () => {
    const world = new Matrix4().makeRotationY(Math.PI / 2).setPosition(1, .3, -2)
    const eye = down(1, 1.5, -2)
    for (const side of ['left', 'right', 'center'] as const) {
      const sample = tapeStrip(fixture(side), 0)!(world, eye)!
      expect(sample.center.x).toBeCloseTo(1 + (side === 'left' ? -.024 : side === 'right' ? .024 : 0), 5)
      expect(sample.center.y).toBeCloseTo(.3)
      expect(sample.center.z).toBeCloseTo(-2)
      expect(sample.across.x).toBeCloseTo(1)
      const p = new PerspectiveCamera(60, 1, .01, 5).projectionMatrix.multiply(eye.clone().invert())
      expect(visibleStrip(sample, { width: 1200, height: 1200 }, p)).toBe(true)
      expect(visibleStrip(sample, { width: 120, height: 120 }, p)).toBe(false)
      expect(visibleStrip({ ...sample, center: new Vector3(0, 3, 0) }, { width: 1200, height: 1200 }, p)).toBe(false)
    }
  })
  it('searches beside a corner but never across it, outside the plan or near the horizon', () => {
    const find = tapeStrip(fixture('center', true), 0)!
    const patch = find(new Matrix4(), down(.5, 1, -.5))!
    expect(patch.samples).toHaveLength(9)
    expect(patch.samples!.every(s => s.center.x < .499 && Math.abs(s.center.z + .5) < .001)).toBe(true)
    expect(find(new Matrix4(), down(2, 1, -2))).toBeUndefined()
    expect(find(new Matrix4(), new Matrix4())).toBeUndefined()
  })
  it('follows a curved band with a different local normal at each station', () => {
    const s = newSession('rim')
    s.features.layout.properties.lines = [{
      id: 'arc', source: 'manual', label: 'arc', plane: 'floor', pts: Array.from({ length: 161 }, (_, i) => {
        const t = (i - 80) * .005
        return [Math.sin(t), 0, Math.cos(t)]
      })
    }]
    const p = roomGuide(s)!
    const result = tapeStrip(p, 0)!(new Matrix4(), down(0, 1, 1 - p.center.z))!
    expect(result.samples![0].across.x).toBeLessThan(-.03)
    expect(result.samples![8].across.x).toBeGreaterThan(.03)
    for (const obs of result.samples!) expect(Math.hypot(obs.center.x, obs.center.z + p.center.z)).toBeCloseTo(1, 4)
  })
  it('uses several observations and a viewpoint change, then points from measured tape to planned tape', () => {
    const h = new EdgeHistory()
    const eye = new Vector3(0, 1, 0)
    for (const t of [0, 140, 280]) expect(h.check(strip, eye, .012, t).point).toBeUndefined()
    const r = h.check(strip, eye.clone().setX(.04), .012, 420)
    expect(r.evidence).toBe('multiview')
    expect(r.offset).toBeCloseTo(.012)
    expect(r.point?.z).toBeCloseTo(.012)
    expect(r.correction?.z).toBeCloseTo(-.012)
    expect(r.point!.add(r.correction!).length()).toBeCloseTo(0)
    expect(h.check(strip, eye, undefined, 560).point).toBeUndefined()
    expect(h.check(strip, eye, .012, 700).point).toBeUndefined()
    expect(h.check(strip, eye, .012, 1500).point).toBeUndefined()
    expect(h.check(strip, eye, .012, 1640).point).toBeUndefined()
    expect(h.check(strip, eye.clone().setX(.04), -.012, 1780).point).toBeUndefined()
  })
  it('avoids grading a local match', () => {
    const h = new EdgeHistory()
    for (let i = 0; i < 3; i++) {
      const r = h.check(strip, new Vector3(i * .018, 1, 0), .001, i * 130)
      expect(r.correction).toBeUndefined()
      if (i === 2) expect(r.message).toContain('Check critical marks separately')
    }
  })
  it.each([-.012,0,.003,.015])('shows a steady single-view estimate only after sustained observations, signed %i m', offset => {
    const h = new EdgeHistory()
    const eye = new Vector3(0, 1, 0)
    for (let i = 0; i < 7; i++) {
      const r = h.check(strip, eye, offset + (i%2)*.0004, 120*i, down())
      expect(r.offset).toBeUndefined()
      expect(r.evidence).toBeUndefined()
    }
    const result = h.check(strip, eye, offset, 840, down())
    expect(result.evidence).toBe('steady')
    expect(result.offset).toBeCloseTo(offset)
    if (Math.abs(offset) < .005) expect(result.correction).toBeUndefined()
    else {
      expect(result.correction?.z).toBeCloseTo(-offset)
      expect(result.point?.z).toBeCloseTo(offset)
    }
    expect(h.check(strip, eye, undefined, 960, down()).offset).toBeUndefined()
    expect(h.check(strip, eye, offset, 1080, down()).offset).toBeUndefined()
  })
  it('discards a steady estimate after a changed pose, section, disagreement, restart or interruption', () => {
    const eye = new Vector3(0,1,0)
    for (const [point,offset,view,time] of [
      [strip,.01,down(.04),980],
      [strip,.01,down().multiply(new Matrix4().makeRotationZ(.01)),980],
      [{ ...strip, center: new Vector3(.02,0,0) },.01,down(),980],
      [strip,.0125,down(),980],
      [strip,NaN,down(),980],
      [strip,.01,down(),840],
      [strip,.01,down(),1300],
    ] as const) {
      const h = new EdgeHistory()
      for (let i = 0; i < 6; i++) expect(h.check(strip,eye,.01,i*140,down()).offset).toBeUndefined()
      expect(h.check(strip,eye,.01,840,down()).evidence).toBe('steady')
      const r = h.check(point,new Vector3().setFromMatrixPosition(view),offset,time,view)
      expect(r.evidence).toBeUndefined()
      expect(r.offset).toBeUndefined()
      expect(r.correction).toBeUndefined()
    }
  })
  it('does not make a stationary estimate from too few samples, slow drift or unstable tape', () => {
    for (const mode of ['sparse','drift','unstable']) {
      const h = new EdgeHistory()
      for (let i = 0; i < 20; i++) {
        const eye = new Vector3(mode==='drift'?i*.0015:0,1,0)
        const r = h.check(strip, eye, mode==='unstable'?.003*(i%2):0, (mode==='sparse'?300:120)*i)
        expect(r.offset).toBeUndefined()
      }
    }
  })
  it('withdraws cached results on camera revocation, movement or a shift in the locked guide', () => {
    const session = { visibilityState: 'visible' } as XRSession
    const frame = { session } as XRFrame
    const camera = { width:1200, height:1200 }
    const projectionMatrix = new PerspectiveCamera(60,1,.01,5).projectionMatrix.elements
    const gl = { createVertexArray:vi.fn(), isContextLost:()=>false }
    const binding = { getCameraImage:vi.fn(():object|null => ({})) }
    const renderer = { xr:{getBinding:()=>binding}, getContext:()=>gl } as unknown as WebGLRenderer
    const clock = vi.spyOn(performance,'now')
    vi.stubGlobal('XRWebGLBinding',class {})
    try {
      for (const fault of ['revoke','move','guide','lost edges']) {
        const mesh = new Group()
        const observer = new XRTape(session,renderer,fixture())
        // Emulate GPU readback only. Use the live frame/pose and history paths.
        const gpu = { sample:vi.fn(():number|undefined => .013), dispose:vi.fn() }
        Object.assign(observer,{gpu})
        const see = (time:number, eye=down()) => {
          clock.mockReturnValue(time)
          const transform = {matrix:eye.elements,inverse:{matrix:eye.clone().invert().elements}}
          const pose = {views:[{camera,projectionMatrix,transform}]} as unknown as XRViewerPose
          return observer.observe(frame,pose,mesh,0)
        }
        for (let i=0; i<7; i++) see(120*i)
        expect(see(840)).toMatchObject({offset:.013,evidence:'steady'})
        expect(see(867).offset).toBe(.013)
        if (fault==='revoke') binding.getCameraImage.mockReturnValueOnce(null)
        if (fault==='guide') mesh.position.z += .01
        if (fault==='lost edges') gpu.sample.mockReturnValueOnce(undefined)
        const result = see(fault==='lost edges'?960:884,fault==='move'?down(.012):down())
        expect(result.offset).toBeUndefined()
        expect(result.correction).toBeUndefined()
        expect(see(1080).offset).toBeUndefined()
        observer.dispose()
      }
    } finally { clock.mockRestore(); vi.unstubAllGlobals() }
  })
  it('handles raw camera absence or revoked access without touching the renderer', () => {
    const session = { visibilityState: 'visible' } as XRSession
    const observer = new XRTape(session, {} as WebGLRenderer, fixture())
    const frame = { session } as XRFrame
    for (const view of [{}, { get camera() { throw Error('Denied') } }]) {
      const pose = { views: [view] } as unknown as XRViewerPose
      const r = observer.observe(frame, pose, new Group(), 0)
      expect(r.message).toContain('by eye')
      expect(r.correction).toBeUndefined()
    }
    observer.clear()
    observer.dispose()
    observer.dispose()
  })
})
