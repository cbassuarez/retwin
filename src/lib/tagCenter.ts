// A measured centre replaces only the survey's in-plane translation.
// All distances are metres. Keep identity, printed size and measured rotation.
import type { TagPlacement } from './scene'

export const MIN_CENTER_SIGMA = .0015
export const MAX_CENTER_SHIFT = .05

export interface CenterReading {
  horizontal: number
  left: boolean
  verticalOrDepth: number
  below: boolean
  sigma: number
}

export type CenterResult =
  | { ok: true; tag: TagPlacement; shift: number }
  | { ok: false; issue: 'survey' | 'value' | 'sigma' | 'surface' | 'shift' }

/** Mobile input uses separate direction switches. Do not coerce blanks to zero,
 * accept signed numbers or silently ignore a suffix such as a unit or fraction. */
export function unsignedDistance(text: string) {
  const value = text.trim()
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return NaN
  return Number(value)
}

export function measuredCenter(tag: TagPlacement, height: number, reading: CenterReading): CenterResult {
  if (tag.status !== 'surveyed' || !tag.center.every(Number.isFinite) ||
      !(Number.isFinite(height) && height > 0)) return { ok: false, issue: 'survey' }
  const { horizontal, verticalOrDepth, left, below, sigma } = reading
  if (![horizontal, verticalOrDepth].every(v => Number.isFinite(v) && v >= 0)) {
    return { ok: false, issue: 'value' }
  }
  if (!Number.isFinite(sigma) || sigma < MIN_CENTER_SIGMA || sigma > MAX_CENTER_SHIFT) {
    return { ok: false, issue: 'sigma' }
  }
  const wall = tag.plane === 'wall'
  const x = left ? -horizontal : horizontal
  const second = wall && below ? -verticalOrDepth : verticalOrDepth
  // Check that the whole black square fits its surface even after rotation.
  const half = tag.size * (Math.abs(Math.cos(tag.angle)) + Math.abs(Math.sin(tag.angle))) / 2
  if ((wall ? height + second : second) < half) return { ok: false, issue: 'surface' }
  const shift = Math.hypot(x - tag.center[0], second - tag.center[wall ? 1 : 2])
  // A large correction usually means a different tag, units or a moved print.
  if (shift > MAX_CENTER_SHIFT + 1e-9) return { ok: false, issue: 'shift' }
  return {
    ok: true,
    shift,
    tag: { ...tag, center: wall ? [x, second, 0] : [x, -height, second], centerSource: 'manual', sigma },
  }
}
