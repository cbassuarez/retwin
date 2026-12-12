import {
  activateField, activePlanKey, confirmFieldJob, fieldAccess, fieldPublicKey, operatorPolicy, refundKey, verifyFieldLicense,
  type FieldIssuer, type FieldStorage,
} from '../lib/fieldAccess'
import { planId } from '../lib/lineage'
import type { SessionThing } from '../lib/session'

export type FieldConfig = FieldIssuer & { api: string; checkout: string }

/** These four public settings come from the build. Ignore partial or mixed configurations. */
export function fieldConfiguration(environment?: string, key?: string, checkout?: string, api?: string): FieldConfig | null {
  if ((environment !== 'test' && environment !== 'live') || !checkout || !api || !key) return null
  const publicKey = fieldPublicKey(key)
  const link = /^https:\/\/buy\.stripe\.com\/(test_)?[a-zA-Z0-9]+$/.exec(checkout)
  if (!publicKey || !link || !!link[1] !== (environment === 'test')) return null
  const origin = api.replace(/\/$/, '')
  if (environment === 'test'
    ? !/^https:\/\/retwin-licenses-sandbox\.[a-z0-9-]+\.workers\.dev$/.test(origin)
    : origin !== 'https://licenses.retwin.app') return null
  return { environment, publicKey, checkout, api: origin }
}

export const fieldConfig = import.meta.env.VITE_FIELD_ENV
  ? fieldConfiguration(import.meta.env.VITE_FIELD_ENV, import.meta.env.VITE_FIELD_PUBLIC_KEY,
    import.meta.env.VITE_FIELD_CHECKOUT, import.meta.env.VITE_FIELD_API)
  : null

function post(config: FieldConfig, path: '/recover' | '/status', body: { email: string } | { licenseId: string }) {
  return fetch(config.api + path, {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(path === '/status' ? 2500 : 12000),
  })
}

export async function requestFieldRecovery(config: FieldConfig, email: string) {
  const response = await post(config, '/recover', { email: email.trim() })
  if (!response.ok) throw Error('Recovery unavailable')
}

/** Never send the code, operator or plan. A network failure cannot revoke signed offline work. */
async function refunded(config: FieldConfig, local: FieldStorage, licenseId: string) {
  const key = refundKey(config, licenseId)
  if (local.getItem(key)) return true
  try {
    const response = await post(config, '/status', { licenseId })
    if (!response.ok || (await response.json())?.status !== 'refunded') return false
  } catch { return false }
  local.setItem(key, '1')
  return true
}

export async function installFieldCode(config: FieldConfig, local: FieldStorage, code: string) {
  const license = await verifyFieldLicense(code, config)
  if (!license) return 'invalid'
  if (await refunded(config, local, license.licenseId)) return 'refunded'
  return await activateField(code, config, local) ? 'active' : 'invalid'
}

type StartOptions = {
  config: FieldConfig
  session: SessionThing
  local: FieldStorage
  locks?: Pick<LockManager, 'request'>
  aligned: () => boolean
  confirmFirst: boolean
}

/** Only called on a deliberate tap. Recheck the live frame after every wait. */
export async function startFieldJob({ config, session, local, locks, aligned, confirmFirst }: StartOptions) {
  if (!aligned()) return 'align'
  const policy = await operatorPolicy(config, local)
  const decision = fieldAccess(session, policy, 'start')
  if (decision.reason === 'confirm-first-job') {
    if (!confirmFirst) return 'changed'
    if (!locks) return 'unsupported'
    return locks.request('retwin.field.first.' + config.environment, async () => {
      const current = await operatorPolicy(config, local)
      if (!aligned()) return 'align'
      // A code may have been activated in another tab while waiting for the lock.
      if (fieldAccess(session, current, 'start').reason === 'licensed') return 'changed'
      return confirmFieldJob(session, current, local).reason
    })
  }
  if (decision.reason === 'licensed' && policy.license) {
    const id = policy.license.licenseId
    if (await refunded(config, local, id)) return 'license-required'
    const current = await operatorPolicy(config, local)
    if (current.license?.licenseId !== id || current.refunded) return 'changed'
    if (!aligned()) return 'align'
    // Remember only the current paid plan on this device. A reload is a resume,
    // including after a refund, and must not depend on a second server check.
    local.setItem(activePlanKey(config, id), planId(session))
    return 'licensed'
  }
  return aligned() ? decision.reason : 'align'
}
