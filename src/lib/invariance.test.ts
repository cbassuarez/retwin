// Invariance: things that must not change the answer.
//   - turning the phone: the same pixels, rotated into a portrait frame, key to the same place
//   - a session exported and imported again is the same session, scans included in this browser
//   - units are display only: a length survives being shown and re-entered in either unit
// Mirror invariance of the twin keying is in twinfit.mirror.test.ts.
import { describe, expect, it } from 'vitest'
import { intrinsicsFromHfov, pixelToPlane, project, type Intrinsics, type Pose } from './camera'
import { KeyTracker } from './keying'
import { profileLines } from './layout'
import { m3, rng, v3, type Mat3, type Vec3 } from './linalg'
import { profileById } from './profiles'
import { renderScene, withNoise, type Frame } from './render'
import type { KeyScene } from './scene'
import { measuredStock } from './tape'
import { attachImported, newSession, parseSession, serializeSession, type SessionThing } from './session'
import { lookAt } from '../test/lookAt'

const W = 960, H = 540

/** Rotate an RGBA frame 90° clockwise: pixel (i, j) goes to (H-1-j, i). */
function rotateCW(f: Frame): Frame {
  const out = new Uint8ClampedArray(f.data.length)
  const w2 = f.height
  for (let j = 0; j < f.height; j++) {
    for (let i = 0; i < f.width; i++) {
      const s = (j * f.width + i) * 4, d = (i * w2 + (f.height - 1 - j)) * 4
      out[d] = f.data[s]; out[d + 1] = f.data[s + 1]; out[d + 2] = f.data[s + 2]; out[d + 3] = f.data[s + 3]
    }
  }
  return { width: f.height, height: f.width, data: out }
}

// The same rotation in the camera frame: x' = -y, y' = x (OpenCV axes, pixel centres at integers).
const RZ: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1]
const portraitK = (K: Intrinsics): Intrinsics => ({ ...K, cx: K.height - 1 - K.cy, cy: K.cx, width: K.height, height: K.width })
const portraitPose = (p: Pose): Pose => ({ R: m3.mul(RZ, p.R), t: m3.mulVec(RZ, p.t) })

describe('turning the phone changes nothing', () => {
  for (const profile of ['mba-bezel', 'tutorial']) {
    it(`${profile}: landscape and the same pixels in portrait key to the same place`, () => {
      const prof = profileById(profile)
      const scene: KeyScene = JSON.parse(JSON.stringify(prof.scene))
      for (const t of scene.tags) { t.status = 'surveyed'; t.sigma = 0.0008 }
      const K = intrinsicsFromHfov(W, H, 68)
      const Kp = portraitK(K)
      const floorY = -scene.floorToCenter
      const pts: { X: Vec3; n: Vec3 }[] = [
        { X: [0.4, floorY, 0.5], n: [0, 1, 0] }, { X: [-0.6, floorY, 0.9], n: [0, 1, 0] }, { X: [0.9, -0.2, 0], n: [0, 0, 1] },
      ]
      const g = rng(11)
      const keyR = scene.shapes[0].size / 2
      let worstShift = 0, worstR95Ratio = 0, compared = 0
      for (let trial = 0; trial < 6; trial++) {
        const d = Math.max(1.4, keyR * 3) * (0.9 + 0.3 * g.next())
        const yaw = 0.5 * (g.next() - 0.5), pitch = 0.05 + 0.25 * g.next()
        const eye: Vec3 = [d * Math.sin(yaw), Math.max(d * Math.sin(pitch), floorY + 0.6), d * Math.cos(yaw)]
        const truth = lookAt(eye, [0.05 * g.gauss(), -0.15, 0])
        const land = withNoise(renderScene(scene, K, truth, { supersample: 2, noise: 0, seed: trial }), 2.5, 100 + trial)
        const port = rotateCW(land)
        const truthP = portraitPose(truth)
        const down = m3.mulVec(truth.R, [0, -1, 0])
        const tl = new KeyTracker(K, scene), tp = new KeyTracker(Kp, scene)
        const rl = tl.process(land, down)
        const rp = tp.process(port, m3.mulVec(RZ, down))
        expect(rp.ok).toBe(rl.ok)
        if (!rl.ok || !rp.ok || !rl.sol || !rp.sol) continue
        for (const p of pts) {
          // Where on the real surface each orientation's overlay draws the point.
          const ul = project(K, rl.sol.pose, p.X), up = project(Kp, rp.sol.pose, p.X)
          if (!ul || !up) continue
          const al = pixelToPlane(K, truth, ul, p.n, v3.dot(p.n, p.X))
          const ap = pixelToPlane(Kp, truthP, up, p.n, v3.dot(p.n, p.X))
          const el = tl.errorAt(p.X, p.n), ep = tp.errorAt(p.X, p.n)
          if (!al || !ap || !el || !ep) continue
          compared++
          worstShift = Math.max(worstShift, v3.norm(v3.sub(al, ap)) / el.r95)
          worstR95Ratio = Math.max(worstR95Ratio, Math.abs(ep.r95 / el.r95 - 1))
        }
      }
      console.log(`${profile}: ${compared} point comparisons; worst landscape-vs-portrait shift ${(worstShift * 100).toFixed(1)}% of r95; worst r95 change ${(worstR95Ratio * 100).toFixed(1)}%`)
      expect(compared).toBeGreaterThan(6)
      // Same pixels: the drawn point may move by numerical noise only, far inside the error radius.
      expect(worstShift).toBeLessThan(0.1)
      expect(worstR95Ratio).toBeLessThan(0.05)
    }, 300_000)
  }
})

function fullSession(): SessionThing {
  const s = newSession('mba-bezel', 'Round trip')
  const prof = profileById('mba-bezel')
  s.attributes.units = 'mm'
  s.attributes.notes = 'Bezel centre to floor 65.0 in (tape measure), 2026-12-10.\nSecond line with "quotes" and ünïcödé.'
  s.features.layout.properties.lines = profileLines(prof).map((l, i) => ({ ...l, lane: { side: i % 2 ? 'outside' : 'center', stockId: 'painters-green-48', towards: [0.5, -1.5494, 0.5] } }))
  s.features.layout.properties.lines.push({ id: 'l-man', label: 'Floor line 1', plane: 'floor', pts: [[-0.6096, -1.5494, 0.6096], [0.6096, -1.5494, 0.6096]], source: 'manual' })
  s.features.checks.properties.entries.push({ id: 'c1', label: 'Floor line 1', X: [0, -1.5494, 0.6096], plane: 'floor', predicted: 0.0041, measured: 0.0016, at: '2026-12-10T18:00:00.000Z' })
  s.features.checks.properties.trust = 1.07
  s.features.camera.properties = { hfovDeg: 68.4, calibrated: true, focalSigma: 0.004, intrinsics: { ...intrinsicsFromHfov(W, H, 68.4), cx: 482.5 }, principal: { dx: 0.0021, dy: -0.0014, sigma: 0.0009, angle: 90, calibrated: true } }
  const site = s.features.site.properties
  site.measuredTapeWidth = 0.0472
  site.customStock = measuredStock(47.2, { sigmaMm: 0.1, name: 'Caliper roll' })
  s.features.twin.properties.datumToKey = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  s.features.twin.properties.scans.push(
    { id: 'scan-a', name: 'cave.obj', blobs: [{ id: 'blob-a1', name: 'cave.obj', size: 12_903_940, type: 'model/obj' }, { id: 'blob-a2', name: 'texture_1.jpg', size: 492_384, type: 'image/jpeg' }], triangles: 162_015, toKey: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], keyFit: { feature: 'Bezel circle', center: [0.1, 1.2, -3], normal: [0, 0, 1], radius: 1.0605, rmsM: 0.0079, coverageDeg: 288, points: 5120, floorY: -1.6510, sideBalance: 0.98 }, visible: true },
    { id: 'scan-b', name: 'gallery.obj', blobs: [{ id: 'blob-b1', name: 'gallery.obj', size: 1000, type: 'model/obj' }], triangles: 900, keyFit: { feature: 'Bezel circle', center: [0, 0, 0], normal: [0, 0, -1], radius: 1.0605, rmsM: 0.008, coverageDeg: 90, points: 300, floorY: null, sideBalance: 0.01 }, visible: false },
  )
  return s
}

/** Every number in the session is finite (JSON would silently turn NaN and Infinity into null). */
function nonFinite(o: unknown, path = ''): string[] {
  if (typeof o === 'number') return Number.isFinite(o) ? [] : [path]
  if (Array.isArray(o)) return o.flatMap((x, i) => nonFinite(x, `${path}[${i}]`))
  if (o && typeof o === 'object') return Object.entries(o).flatMap(([k, v]) => nonFinite(v, `${path}.${k}`))
  return []
}

describe('session export → import changes nothing', () => {
  it('round-trips every field exactly', () => {
    const s = fullSession()
    expect(nonFinite(s)).toEqual([])
    const back = parseSession(serializeSession(s))
    expect(back).toEqual(s)
    // And a second trip is byte-identical.
    expect(serializeSession(back)).toBe(serializeSession(s))
  })

  it('re-importing your own backup in this browser keeps its scans', async () => {
    const s = fullSession()
    const held = new Set(['blob-a1', 'blob-a2', 'blob-b1'])
    const back = await attachImported(parseSession(serializeSession(s)), async (id) => held.has(id))
    expect(back).toEqual(s)
  })

  it('in another browser, scans whose files are missing are cleared, not left dangling', async () => {
    const s = fullSession()
    const held = new Set(['blob-a1']) // the texture never made it
    const back = await attachImported(parseSession(serializeSession(s)), async (id) => held.has(id))
    expect(back.features.twin.properties.scans.map((m) => m.blobs.length)).toEqual([0, 0])
    // Everything else, keyed lines included, is intact.
    expect(back.features.layout).toEqual(s.features.layout)
    expect(back.features.twin.properties.scans[0].keyFit).toEqual(s.features.twin.properties.scans[0].keyFit)
  })

  it('refuses files that are not sessions, with a message', () => {
    expect(() => parseSession('not json')).toThrow(/not a retwin session/)
    expect(() => parseSession('{"definition":"something else"}')).toThrow(/not a retwin session/)
  })
})

describe('units are display only', () => {
  // Same conversions and field precision as app/ctx.ts toM/fromM and the NumberInput digits.
  const toM = (v: number, u: 'in' | 'mm') => (u === 'in' ? v * 0.0254 : v / 1000)
  const fromM = (m: number, u: 'in' | 'mm') => (u === 'in' ? m / 0.0254 : m * 1000)
  const shown = (m: number, u: 'in' | 'mm', digits: number) => Number(fromM(m, u).toFixed(digits))

  it('a length shown and re-entered in either unit moves by less than 0.05 mm', () => {
    const g = rng(3)
    let worst = 0
    for (let i = 0; i < 2000; i++) {
      const m = (g.next() - 0.3) * 4
      for (const [u, digits] of [['in', 3], ['mm', 1]] as const) {
        const back = toM(shown(m, u, digits), u)
        worst = Math.max(worst, Math.abs(back - m))
      }
    }
    expect(worst).toBeLessThan(0.00005)
  })
})
