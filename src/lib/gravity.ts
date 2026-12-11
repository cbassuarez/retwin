// Phone IMU: gravity in camera coordinates (OpenCV: x right, y down, z forward through the back
// camera) and a "moving" flag from the gyro. iOS needs a user gesture to grant motion access.
import type { Vec3 } from './linalg'

/**
 * Fastest turn (deg/s) at which lines are still graded. A rolling shutter skews the frame by
 * rate × readout, which the pose model does not include. keying.mismatch.mc.test.ts (22 ms
 * readout): covered at 2.4°/s, borderline at 2.9°/s (89–93%), overconfident at 5.6°/s.
 * Above this rate lines are drawn ungraded.
 */
export const GRADE_MAX_RATE = 2.5

export interface MotionState {
  down: Vec3 | null
  moving: boolean
  rate: number
  available: boolean
}

type PermissionCapable = { requestPermission?: () => Promise<'granted' | 'denied'> }

export async function requestMotion(): Promise<boolean> {
  const DME = (globalThis as unknown as { DeviceMotionEvent?: PermissionCapable }).DeviceMotionEvent
  if (!DME) return false
  if (typeof DME.requestPermission === 'function') {
    try {
      return (await DME.requestPermission()) === 'granted'
    } catch {
      return false
    }
  }
  return true
}

/**
 * Gravity ("down") in back-camera coordinates from accelerationIncludingGravity (the W3C sign:
 * the reaction to gravity, pointing up) and the screen rotation angle. Unnormalized.
 */
export function deviceGravityToCamera(ax: number, ay: number, az: number, angle: number): Vec3 {
  // Device frame (natural portrait): x right, y up, z out of the screen. Down is minus the reaction.
  let dx = -ax, dy = -ay
  const dz = -az
  // Into the current screen orientation (the camera image follows the screen).
  if (angle === 90) [dx, dy] = [-dy, dx]
  else if (angle === 180) [dx, dy] = [-dx, -dy]
  else if (angle === 270) [dx, dy] = [dy, -dx]
  // Screen (x right, y up, z toward the user) -> back camera (x right, y down, z forward).
  return [dx, -dy, -dz]
}

/** A device-frame vector (x right, y up, z out of the screen) in back-camera coordinates. */
export function deviceVectorToCamera(x: number, y: number, z: number, angle: number): Vec3 {
  return deviceGravityToCamera(-x, -y, -z, angle)
}

// Gyro turn since the last frame (camera axes, radians), for the free camera's rotation prior.
let turnAcc: Vec3 = [0, 0, 0]
let turnEvents = 0
let turnAt = -1

/**
 * The turn summed since the last call: rotationRate (deg/s about device x, y, z = beta, gamma,
 * alpha) times the event interval. Axis signs differ between platforms; the free camera learns
 * the map to the camera from its own solves. Undefined when no motion events came.
 */
export function takeTurn(): Vec3 | undefined {
  if (!turnEvents) return undefined
  const t = turnAcc
  turnAcc = [0, 0, 0]
  turnEvents = 0
  return t
}

export function startMotion(onUpdate: (s: MotionState) => void): () => void {
  let g: Vec3 | null = null
  let rate = 0
  const alpha = 0.12
  const handler = (e: DeviceMotionEvent) => {
    const rr = e.rotationRate
    if (rr && turnAt >= 0) {
      const dt = Math.min(0.1, Math.max(0, (e.timeStamp - turnAt) / 1000))
      const v = deviceVectorToCamera(rr.beta ?? 0, rr.gamma ?? 0, rr.alpha ?? 0, screenAngle())
      const k = (dt * Math.PI) / 180
      turnAcc = [turnAcc[0] + v[0] * k, turnAcc[1] + v[1] * k, turnAcc[2] + v[2] * k]
      turnEvents++
    }
    turnAt = e.timeStamp
    const a = e.accelerationIncludingGravity
    if (!a || a.x == null || a.y == null || a.z == null) return
    // Platforms disagree on the sign; the stage checks it against the camera before trusting it.
    const cam = deviceGravityToCamera(a.x, a.y, a.z, screenAngle())
    const n = Math.hypot(...cam) || 1
    const u: Vec3 = [cam[0] / n, cam[1] / n, cam[2] / n]
    g = g ? (g.map((v, i) => v + alpha * (u[i] - v)) as Vec3) : u
    const gn = Math.hypot(...g) || 1
    const r = e.rotationRate
    const deg = r ? Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0) : 0
    rate = rate + 0.3 * (deg - rate)
    onUpdate({ down: [g[0] / gn, g[1] / gn, g[2] / gn], moving: rate > 6, rate, available: true })
  }
  window.addEventListener('devicemotion', handler)
  return () => window.removeEventListener('devicemotion', handler)
}

/** The screen's rotation from the device's natural orientation, degrees (0, 90, 180, 270). */
export function screenAngle(): number {
  if (typeof window === 'undefined') return 0
  const a = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number
  return ((Math.round(a / 90) * 90) % 360 + 360) % 360
}
