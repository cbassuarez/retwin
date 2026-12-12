import { limit } from '../../lib/sourceReview'
import type { floorFromTriangles } from '../../lib/twinfit'

/** The wall seam is an operator selection. A level seam alone supplies
 * no evidence of a floor at that height. Rim heights come from the scan. */
export function alignmentFloorNote(floor: ReturnType<typeof floorFromTriangles>, previous?: string, seamY?: number) {
  if (!floor) return 'Source floor missing. Preview only.'
  if (previous === 'Source floor missing. Preview only.' || previous === 'Source measurements disagree. Preview only.')
    return previous
  // The estimator withholds spread when too little near-horizontal area
  // supports the measurement. An unknown spread cannot count as zero.
  if (floor.spread == null || floor.spread > limit || (seamY != null && Math.abs(floor.y - seamY) > limit))
    return 'The original floor or edges need a separate check. Preview only.'
  return previous
}
