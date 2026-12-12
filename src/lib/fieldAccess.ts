import type { SessionThing } from './session'
import { planId } from './lineage'

// Only a configured build supplies the trusted key, never a plan, link or submitted code.
export type FieldIssuer = { environment: 'test' | 'live'; publicKey: Uint8Array }
const verified = Symbol('verified Retwin Field v1')
type License = { [verified]: true; operatorId: string; licenseId: string }

function decodeUrl(text: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid encoding')
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  if (btoa(raw).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') !== text) throw new Error('Invalid encoding')
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

export function fieldPublicKey(text: string) {
  if (text.length !== 43) return null
  try {
    const key = decodeUrl(text)
    // Reject placeholders and the identity before asking Web Crypto to import the key.
    if (key.length !== 32 || key.every(x => x === key[0]) || key.slice(1).every(x => !x)) return null
    return key
  } catch { return null }
}

export function importFieldKey(issuer: FieldIssuer) {
  return crypto.subtle.importKey('raw', new Uint8Array(issuer.publicKey), 'Ed25519', false, ['verify'])
}

/** Verify the original UTF-8 bytes before interpreting any claims. */
export async function verifyFieldLicense(code: string, issuer?: FieldIssuer): Promise<License | null> {
  if (!issuer || issuer.publicKey.length !== 32 || code.length > 2048) return null
  try {
    const parts = code.trim().split('.')
    if (parts.length !== 2) return null
    const [message, signature] = parts.map(decodeUrl)
    if (signature.length !== 64) return null
    const key = await importFieldKey(issuer)
    if (!await crypto.subtle.verify('Ed25519', key, signature, message)) return null
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(message))
    const valid = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(id)
    if (data.scope !== 'retwin.field.v1' || data.environment !== issuer.environment ||
        !valid(data.operatorId) || !valid(data.licenseId)) return null
    return { [verified]: true, operatorId: data.operatorId, licenseId: data.licenseId }
  } catch {
    // Invalid code or unavailable Web Crypto. Never substitute an unsigned flag.
    return null
  }
}

type Use = 'align' | 'practice' | 'report' | 'export' | 'recover' | 'warning' | 'start'
export type OperatorPolicy = {
  mode: 'operator'
  environment: FieldIssuer['environment']
  firstJobId?: string
  activeJobId?: string
  license?: License | null
  refunded?: boolean
}
type Policy = { mode: 'preview' } | OperatorPolicy
const preview: Policy = { mode: 'preview' }
type Decision =
  | { allowed: true; reason: 'preview' | 'free' | 'resume' | 'licensed' | 'first-job' }
  | { allowed: false; reason: 'confirm-first-job' | 'license-required' }

/** The default is the public preview. Only an explicit new live job can be gated. */
export function fieldAccess(session: SessionThing | null, policy: Policy = preview, use: Use = 'align'): Decision {
  if (policy.mode === 'preview') return { allowed: true, reason: 'preview' }
  if (!session || use !== 'start' || session.attributes.profileId === 'tutorial') return { allowed: true, reason: 'free' }
  const id = planId(session)
  if (id === policy.activeJobId || id === policy.firstJobId) return { allowed: true, reason: 'resume' }
  if (policy.refunded) return { allowed: false, reason: 'license-required' }
  if (policy.license?.[verified]) return { allowed: true, reason: 'licensed' }
  return { allowed: false, reason: policy.firstJobId ? 'license-required' : 'confirm-first-job' }
}

// Local-only. Never put either record in a SessionThing or a handoff file.
export type FieldStorage = Pick<Storage, 'getItem' | 'setItem'>
const first = 'retwin.field.v1.firstJob.'
const activation = 'retwin.field.v1.activation'

export function refundKey(issuer: FieldIssuer, licenseId: string) {
  return 'retwin.field.v1.refund.' + issuer.environment + '.' + licenseId
}

export function activePlanKey(issuer: FieldIssuer, licenseId: string) {
  return 'retwin.field.v1.active.' + issuer.environment + '.' + licenseId
}

export async function activateField(code: string, issuer: FieldIssuer, local: FieldStorage) {
  const license = await verifyFieldLicense(code, issuer)
  if (license && local.getItem(refundKey(issuer, license.licenseId))) return null
  if (license) local.setItem(activation + '.' + issuer.environment, code.trim())
  return license
}

export async function operatorPolicy(issuer: FieldIssuer, local: FieldStorage, activeJobId?: string): Promise<OperatorPolicy> {
  const code = local.getItem(activation + '.' + issuer.environment)
  const license = code ? await verifyFieldLicense(code, issuer) : null
  const refunded = !!license && !!local.getItem(refundKey(issuer, license.licenseId))
  if (license) activeJobId ??= local.getItem(activePlanKey(issuer, license.licenseId)) ?? undefined
  const environment = issuer.environment
  return { mode: 'operator', environment, firstJobId: local.getItem(first + environment) ?? undefined, activeJobId, license, refunded }
}

/** Called only on an explicit first-job confirmation, after successful alignment.
 * Re-read the local claim here so stale confirmation screens cannot replace it.
 * Do not call from camera entry, an effect, or a check/report action. */
export function confirmFieldJob(session: SessionThing, policy: Policy, local: FieldStorage): Decision {
  const decision = fieldAccess(session, policy, 'start')
  if (decision.reason !== 'confirm-first-job' || policy.mode !== 'operator') return decision
  const key = first + policy.environment
  const existing = local.getItem(key)
  if (existing) return fieldAccess(session, { ...policy, firstJobId: existing }, 'start')
  local.setItem(key, planId(session))
  return { allowed: true, reason: 'first-job' }
}
