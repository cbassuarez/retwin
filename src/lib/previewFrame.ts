import { Matrix4 } from 'three'
import type { ScanMeta } from './session'

// A floor comparison is a vertical projection, never a rescaling or a second
// fit. The measured source elevation affects only the scan in this drawing.
export function previewFrame(meta: Pick<ScanMeta, 'toKey' | 'section' | 'keyFit'>, shopFloor: number) {
  const { toKey, section, keyFit } = meta
  if (toKey?.length !== 16 || !toKey.every(Number.isFinite)) throw Error('Unplaced scan')
  const height = section?.sourceHeight
  const sourceFloor = height == null ? keyFit?.floorY ?? shopFloor : -height
  if (![sourceFloor, shopFloor].every(Number.isFinite)) throw Error('Missing floor height')
  const placement = new Matrix4().fromArray(toKey).transpose()
  placement.elements[13] -= sourceFloor
  return { placement, sourceFloor }
}
