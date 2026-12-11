import { describe, expect, it } from 'vitest'
import { deviceGravityToCamera } from './gravity'

// Physical cases, W3C sign convention: accelerationIncludingGravity is the reaction to gravity
// (it points up), in the device's natural-portrait frame (x right, y up, z out of the screen).
// Expected: "down" in back-camera coordinates (x right, y down in the image, z forward).
const g = 9.81
const unit = (v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n) }
const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6))

describe('deviceGravityToCamera, all four screen orientations', () => {
  it('portrait (0°), phone upright, camera level: down is image-down', () => {
    close(unit(deviceGravityToCamera(0, g, 0, 0)), [0, 1, 0])
  })
  it('landscape 90° (top of the phone to the left): device +x is up', () => {
    close(unit(deviceGravityToCamera(g, 0, 0, 90)), [0, 1, 0])
  })
  it('portrait upside down (180°): device -y is up', () => {
    close(unit(deviceGravityToCamera(0, -g, 0, 180)), [0, 1, 0])
  })
  it('landscape 270° (top of the phone to the right): device -x is up', () => {
    close(unit(deviceGravityToCamera(-g, 0, 0, 270)), [0, 1, 0])
  })
  it('portrait, pitched 30° down at the floor: down gains a forward component', () => {
    const a = (30 * Math.PI) / 180
    // Up in the device frame: mostly +y, partly +z (the screen tilts toward the sky).
    close(unit(deviceGravityToCamera(0, g * Math.cos(a), g * Math.sin(a), 0)), [0, Math.cos(a), Math.sin(a)])
  })
  it('landscape 90°, rolled 10°: the roll shows as image-x in the right direction', () => {
    const r = (10 * Math.PI) / 180
    // Landscape with the top to the left, then rolled clockwise (as seen by the user) by r:
    // up in the device frame is +x rotated toward -y.
    const down = unit(deviceGravityToCamera(g * Math.cos(r), -g * Math.sin(r), 0, 90))
    // Rolling the phone clockwise makes the world rotate counter-clockwise in the image, so
    // down tilts toward -x in the image.
    close(down, [-Math.sin(r), Math.cos(r), 0])
  })
  it('camera-frame down for the same physical pose is the same in every orientation', () => {
    // Phone pitched 20° down; one physical "up" seen in each orientation's device frame.
    const p = (20 * Math.PI) / 180
    const upScreen = [0, Math.cos(p), Math.sin(p)] // in the screen frame, any orientation
    const toDevice: Record<number, (v: number[]) => number[]> = {
      0: ([x, y, z]) => [x, y, z],
      90: ([x, y, z]) => [y, -x, z],
      180: ([x, y, z]) => [-x, -y, z],
      270: ([x, y, z]) => [-y, x, z],
    }
    for (const ang of [0, 90, 180, 270]) {
      const [ax, ay, az] = toDevice[ang](upScreen).map((v) => v * g)
      close(unit(deviceGravityToCamera(ax, ay, az, ang)), [0, Math.cos(p), Math.sin(p)])
    }
  })
})
