import { t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { sourcePriority } from '../lib/sourcePriority'

export function sourceNotice(session: SessionThing) {
  const selected = sourcePriority(session.features.twin.properties.scans)
  return selected?.known ? t(selected.note) : selected?.note
}
