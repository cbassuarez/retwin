import { generateKeyPairSync, sign } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FieldAccess } from '../app/FieldAccess'
import { activateField, confirmFieldJob, fieldAccess, operatorPolicy, verifyFieldLicense } from './fieldAccess'
import { fieldCopy, newSession, parseSession, serializeSession, setFloor } from './session'
import { phonePlan } from './transfer'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const issuer = { environment: 'test' as const, publicKey: Buffer.from(publicKey.export({format:'jwk'}).x!, 'base64url') }
const claims = { scope: 'retwin.field.v1', environment: 'test', operatorId: 'person-1', licenseId: 'order-1' }
function signed(data: unknown = claims) {
  const bytes = Buffer.from(JSON.stringify(data))
  return bytes.toString('base64url') + '.' + sign(null, bytes, privateKey).toString('base64url')
}
function localStore() {
  const values = new Map<string,string>()
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value) }),
  }
}

describe('Field access', () => {
  it('labels the offer as proposed without a checkout or activation form', () => {
    const html = renderToStaticMarkup(createElement(FieldAccess))
    expect(html).toContain('All jobs are free right now')
    expect(html).toContain('<summary>Proposed Field terms</summary>')
    expect(html).toContain('US$99 once per named field operator')
    expect(html).toContain('30 days')
    expect(html).not.toMatch(/<(form|button|input|a)\b/)
  })

  it('leaves every preview job open without consuming a trial or consulting storage', () => {
    const local = localStore()
    for (let i = 0; i < 4; i++) {
      const job = newSession('wall')
      expect(fieldAccess(job)).toEqual({ allowed: true, reason: 'preview' })
      expect(confirmFieldJob(job, { mode: 'preview' }, local).allowed).toBe(true)
    }
    expect(local.getItem).not.toHaveBeenCalled()
    expect(local.setItem).not.toHaveBeenCalled()
  })

  it('claims only the confirmed plan and keeps revisions, copies, repeats and in-progress work open', async () => {
    const local = localStore()
    const first = newSession('wall'), second = newSession('rim')
    const policy = await operatorPolicy(issuer, local)
    expect(fieldAccess(first, policy).allowed).toBe(true)
    expect(confirmFieldJob(newSession('tutorial'), policy, local).allowed).toBe(true)
    expect(fieldAccess(first, policy, 'start').reason).toBe('confirm-first-job')
    expect(local.setItem).not.toHaveBeenCalled()
    const a = fieldCopy(first)
    expect(confirmFieldJob(a, policy, local).reason).toBe('first-job')
    expect(confirmFieldJob(second, policy, local).allowed).toBe(false)
    first.attributes.name = 'Measured on site'
    setFloor(first, first.features.site.properties.floorToCenter + .1)
    const b = parseSession(await phonePlan(first).text())
    expect(a.thingId).not.toBe(b.thingId)
    const again = await operatorPolicy(issuer, local)
    for (const job of [first, a, b, fieldCopy(b)]) expect(fieldAccess(job, again, 'start').reason).toBe('resume')
    expect(fieldAccess(second, again, 'start')).toEqual({ allowed: false, reason: 'license-required' })
    for (const use of ['align', 'practice', 'warning', 'recover', 'report', 'export'] as const)
      expect(fieldAccess(second, again, use).allowed).toBe(true)
    expect(fieldAccess(second, await operatorPolicy(issuer, local, second.thingId), 'start').reason).toBe('resume')
    expect(local.setItem).toHaveBeenCalledTimes(1)
  })

  it('verifies offline on reload and keeps credentials out of backups and phone files', async () => {
    const local = localStore(), job = newSession('rim'), code = signed()
    expect(await activateField(code, issuer, local)).toMatchObject({operatorId: claims.operatorId})
    expect(await activateField('invalid', issuer, local)).toBeNull()
    const policy = await operatorPolicy(issuer, local)
    expect(confirmFieldJob(job, policy, local).reason).toBe('licensed')
    expect(local.setItem).toHaveBeenCalledTimes(1)
    for (const text of [serializeSession(job), await phonePlan(job).text()]) {
      expect(text).not.toContain(code)
      expect(text).not.toContain(claims.operatorId)
    }
    local.setItem('retwin.field.v1.activation.test', 'corrupt')
    expect(fieldAccess(job, await operatorPolicy(issuer, local), 'start').reason).toBe('confirm-first-job')
  })

  it('rejects missing trust, wrong product, version, environment, malformed identity and modified payloads', async () => {
    const code = signed()
    expect(await verifyFieldLicense(code)).toBeNull()
    expect(await verifyFieldLicense(code, { ...issuer, environment: 'live' })).toBeNull()
    expect(await verifyFieldLicense(code, { ...issuer, publicKey: new Uint8Array(32) })).toBeNull()
    const altered = signed({ ...claims, operatorId: 'person-2' }).split('.')[0] + '.' + code.split('.')[1]
    for (const token of ['bad', 'a.b', 'x'.repeat(2050), code + '.x', altered, signed('buyer@example.test'),
      ...[{ scope: 'dmosh' }, { scope: 'retwin.field.v2' }, { operatorId: '' }, { licenseId: null }]
        .map(patch => signed({ ...claims, ...patch }))]) expect(await verifyFieldLicense(token, issuer)).toBeNull()
  })
})
