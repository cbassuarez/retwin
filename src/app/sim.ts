// The simulator's physical world. It is fixed once seen, so surveying a tag moves the *map*,
// never the world. Seed tags are placed a few cm off their profile position, like a real hand.
import type { Pose } from '../lib/camera'
import { m3, v3, type Vec3 } from '../lib/linalg'
import type { KeyScene, TagPlacement } from '../lib/scene'

export function lookAtPose(eye: Vec3, target: Vec3, upHint: Vec3 = [0, 1, 0]): Pose {
  const z = v3.normalize(v3.sub(target, eye))
  // Image x right, image y down: x = z × up, y = z × x.
  const x = v3.normalize(v3.cross(z, upHint))
  const y = v3.cross(z, x)
  const R = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]]
  return { R, t: v3.scale(m3.mulVec(R, eye), -1) }
}

/** The simulated phone's real field of view. Sessions assume 68°, so focal calibration has work to do. */
export const SIM_TRUE_HFOV = 66

const frozen = new Map<number, TagPlacement>()
const extra: TagPlacement[] = []
const taped: { pts: Vec3[]; width: number; plane: 'wall' | 'floor' }[] = []

export const simWorld = {
  reset() {
    frozen.clear()
    extra.length = 0
    taped.length = 0
  },
  /** Physical scene: current shapes, tags frozen at their real positions. */
  scene(session: KeyScene): KeyScene {
    const tags: TagPlacement[] = []
    for (const t of session.tags) {
      if (!frozen.has(t.id)) {
        const off: Vec3 = t.status === 'approx' ? [0.021 * Math.cos(t.id * 2.1 + 0.4), -0.016 * Math.sin(t.id * 1.3 + 1), 0] : [0, 0, 0]
        frozen.set(t.id, { ...t, center: v3.add(t.center, t.plane === 'wall' ? off : [off[0], 0, off[1]]), angle: t.angle + (t.status === 'approx' ? 0.03 : 0) })
      }
      tags.push(frozen.get(t.id)!)
    }
    for (const e of extra) if (!session.tags.some((t) => t.id === e.id)) tags.push(e)
    return { ...session, tags }
  },
  /** Put a printed tag on the simulated floor (it is unknown to the map until surveyed). */
  dropFloorTag(floorToCenter: number, size = 0.15) {
    const id = 10 + extra.length
    const k = extra.length
    const x = (k % 2 ? -1 : 1) * (0.35 + 0.3 * Math.floor(k / 2))
    const t: TagPlacement = { id, size, plane: 'floor', center: [x, -floorToCenter, 0.45 + 0.15 * (k % 3)], angle: 0.2 * (k + 1), status: 'surveyed', sigma: 0 }
    extra.push(t)
    frozen.set(id, t)
    return id
  },
  /** Tape the user has laid in the simulated room (drawn into frames, not known to the map). */
  groundTape() {
    return taped
  },
  extraIds() {
    return extra.map((e) => e.id)
  },
}
