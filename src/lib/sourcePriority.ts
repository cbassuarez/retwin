import type { ScanMeta } from './session'
import { scaleNotice } from './sourceScale'

// A routine reminder on one scan must never hide a missing floor on another.
const priority = [
  'Source floor missing. Preview only.',
  'Source measurements disagree. Preview only.',
  'The original floor or edges need a separate check. Preview only.',
  'Source measurements incomplete. Preview only.',
  scaleNotice,
  'Includes inferred floor contacts. Check these edges before taping.',
  'Check the source scale and floor independently before taping.',
]

/** Select once for web and native. Only built-in messages are translation keys. */
export function sourcePriority(scans: readonly Pick<ScanMeta, 'reviewNote'>[]) {
  const known = priority.find(note => scans.some(scan => scan.reviewNote === note))
  if (known) return { note: known, known: true }
  const custom = scans.find(scan => scan.reviewNote?.trim())?.reviewNote
  if (custom) return { note: custom, known: false }
}
