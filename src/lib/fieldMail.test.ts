import { expect, it, onTestFinished, vi } from 'vitest'
import { drainMail } from '../../fulfillment/hosted/mail'
import type { Env } from '../../fulfillment/hosted/types'
import { testDb } from './test/fieldDb'

const now = 1_800_000_000
const sink = 'delivered@resend.dev'
const other = 'person@example.invalid'
const code = 'private.payload<&>'
const helpers = { token: async (id: string) => id + '.proof"&' }

function fixture(kind: string, email = sink) {
  const { db, sqlite } = testDb()
  const env = {
    DB: db, ORIGIN: 'https://field.example.invalid', ENVIRONMENT: 'test', MAIL_MODE: 'test',
    TEST_RECIPIENT: sink, FROM_EMAIL: 'Retwin <field@example.invalid>', RESEND_API_KEY: 'fixture',
  } as Env
  const post = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ id: 'provider' }))
  vi.stubGlobal('fetch', post)
  onTestFinished(() => { vi.unstubAllGlobals(); sqlite.close() })
  const token = kind === 'activated' ? null : 'tok'
  sqlite.prepare(`INSERT INTO orders
    (id,payment_intent,buyer_email,operator_email,status,license_id,operator_id,code,created_at,updated_at)
    VALUES ('order','pi',?,?,'paid','license','operator',?,?,?)`).run(
    kind === 'assign' ? email : other, kind === 'assign' ? null : email,
    ['recover', 'activated'].includes(kind) ? code : null, now, now)
  if (token) sqlite.prepare(`INSERT INTO tokens (id,order_id,kind,email,expires_at) VALUES (?,'order',?,?,?)`)
    .run(token, kind, email, now + 3600)
  sqlite.prepare(`INSERT INTO outbox (id,order_id,kind,token_id,email,available_at,created_at)
    VALUES ('message','order',?,?,?,?,?)`).run(kind, token, email, now, now)
  const drain = (at = now, patch: Partial<Env> = {}, signer = helpers) => drainMail({ ...env, ...patch }, signer, at)
  const job = () => sqlite.prepare('SELECT * FROM outbox').get()
  return { post, drain, job, sqlite, db }
}

it.each(['assign', 'confirm', 'recover', 'activated'])('sends the %s message in both formats with only the intended credential', async kind => {
  const { drain, post, job } = fixture(kind)
  await drain()
  expect(job()).toMatchObject({ status: 'sent', provider_id: 'provider' })
  const [url, init] = post.mock.calls[0]
  expect(url).toBe('https://api.resend.com/emails')
  expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'Idempotency-Key': 'retwin/test/message' } })
  const mail = JSON.parse(String(init?.body))
  expect(mail.subject).toMatch(/^\[Test\] Retwin/)
  expect(mail.to).toEqual([sink])
  expect(mail.reply_to).toBe('support@retwin.app')
  expect(mail.text + mail.html).not.toContain(other)
  if (kind === 'activated') {
    expect(mail.text).toContain(code)
    expect(mail.html).toContain('private.payload&lt;&amp;&gt;')
    expect(mail.html).not.toContain('href')
  } else {
    expect(mail.text).toContain('https://field.example.invalid/claim#tok.proof"&')
    expect(mail.html).toContain('href="https://field.example.invalid/claim#tok.proof&quot;&amp;"')
    expect(mail.text + mail.html).not.toContain('private.payload')
    expect(mail.text).toContain(new Date((now + 3600) * 1000).toUTCString())
  }
})

it('keeps non-sink sandbox mail queued even with a different allowlist', async () => {
  const { drain, post, job } = fixture('assign', other)
  await drain()
  await drain(now, { TEST_RECIPIENT: other })
  expect(job()).toMatchObject({ status: 'queued', attempts: 0 })
  expect(post).not.toHaveBeenCalled()
})

it('directs a live operator to Field without putting the private code in a URL', async () => {
  const { drain, post } = fixture('activated', other)
  await drain(now, { ENVIRONMENT: 'live', MAIL_MODE: 'live', TEST_RECIPIENT: undefined,
    ORIGIN: 'https://licenses.retwin.app', FROM_EMAIL: 'Retwin <licenses@retwin.app>' })
  const mail = JSON.parse(String(post.mock.calls[0][1]?.body))
  expect(mail.to).toEqual([other])
  expect(mail.text).toContain('Enter code')
  expect(mail.html.match(/href="[^"]*"/g)).toEqual(['href="https://retwin.app/about.html#files"'])
  expect(mail.reply_to).toBe('support@retwin.app')
})

it('requires matching modes, a safe origin, the explicit test sink and credentials', async () => {
  const { drain, post, job } = fixture('assign')
  for (const patch of [{ MAIL_MODE: 'off' }, { MAIL_MODE: 'live' }, { ENVIRONMENT: 'live' },
    { ORIGIN: 'http://field.example.invalid' }, { TEST_RECIPIENT: undefined }, { RESEND_API_KEY: undefined }] as const)
    await drain(now, patch)
  expect(job()).toMatchObject({ status: 'queued', attempts: 0 })
  expect(post).not.toHaveBeenCalled()
})

it('claims once under contention and retries an ambiguous send with the same bytes and idempotency key', async () => {
  const { drain, post, job } = fixture('confirm')
  post.mockRejectedValueOnce(new Error('unknown outcome'))
  await Promise.all([drain(), drain()])
  await drain(now + 59)
  expect(job()).toMatchObject({ status: 'queued', attempts: 1, first_attempt_at: now })
  await drain(now + 60)
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[1][1]).toMatchObject({ headers: post.mock.calls[0][1]?.headers, body: post.mock.calls[0][1]?.body })
  expect(job()).toMatchObject({ status: 'sent', attempts: 2 })
})

it('reclaims an abandoned lease without letting the old attempt overwrite a newer result', async () => {
  const { drain, post, job } = fixture('activated')
  let release!: () => void
  const pending = new Promise<Response>(resolve => { release = () => resolve(new Response(null, { status: 500 })) })
  post.mockReturnValueOnce(pending)
  const first = drain()
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await drain(now + 89)
  expect(post).toHaveBeenCalledTimes(1)
  await drain(now + 90)
  release()
  await first
  expect(job()).toMatchObject({ status: 'sent', attempts: 2, provider_id: 'provider' })
})

it('holds ambiguous sends for review after the provider window closes', async () => {
  const { drain, post, job } = fixture('activated')
  post.mockRejectedValueOnce(new Error('timeout'))
  await drain()
  await drain(now + 86400)
  expect(job()).toMatchObject({ status: 'review' })
  expect(post).toHaveBeenCalledTimes(1)
})

it('holds permanent provider failures without saving their response body or retrying', async () => {
  const { drain, post, job } = fixture('activated')
  post.mockResolvedValueOnce(new Response('private provider diagnostic', { status: 422 }))
  await drain()
  await drain(now + 120)
  expect(job()).toMatchObject({ status: 'review', provider_id: null })
  expect(JSON.stringify(job())).not.toContain('private provider diagnostic')
  expect(post).toHaveBeenCalledTimes(1)
})

it.each(['hold', 'disputed'])('defers a %s without starting the provider clock and resumes when paid', async status => {
  const { drain, post, job, sqlite } = fixture('activated')
  sqlite.prepare('UPDATE orders SET status=?').run(status)
  await drain()
  expect(job()).toMatchObject({ status: 'queued', attempts: 0, first_attempt_at: null })
  expect(post).not.toHaveBeenCalled()
  sqlite.exec("UPDATE orders SET status='paid'")
  await drain(now + 86400)
  expect(job()).toMatchObject({ status: 'sent', first_attempt_at: now + 86400 })
  expect(post).toHaveBeenCalledTimes(1)
})

it.each(['hold', 'disputed', 'refunded'])('rechecks a %s that arrives while preparing the private link', async status => {
  const { drain, post, job, sqlite } = fixture('assign')
  await drain(now, {}, { token: async id => {
    sqlite.prepare('UPDATE orders SET status=?').run(status)
    return helpers.token(id)
  } })
  expect(post).not.toHaveBeenCalled()
  if (status === 'refunded') {
    expect(job()).toMatchObject({ status: 'canceled' })
    return
  }
  expect(job()).toMatchObject({ status: 'queued', first_attempt_at: null })
  sqlite.exec("UPDATE orders SET status='paid'")
  await drain(now + 1)
  expect(job()).toMatchObject({ status: 'sent', first_attempt_at: now + 1 })
})

it('preserves the first ambiguous send across a hold during retry', async () => {
  const { drain, post, job, sqlite } = fixture('activated')
  post.mockRejectedValueOnce(new Error('timeout'))
  await drain()
  sqlite.exec(`CREATE TRIGGER pause AFTER UPDATE ON outbox WHEN NEW.status='sending'
    BEGIN UPDATE orders SET status='hold'; END;`)
  await drain(now + 60)
  expect(job()).toMatchObject({ status: 'queued', first_attempt_at: now })
  sqlite.exec("DROP TRIGGER pause; UPDATE orders SET status='paid'")
  await drain(now + 86400)
  expect(job()).toMatchObject({ status: 'review' })
  expect(post).toHaveBeenCalledTimes(1)
})

it.each(['queued', 'sending'])('cancels refunded %s mail without waiting for its next attempt', async status => {
  const { drain, post, job, sqlite } = fixture('assign')
  sqlite.prepare('UPDATE outbox SET status=?,available_at=?').run(status, now + 60)
  sqlite.exec("UPDATE orders SET status='refunded'")
  const signer = { token: vi.fn(helpers.token) }
  await drain(now, {}, signer)
  expect(job()).toMatchObject({ status: 'canceled', attempts: 0 })
  expect(signer.token).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it.each([
  ['assign', "UPDATE orders SET operator_email='assigned@example.invalid'"],
  ['confirm', "UPDATE orders SET code='already-confirmed'"],
  ['recover', 'UPDATE orders SET code=NULL'],
  ['activated', "UPDATE orders SET status='refunded'"],
  ['activated', "UPDATE orders SET operator_email='changed@example.invalid'"],
  ['confirm', 'UPDATE tokens SET used_at=1'],
  ['assign', `UPDATE tokens SET expires_at=${now + 60}`],
])('rechecks %s eligibility on retry after %s', async (kind, change) => {
  const { drain, post, job, sqlite } = fixture(kind)
  post.mockResolvedValueOnce(new Response(null, { status: 429 }))
  await drain()
  sqlite.exec(change)
  await drain(now + 60)
  expect(job()).toMatchObject({ status: 'canceled' })
  expect(post).toHaveBeenCalledTimes(1)
})

it('rolls back failed statement batches in the SQLite test adapter', async () => {
  const { db, job } = fixture('assign')
  await expect(db.batch([
    db.prepare("UPDATE outbox SET status='sent'"),
    db.prepare("UPDATE orders SET status='invalid'"),
  ])).rejects.toThrow()
  expect(job()?.status).toBe('queued')
})
