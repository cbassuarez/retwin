import { describe, expect, it } from 'vitest'
import { Vector4 } from 'three'
import { lookAt } from '../test/lookAt'
import { pixelToPlane, project } from './camera'
import { centeredOffset, fieldIntrinsics, fieldViewport } from './fieldDisplay'
import { glProjection, glView } from './glcam'
import { v3, type Vec3 } from './linalg'
import { newSession, parseSession, serializeSession } from './session'

describe('field image registration', () => {
  it('places the optical axis at the true image centre for odd and even dimensions', () => {
    for (const [width, height] of [[960, 540], [540, 960], [1599, 1153]]) {
      const K = fieldIntrinsics(width, height, 68)
      const view = fieldViewport(K, { width: 391.25, height: 720.5 })
      const [x, y] = view.screen([K.cx, K.cy])
      expect(x).toBeCloseTo(391.25 / 2, 10)
      expect(y).toBeCloseTo(720.5 / 2, 10)
      expect(view.screen([-0.5, -0.5])[0]).toBeCloseTo(view.left, 10)
      expect(view.screen([width - 0.5, height - 0.5])[1]).toBeCloseTo(view.top + view.height, 10)
    }
  })

  it('preserves an existing calibrated axis and applies a new calibration step once', () => {
    const session = newSession('rim')
    const camera = session.features.camera.properties
    const saved = { dx: 0.0013, dy: -0.0021, calibrated: true, sigma: 0.001, angle: 90 }
    camera.principal = saved
    const legacy = parseSession(serializeSession(session)).features.camera.properties.principal!
    const before = fieldIntrinsics(540, 960, 68, legacy)
    expect(before.cx).toBeCloseTo(270 + 960 * saved.dx, 10)
    expect(before.cy).toBeCloseTo(480 + 960 * saved.dy, 10)
    const offset = centeredOffset(legacy, 960)
    camera.principal = { ...saved, origin: 'image-center', dx: offset.dx + 0.2 / 960, dy: offset.dy - 0.3 / 960 }
    const current = parseSession(serializeSession(session)).features.camera.properties.principal!
    const after = fieldIntrinsics(540, 960, 68, current)
    expect(after.cx).toBeCloseTo(before.cx + 0.2, 10)
    expect(after.cy).toBeCloseTo(before.cy - 0.3, 10)
  })

  it('matches GL viewport coordinates to the tape and its hit point on a letterboxed video', () => {
    const K = fieldIntrinsics(960, 541, 68, { origin: 'image-center', dx: 0.002, dy: -0.001 })
    const viewport = fieldViewport(K, { width: 390.25, height: 720 }, 1919 / 1081)
    const pose = lookAt([0.1, 1.5, 4.6], [0, 0, 0])
    const X: Vec3 = [1.2, 0, 0.5]
    const uv = project(K, pose, X)!
    const [x, y] = viewport.screen(uv)
    // Independent video mapping uses the source aspect before resizing to 960 x 541.
    const h = 390.25 * 1081 / 1919
    expect(x).toBeCloseTo((uv[0] + 0.5) * 390.25 / K.width, 10)
    expect(y).toBeCloseTo((720 - h) / 2 + (uv[1] + 0.5) * h / K.height, 10)
    const clip = new Vector4(...X, 1).applyMatrix4(glView(pose)).applyMatrix4(glProjection(K))
    expect(viewport.left + (1 + clip.x / clip.w) * viewport.width / 2).toBeCloseTo(x, 10)
    expect(viewport.top + (1 - clip.y / clip.w) * viewport.height / 2).toBeCloseTo(y, 10)
  })

  it('round-trips the displayed ray to the floor at a shallow angle', () => {
    const K = fieldIntrinsics(960, 540, 68)
    const pose = lookAt([0, 1.5, 4.6], [0, 0, 0])
    const uv = project(K, pose, [0, 0, 0])!
    const screen = fieldViewport(K, K).screen(uv)
    const miss = ([x, y]: number[]) => v3.norm(pixelToPlane(K, pose, [x - 0.5, y - 0.5], [0, 1, 0], 0)!)
    expect(miss(uv)).toBeGreaterThan(0.01)
    expect(miss(screen)).toBeLessThan(1e-10)
  })
})
