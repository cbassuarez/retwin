// A depth image as the free camera's DepthSampler: depth at a pixel of the processed camera frame.
// The depth image must be registered to that camera (same view, any size): for example RealSense
// aligned_depth_to_color, or Orbbec depth registered to colour. A LiDAR with its own frame needs the
// camera-to-LiDAR extrinsics first; that is not here.
import type { DepthSampler } from '../freecam'
import type { DepthImage } from './cdr'

/** Depth error, 1 sigma: a + b · z (metres). */
export interface DepthNoise { a: number; b: number }

/** Typical 1 sigma figures. Stereo and structured light grow with range; time of flight much less. */
export const DEPTH_NOISE = {
  /** Active stereo / structured light (RealSense D4xx, Orbbec, Kinect v1 class). */
  stereo: { a: 0.005, b: 0.01 },
  /** Time of flight and LiDAR (Azure Kinect, iPhone LiDAR, Livox, Ouster class). */
  tof: { a: 0.012, b: 0.002 },
} satisfies Record<string, DepthNoise>

/**
 * frameW, frameH: the processed camera frame. Each sample is the median of the valid depths in a
 * 3x3 window (no sample where fewer than 5 are valid: edges between near and far mix there).
 */
export function depthSampler(img: DepthImage, frameW: number, frameH: number, noise: DepthNoise, range: [number, number] = [0.15, 8]): DepthSampler {
  const sx = img.width / frameW, sy = img.height / frameH
  const vals: number[] = []
  return (u) => {
    const x = Math.round((u[0] + 0.5) * sx - 0.5), y = Math.round((u[1] + 0.5) * sy - 0.5)
    if (x < 1 || y < 1 || x >= img.width - 1 || y >= img.height - 1) return null
    vals.length = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const z = img.z[(y + dy) * img.width + x + dx]
      if (z >= range[0] && z <= range[1]) vals.push(z)
    }
    if (vals.length < 5) return null
    vals.sort((p, q) => p - q)
    const z = vals[vals.length >> 1]
    // Disagreement in the window (an edge, a grazing surface) adds to the sensor's own noise.
    const spread = vals[vals.length - 1] - vals[0]
    if (spread > 0.05 + 0.05 * z) return null
    return { z, sigma: Math.hypot(noise.a + noise.b * z, spread / 4) }
  }
}
