import { checkResult } from './checks'
import { attachImported, fieldCopy, newSession, parseSession, type SessionThing } from './session'
import { planId, planRevision, reportChecksum, validHandoff } from './lineage'
export { planId, planRevision } from './lineage'

const type = 'application/json'

export function sessionFileName(name: string, forPhone: boolean | 'report' = false) {
  const stem = name.trim().replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '_').replace(/^[._-]+|[._-]+$/g, '')
  // Leave room for the extension on filesystems with a byte limit.
  const safe = Array.from(stem).slice(0, 56).join('') || 'retwin'
  return safe + (forPhone === 'report' ? '.report.retwin.json' : forPhone ? '.plan.retwin.json' : '.retwin.json')
}

/** Create a separate job on each press. Only offer a file the recipient can import. */
export function phonePlan(session: SessionThing) {
  const result = checkResult(session)
  if (result.issue) throw Error(result.issue)
  if (result.fail || session.attributes.handoff?.kind === 'report')
    throw Error('Resolve the setup or failed checks before sending a fresh plan. You can return the field report.')
  // No indentation for phone files. Keep every coordinate at full JSON precision.
  const copy = fieldCopy(session)
  copy.attributes.handoff!.kind = 'plan'
  const text = JSON.stringify(copy)
  const plan = parseSession(text)
  if (plan.features.layout.properties.lines.length !== session.features.layout.properties.lines.length)
    throw new Error('The tape line count changed.')
  return new File([text], sessionFileName(plan.attributes.name, true), { type })
}

/** A report retains the measured room and the actual camera, including failures.
 * Only the read-only review can open it. A second export preserves its identity. */
export function fieldReport(session: SessionThing) {
  const copy = structuredClone(session)
  const h = copy.attributes.handoff
  if (h?.kind !== 'report') {
    const id = newSession(session.attributes.profileId).thingId
    copy.thingId = copy.policyId = id
    for (const scan of copy.features.twin.properties.scans) scan.blobs = []
    const revision = planRevision(session)
    copy.attributes.handoff = {
      kind: 'report', planId: planId(session), revision: h?.revision ?? revision,
      jobId: session.thingId, reportedAt: new Date().toISOString(), reportRevision: revision, checksum: '',
    }
    copy.attributes.handoff.checksum = reportChecksum(copy)
  }
  const text = JSON.stringify(copy)
  parseSession(text)
  return new File([text], sessionFileName(copy.attributes.name, 'report'), { type })
}

/** Never replace field work with a duplicate plan, or let a stale return change
 * the office layout. Imported plans start on this camera, even on a second import. */
export async function importTransfer(t: SessionThing, local: SessionThing[], hasBlob: (id: string) => Promise<boolean>) {
  if (!validHandoff(t)) throw new Error('Export a new copy from the original device.')
  const h = t.attributes.handoff
  if (h?.kind === 'plan') return fieldCopy(t)
  const copy = await attachImported(t, hasBlob)
  const existing = local.find(s => s.thingId === copy.thingId)
  if (existing && (h?.kind === 'report' || existing.attributes.handoff?.kind === 'report')) {
    copy.thingId = copy.policyId = newSession(copy.attributes.profileId).thingId
  }
  return copy
}

export function reportSource(report: SessionThing, local: SessionThing[]) {
  const h = report.attributes.handoff
  if (h?.kind !== 'report') throw new Error('Choose a field report.')
  const plan = local.find(s => s.thingId === h.planId && s.attributes.handoff?.kind !== 'report')
  return {
    plan,
    localChanged: !!plan && planRevision(plan) !== h.revision,
    fieldChanged: h.reportRevision !== h.revision,
  }
}

// A browser can share links but refuse JSON. Probe the file type without any project data.
// Check the actual file again at the point of sharing, before user activation expires.
export function supportsPlanShare(device: Navigator, file?: File) {
  try {
    return typeof device.share === 'function' &&
      device.canShare?.({ files: [file ?? new File(['{}'], 'retwin.plan.retwin.json', { type })] }) === true
  } catch {
    return false
  }
}

export async function sharePlan(device: Navigator, file: File) {
  if (!supportsPlanShare(device, file)) return 'unavailable'
  try {
    await device.share({ files: [file] })
    return 'shared'
  } catch (e) {
    return e instanceof Error && e.name === 'AbortError' ? 'cancelled' : 'unavailable'
  }
}

export function downloadFile(file: File) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  a.hidden = true
  document.body.append(a)
  try { a.click() }
  finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
  }
}
