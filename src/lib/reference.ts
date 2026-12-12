import type { Placement } from './preparation'
import { INCH } from './profiles'

/** Independent drawing dimensions for public/reference-room.glb.
 * Never used by the detector. Distances in metres. A turn or mirror must fail
 * even if the total guide length and bounding box are perfect. */
export function referenceAudit(placement: Placement, cut: number) {
  const { keyFit: fit, contours } = placement
  if (fit?.floorY == null || contours.length !== 2 || !(cut > 0 && cut < 8 * INCH)) return
  const [shell, block] = contours
  const half = 10 - cut / INCH
  const panels = [[-54, 96], [-54, 0], [66, 0], [66, 64], [48, 64], [48, 96]]
  const corners = [[-1, 1], [-1, -1], [1, -1], [1, 1]].map(([x,z]) => [-29 + half*x, 54 + half*z])
  if (shell.length !== 6 || block.length !== 5) return
  function error(points: number[][], drawing: number[][], loop: boolean) {
    const rotations = loop ? drawing.length : 1
    let best = Infinity
    for (const dir of [drawing, [...drawing].reverse()]) {
      for (let j = 0; j < rotations; j++) {
        best = Math.min(best, Math.max(...points.map(([x,,z], i) => {
          const [u,v] = dir[(i+j) % dir.length]
          return Math.hypot(x-u*INCH, z-v*INCH)
        })))
      }
    }
    return best
  }
  const height = -fit.floorY
  const span = (axis: number) => Math.max(...shell.map(p => p[axis])) - Math.min(...shell.map(p => p[axis]))
  const worst = Math.max(error(shell, panels, false), error(block, corners, true), Math.abs(height - 60*INCH))
  return { width: span(0), depth: span(2), height, worst }
}
