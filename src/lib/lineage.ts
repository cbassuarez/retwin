import type { SessionThing } from './session'

/** A revision describes what to lay out. Each field job has its own camera and
 * observations. A report has its own storage ID and points back to that job. */
type Origin = { planId: string; revision: string }
export type Handoff = Origin & (
  | { kind: 'plan' | 'field' }
  | { kind: 'report'; jobId: string; reportedAt: string; reportRevision: string; checksum: string }
)

export function planId(s: SessionThing) {
  return s.attributes.handoff?.planId ?? s.thingId
}

export function fieldId(s: SessionThing) {
  const h = s.attributes.handoff
  return h?.kind === 'report' ? h.jobId : s.thingId
}

/** A synchronous change detector so sharing stays inside the user gesture.
 * These checksums identify revisions, never ownership or purchase rights. */
function checksum(value: unknown) {
  const text = JSON.stringify(value)
  let a = 0x811c9dc5, b = 0x9e3779b9
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b)
    b ^= b >>> 13
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('')
}

/** Exclude local blob IDs, display preferences and measurements acquired on site. */
export function planRevision(s: SessionThing) {
  const f = s.features
  const { scans, datumToKey } = f.twin.properties
  const { floorMap, nativePlacement, roomDrawing, ...site } = f.site.properties
  return checksum([s.attributes.profileId, f.key.properties, site, datumToKey,
    scans.map(({ blobs, visible, name, ...placement }) => placement),
    f.layout.properties.lines.map(({ label, ...line }) => line)])
}

export function reportChecksum(s: SessionThing) {
  const h = s.attributes.handoff
  if (h?.kind !== 'report') throw new Error('Choose a field report.')
  return checksum([h.planId, h.revision, h.jobId, h.reportedAt, h.reportRevision,
    s.attributes.name, s.attributes.notes, s.attributes.units, s.features])
}

export function validHandoff(s: SessionThing) {
  const h = s.attributes.handoff
  if (h === undefined) return true
  const validId = (id: string) => typeof id === 'string' && id.trim().length > 0 && id.length <= 256
  if (!h || !validId(h.planId) || typeof h.revision !== 'string' || !/^[a-f0-9]{16}$/.test(h.revision)) return false
  if (h.kind === 'field') return true // The operator can adjust the layout after import.
  if (s.features.twin.properties.scans.some(m => m.blobs.length)) return false
  if (h.kind === 'plan') return !s.features.site.properties.floorMap && !s.features.site.properties.nativePlacement &&
    !s.features.site.properties.roomDrawing &&
    h.revision === planRevision(s) && !s.features.checks.properties.entries.length
  return h.kind === 'report' && validId(h.jobId) && typeof h.reportedAt === 'string' &&
    Number.isFinite(Date.parse(h.reportedAt)) && h.reportRevision === planRevision(s) &&
    h.checksum === reportChecksum(s)
}
