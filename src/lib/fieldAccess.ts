import type { SessionThing } from './session'
import { planId } from './lineage'

// There is no production verification key or purchase path in this build.
// A future release supplies the trusted key, never a plan, link or submitted code.
export type FieldIssuer = { environment: 'test' | 'live'; publicKey: Uint8Array }
const verified = Symbol('verified Retwin Field v1')
type License = { [verified]: true; operatorId: string; licenseId: string }

function decodeUrl(text: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid encoding')
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  if (btoa(raw).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') !== text) throw new Error('Invalid encoding')
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

/** Verify the original UTF-8 bytes before interpreting any claims. */
export async function verifyFieldLicense(code: string, issuer?: FieldIssuer): Promise<License | null> {
  if (!issuer || issuer.publicKey.length !== 32 || code.length > 2048) return null
  try {
    const parts = code.trim().split('.')
    if (parts.length !== 2) return null
    const [message, signature] = parts.map(decodeUrl)
    if (signature.length !== 64) return null
    const key = await crypto.subtle.importKey('raw', new Uint8Array(issuer.publicKey), 'Ed25519', false, ['verify'])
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
type Policy = { mode: 'preview' } | {
  mode: 'operator'
  firstJobId?: string
  activeJobId?: string
  license?: License | null
}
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
  if (policy.license?.[verified]) return { allowed: true, reason: 'licensed' }
  return { allowed: false, reason: policy.firstJobId ? 'license-required' : 'confirm-first-job' }
}

// Local-only. Never put either record in a SessionThing or a handoff file.
type Local = Pick<Storage, 'getItem' | 'setItem'>
const first = 'retwin.field.v1.firstJob'
const activation = 'retwin.field.v1.activation'

export async function activateField(code: string, issuer: FieldIssuer, local: Local) {
  const license = await verifyFieldLicense(code, issuer)
  if (license) local.setItem(activation + '.' + issuer.environment, code.trim())
  return license
}

export async function operatorPolicy(issuer: FieldIssuer, local: Local, activeJobId?: string): Promise<Policy> {
  const code = local.getItem(activation + '.' + issuer.environment)
  const license = code ? await verifyFieldLicense(code, issuer) : null
  return { mode: 'operator', firstJobId: local.getItem(first) ?? undefined, activeJobId, license }
}

/** Called only on an explicit first-job confirmation, after successful alignment.
 * Re-read the local claim here so stale confirmation screens cannot replace it.
 * Do not call from camera entry, an effect, or a check/report action. */
export function confirmFieldJob(session: SessionThing, policy: Policy, local: Local): Decision {
  const decision = fieldAccess(session, policy, 'start')
  if (decision.reason !== 'confirm-first-job' || policy.mode !== 'operator') return decision
  const existing = local.getItem(first)
  if (existing) return fieldAccess(session, { ...policy, firstJobId: existing }, 'start')
  local.setItem(first, planId(session))
  return { allowed: true, reason: 'first-job' }
}
