import { t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { scaleNotice } from '../lib/sourceScale'

// Keep the most specific source problem visible even when the camera is
// locked or a different scan in the same job only needs a routine check.
const priority = [
  'Source floor missing. Preview only.',
  'Source measurements disagree. Preview only.',
  'The original floor or edges need a separate check. Preview only.',
  'Source measurements incomplete. Preview only.',
  scaleNotice,
  'Includes inferred floor contacts. Check these edges before taping.',
  'Check the source scale and floor independently before taping.',
]

export function sourceNotice(session: SessionThing) {
  const scans = session.features.twin.properties.scans
  const first = scans.find(scan => scan.reviewNote)?.reviewNote
  if (!first) return
  const note = priority.find(message => scans.some(scan => scan.reviewNote === message))
  return note ? t(note) : first
}
