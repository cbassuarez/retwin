import { generateKeyPairSync, sign } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fieldAccess, operatorPolicy } from '../lib/fieldAccess'
import { intrinsicsFromHfov } from '../lib/camera'
import { m3 } from '../lib/linalg'
import type { Solution } from '../lib/pose'
import { fieldCopy, newSession, type LayoutLine } from '../lib/session'
import { stockById } from '../lib/tape'
import { webSales } from '../lib/appClip'
import { FieldAccess } from './FieldAccess'
import { FieldLicense } from './FieldLicense'
import { fieldConfiguration, installFieldCode, requestFieldRecovery, startFieldJob } from './FieldLicenseClient'
import { drawTapeLane } from './lanes'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const key = publicKey.export({ format: 'jwk' }).x!
const api = 'https://retwin-licenses-sandbox.example.workers.dev'
const checkout = 'https://buy.stripe.com/test_example'
const config = fieldConfiguration('test', key, checkout, api)!
const live = fieldConfiguration('live', key, 'https://buy.stripe.com/example', 'https://licenses.retwin.app')!

it('shows the one-time license, merchant, refund window and both policies before checkout', () => {
  const markup = renderToStaticMarkup(createElement(FieldLicense, { config: live }))
  for (const phrase of ['US$99 once', 'No subscription', 'permanently', '30 days', 'Sebastian Suarez-Solis',
    'sold through Link', './terms.html', './privacy.html', 'mailto:support@retwin.app']) expect(markup).toContain(phrase)
  expect(markup).not.toContain('Sandbox')
})

it('keeps checkout, price and code entry out of the app and the App Clip', () => {
  vi.stubGlobal('__retwinNative', { xr: true, clip: true, version: 1, depth: false })
  expect(webSales()).toBe(false)
  for (const each of [config, live]) expect(renderToStaticMarkup(createElement(FieldLicense, { config: each }))).toBe('')
  const access = renderToStaticMarkup(createElement(FieldAccess))
  expect(access).toContain('All jobs are free right now.')
  for (const phrase of ['US$99', 'Proposed terms', 'Buy Pro', 'Enter code', 'buy.stripe.com']) expect(access).not.toContain(phrase)
  vi.unstubAllGlobals()
  expect(webSales()).toBe(true)
  expect(renderToStaticMarkup(createElement(FieldAccess))).toContain('US$99')
})

function signed(licenseId = 'license-1') {
  const bytes = Buffer.from(JSON.stringify({
    scope: 'retwin.field.v1', environment: 'test', operatorId: 'operator-1', licenseId,
  }))
  return bytes.toString('base64url') + '.' + sign(null, bytes, privateKey).toString('base64url')
}

function site() {
  const values = new Map<string,string>()
  const local = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => { values.set(k, v) }),
  }
  // Model two tabs sharing storage and one exclusive browser lock.
  let tail: Promise<unknown> = Promise.resolve()
  const request = vi.fn((_name: string, run: () => Promise<unknown>) => tail = tail.then(run))
  const locks = { request: request as unknown as LockManager['request'] }
  return { local, locks, request, config, aligned: () => true, session: newSession('wall'), confirmFirst: true }
}

afterEach(() => vi.unstubAllGlobals())

describe('opt-in Field build', () => {
  it('requires matching mode, expected destinations and a canonical public key', () => {
    expect(config).toMatchObject({ api, checkout, environment: 'test' })
    expect(live).toMatchObject({ environment: 'live' })
    expect(fieldConfiguration()).toBeNull()
    for (const input of [
      ['preview', key, checkout, api], ['test', key, checkout], ['live', key, checkout, live.api],
      ['test', key, live.checkout, api], ['live', key, live.checkout, api], ['test', key, checkout, live.api],
      ['test', key, checkout + '?prefilled_email=private', api], ['test', key, checkout, api + '.example.net'],
      ['test', key, checkout, 'https://other.example.workers.dev'], ['test', key, checkout, api + '/other'],
      ['test', key, 'https://buy.stripe.com.example.com/test_example', api],
      ['test', 'A'.repeat(43), checkout, api], ['test', key + '=', checkout, api], ['test', key.slice(1), checkout, api],
    ]) expect(fieldConfiguration(...input)).toBeNull()
  })

  it('labels test mode and exposes recovery while device verification is pending', () => {
    const html = renderToStaticMarkup(createElement(FieldLicense, { config }))
    expect(html).toContain('Sandbox · Test cards only')
    expect(html).toContain('delivered@resend.dev')
    expect(html).toContain('Recover code')
    expect(html).not.toContain(checkout)
    expect(renderToStaticMarkup(createElement(FieldLicense, { config: live }))).not.toMatch(/Sandbox|delivered@resend.dev/)
  })
})

describe('Field starts', () => {
  it('never claims from practice, a stale decision, an expired frame or an unsupported browser', async () => {
    const start = site()
    expect(await startFieldJob({ ...start, session: newSession('tutorial') })).toBe('free')
    expect(await startFieldJob({ ...start, confirmFirst: false })).toBe('changed')
    expect(await startFieldJob({ ...start, locks: undefined })).toBe('unsupported')
    expect(await startFieldJob({ ...start, aligned: () => false })).toBe('align')
    let first = true
    expect(await startFieldJob({ ...start, aligned: () => { const ok = first; first = false; return ok } })).toBe('align')
    expect(start.local.setItem).not.toHaveBeenCalled()
    start.local.setItem.mockImplementation(() => { throw Error('storage full') })
    await expect(startFieldJob(start)).rejects.toThrow('storage full')
    expect((await operatorPolicy(config, start.local)).firstJobId).toBeUndefined()
  })

  it('serializes two simultaneous first confirmations, resumes copies and separates test from live', async () => {
    const start = site()
    const other = { ...start, session: newSession('rim') }
    const results = await Promise.all([startFieldJob(start), startFieldJob(other)])
    expect(results).toEqual(['first-job', 'license-required'])
    expect(start.request.mock.calls.map(call => call[0])).toEqual(['retwin.field.first.test', 'retwin.field.first.test'])
    expect(await startFieldJob({ ...start, session: fieldCopy(start.session), confirmFirst: false })).toBe('resume')
    expect(start.local.setItem).toHaveBeenCalledTimes(1)
    expect(await startFieldJob({ ...other, config: live })).toBe('first-job')
  })

  it('installs offline, sends only a verified license ID and ignores temporary status failures', async () => {
    const start = site()
    const post = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', post)
    const code = signed()
    expect(await installFieldCode(config, start.local, 'invalid')).toBe('invalid')
    expect(await installFieldCode(live, start.local, code)).toBe('invalid')
    expect(post).not.toHaveBeenCalled()
    expect(await installFieldCode(config, start.local, code)).toBe('active')
    expect(await startFieldJob(start)).toBe('licensed')
    expect(await startFieldJob({ ...start, session: fieldCopy(start.session) })).toBe('resume')
    expect(post).toHaveBeenCalledTimes(2)
    for (const status of ['paid', 'unknown', 'hold', 'disputed', undefined]) {
      post.mockResolvedValueOnce(Response.json({ status }))
      expect(await startFieldJob({ ...start, session: newSession('rim') })).toBe('licensed')
    }
    post.mockResolvedValueOnce(Response.json({ status: 'refunded' }, { status: 503 }))
    expect(await startFieldJob(start)).toBe('licensed')
    for (const [url, options] of post.mock.calls) {
      expect(url).toBe(api + '/status')
      expect(options).toMatchObject({
        method: 'POST', redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit',
        body: JSON.stringify({ licenseId: 'license-1' }),
      })
    }
    expect(start.request).not.toHaveBeenCalled()
  })

  it('saves a refund locally, allows ongoing work, and accepts a different license', async () => {
    const start = site()
    const post = vi.fn().mockResolvedValueOnce(Response.json({ status: 'paid' }))
      .mockResolvedValueOnce(Response.json({ status: 'paid' }))
      .mockResolvedValueOnce(Response.json({ status: 'refunded' })).mockRejectedValue(Error('offline'))
    vi.stubGlobal('fetch', post)
    const code = signed()
    expect(await installFieldCode(config, start.local, code)).toBe('active')
    const previous = newSession('wall')
    expect(await startFieldJob({ ...start, session: previous })).toBe('licensed')
    expect(await startFieldJob(start)).toBe('license-required')
    expect(await installFieldCode(config, start.local, code)).toBe('refunded')
    expect(await startFieldJob(start)).toBe('license-required')
    expect(await startFieldJob({ ...start, session: fieldCopy(previous) })).toBe('resume')
    expect(post).toHaveBeenCalledTimes(3)
    const policy = await operatorPolicy(config, start.local, start.session.thingId)
    expect(fieldAccess(start.session, policy, 'start').reason).toBe('resume')
    for (const use of ['report', 'recover', 'export', 'align', 'practice', 'warning'] as const)
      expect(fieldAccess(newSession('rim'), policy, use).allowed).toBe(true)
    expect(await installFieldCode(config, start.local, signed('license-2'))).toBe('active')
    expect(await startFieldJob(start)).toBe('licensed')
  })

  it('rechecks the live camera and current activation after an online lookup', async () => {
    const start = site()
    const post = vi.fn().mockImplementation(async () => Response.json({ status: 'paid' }))
    vi.stubGlobal('fetch', post)
    expect(await installFieldCode(config, start.local, signed())).toBe('active')
    const aligned = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    expect(await startFieldJob({ ...start, aligned })).toBe('align')
    expect((await operatorPolicy(config, start.local)).activeJobId).toBeUndefined()
    post.mockImplementationOnce(async () => {
      start.local.setItem('retwin.field.v1.activation.test', signed('replacement'))
      return Response.json({ status: 'paid' })
    })
    expect(await startFieldJob(start)).toBe('changed')
    expect((await operatorPolicy(config, start.local)).activeJobId).toBeUndefined()
  })

  it('requests recovery without disclosing server records or including a code', async () => {
    const post = vi.fn().mockResolvedValueOnce(Response.json({ private: 'server response' }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', post)
    const email = 'operator@example.test'
    expect(await requestFieldRecovery(config, ' ' + email + ' ')).toBeUndefined()
    expect(post).toHaveBeenCalledWith(api + '/recover', expect.objectContaining({
      body: JSON.stringify({ email }), credentials: 'omit', method: 'POST', redirect: 'error', referrerPolicy: 'no-referrer',
    }))
    await expect(requestFieldRecovery(config, email)).rejects.toThrow('Recovery unavailable')
  })

  it('keeps checks and accuracy identical with only the live tape band hidden', () => {
    const K = intrinsicsFromHfov(640, 480, 60)
    const sol: Solution = {
      pose: { R: m3.identity(), t: [0, 0, 2] }, cov: Array.from({ length: 6 }, () => new Array(6).fill(0)),
      chi2: 0, dof: 1, s0: 1, rmsPx: 0, inliers: [], normalized: [], iterations: 1,
    }
    const line: LayoutLine = { id: 'a', source: 'twin-section', plane: 'wall', pts: [[-.2, 0, 0], [.2, 0, 0]], label: 'Edge' }
    const fill = vi.fn()
    const ctx = new Proxy({
      fill, canvas: { width: K.width }, measureText: () => ({ width: 10 }), getTransform: () => ({ a: 1 }),
    }, { get: (obj, k) => Reflect.get(obj, k) ?? (() => {}) }) as unknown as CanvasRenderingContext2D
    const draw = (alignmentPreview: boolean) => drawTapeLane(ctx, K, sol, line, {
      side: 'left', units: 'mm', stock: stockById(undefined), cssPx: 1, trust: 1,
      tolerance: { green: 0.01, yellow: 0.02 }, focalSigma: 0, keySigma: 0.002, checkable: true, alignmentPreview,
    })
    const before = draw(true)
    expect(before.mark?.predicted).toBeGreaterThan(0)
    expect(fill).not.toHaveBeenCalledWith('nonzero')
    expect(draw(false)).toEqual(before)
    expect(fill).toHaveBeenCalledWith('nonzero')
  })
})
