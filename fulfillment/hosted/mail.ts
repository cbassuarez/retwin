import type { Env, Order } from './types.ts'

const letters = {
  assign: {
    title: 'Choose your field operator',
    body: 'Your Retwin Field v1 license covers one person across their devices. Enter your own email or the email of the person who will run the tape-outs. We’ll ask them to confirm it.',
    action: 'Choose operator',
  },
  confirm: {
    title: 'Confirm your operator email',
    body: 'Someone chose you to run tape-outs with Retwin Field v1. Confirm this email address to receive your private activation code.',
    action: 'Confirm email',
  },
  recover: {
    title: 'Recover your Field activation code',
    body: 'We received a request to recover your Retwin Field v1 license. Use this link to get your existing code for another device.',
    action: 'Recover code',
  },
  activated: {
    title: 'Your Field activation code',
    body: 'On each device, open Retwin, go to About, find Field v1 and choose Enter code. Paste the full code below. Activate before leaving for the site so you can work offline.',
    action: '',
  },
}

type Job = { id: string; attempts: number; token_id: string | null; first_attempt_at: number | null }
type Message = {
  kind: keyof typeof letters
  email: string
  entitlement: Order['status']
  code: string | null
  expires_at: number | null
  first_attempt_at: number
}
type Helpers = { token: (id: string) => Promise<string> }
const escapeHTML = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')

function render(message: Message, value: string, test: boolean) {
  const { title, body, action } = letters[message.kind]
  const subject = `${test ? '[Test] ' : ''}Retwin · ${title}`
  const label = `FIELD V1${test ? '  /  TEST' : ''}`
  const note = message.expires_at
    ? `This private link expires on ${new Date(message.expires_at * 1000).toUTCString()}. Keep it to yourself. If you weren’t expecting this message, you can ignore it.`
    : 'Keep this code private. Leave it out of plans, reports and shared files.'
  const app = !test && message.kind === 'activated' ? 'https://retwin.app/about.html#files' : ''
  const text = [`Retwin  /  ${label}`, title, body, action, value, app, note].filter(Boolean).join('\n\n')
  const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
    <body style="margin:0;background:#f8f7f1;color:#1a1c1e;font:16px/1.55 Arial,sans-serif">
    <div style="max-width:520px;margin:24px auto;background:#fff">
      <div style="padding:18px 24px;background:#0059bd;color:#f8f7f1;border-bottom:4px solid #bef21a">
        <strong style="font-size:24px;letter-spacing:-1px">retwin</strong> &nbsp; <span style="font:14px monospace">${label}</span>
      </div>
      <div style="padding:24px">
        <h1 style="font-size:25px;line-height:1.2;margin:0">${title}</h1>
        <p>${body}</p>
        ${action
          ? `<a href="${escapeHTML(value)}" style="display:inline-block;padding:12px 20px;background:#0059bd;color:#fff;text-decoration:none;font-weight:bold">${action}</a>`
          : `<code style="display:block;padding:16px;background:#f8f7f1;word-break:break-all;font:14px/1.5 monospace">${escapeHTML(value)}</code>`}
        ${app ? `<p><a href="${app}">Open Retwin Field</a></p>` : ''}
        <p style="border-top:1px solid #cbcdd1;margin:24px 0 0;padding-top:16px;font-size:14px;color:#4a5058">${escapeHTML(note)}</p>
      </div>
    </div></body></html>`
  return { text, html, subject }
}

type Result = { status: 'sent' | 'queued' | 'review' | 'canceled' | 'deferred'; providerId?: string }

async function send(env: Env, helpers: Helpers, job: Job, clock: () => number): Promise<Result> {
  const { id, attempts, token_id } = job
  const token = token_id ? await helpers.token(token_id) : null
  // The entitlement check is the last await before contacting the provider.
  const now = clock()
  const message = await env.DB.prepare(`SELECT m.kind,m.email,o.status AS entitlement,m.first_attempt_at,t.expires_at,
      CASE WHEN m.kind='activated' THEN o.code END AS code
    FROM outbox m JOIN orders o ON m.order_id=o.id
    LEFT JOIN tokens t ON t.id=m.token_id AND t.order_id=m.order_id AND t.kind=m.kind AND t.email=m.email
      AND t.used_at IS NULL AND t.expires_at>?
    WHERE m.id=? AND m.attempts=? AND m.status='sending' AND m.token_id IS ? AND (
      o.status IN ('hold','disputed')
      OR (m.kind='activated' AND m.token_id IS NULL AND o.operator_email=m.email AND o.code IS NOT NULL)
      OR (t.id IS NOT NULL AND (
        (m.kind='assign' AND o.buyer_email=m.email AND o.operator_email IS NULL AND o.code IS NULL)
        OR (m.kind='confirm' AND o.operator_email=m.email AND o.code IS NULL)
        OR (m.kind='recover' AND o.operator_email=m.email AND o.code IS NOT NULL)
      ))
    )`).bind(now, id, attempts + 1, token_id).first<Message>()
  if (message?.entitlement === 'hold' || message?.entitlement === 'disputed') return { status: 'deferred' }
  if (message?.entitlement !== 'paid') return { status: 'canceled' }
  // Never risk a second send outside Resend's 24-hour idempotency window.
  if (now - message.first_attempt_at >= 86400 - 90) return { status: 'review' }
  if ((env.ENVIRONMENT === 'test' && message.email !== env.TEST_RECIPIENT) ||
      !/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+$/.test(message.email)) return { status: 'review' }
  const value = token ? `${env.ORIGIN}/claim#${token}` : message.code
  if (!value) return { status: 'review' }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
      'Idempotency-Key': `retwin/${env.ENVIRONMENT}/${id}`,
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL, reply_to: 'support@retwin.app', to: [message.email],
      ...render(message, value, env.ENVIRONMENT === 'test'),
    }),
  })
  if (!response.ok) {
    await response.body?.cancel()
    const transient = response.status >= 500 || [408, 409, 429].includes(response.status)
    return { status: transient ? 'queued' : 'review' }
  }
  const data = await response.json() as { id?: unknown }
  return typeof data.id === 'string' && data.id ? { status: 'sent', providerId: data.id } : { status: 'queued' }
}

export async function drainMail(env: Env, helpers: Helpers, now = Math.floor(Date.now() / 1000)): Promise<void> {
  if (!['test', 'live'].includes(env.ENVIRONMENT) || env.MAIL_MODE !== env.ENVIRONMENT ||
      !env.RESEND_API_KEY || !env.FROM_EMAIL) return
  const recipient = env.ENVIRONMENT === 'test' ? 'delivered@resend.dev' : null
  if (recipient && env.TEST_RECIPIENT !== recipient) return
  if (!env.ORIGIN.startsWith('https://') || !URL.canParse(env.ORIGIN) || new URL(env.ORIGIN).origin !== env.ORIGIN) return

  const started = Date.now()
  const clock = () => now + Math.floor((Date.now() - started) / 1000)
  // Also retire delayed retries and abandoned leases without signing another link.
  await env.DB.prepare(`UPDATE outbox SET status='canceled' WHERE status IN ('queued','sending')
    AND EXISTS (SELECT 1 FROM orders WHERE id=outbox.order_id AND status='refunded')`).run()
  // Don't let temporarily held jobs consume attempts or block the rest of the queue.
  const due = `status IN ('queued','sending') AND available_at<=? AND (? IS NULL OR email=?)
    AND EXISTS (SELECT 1 FROM orders WHERE id=outbox.order_id AND status='paid')`
  const jobs = await env.DB.prepare(`SELECT id,attempts,token_id,first_attempt_at FROM outbox
    WHERE ${due} ORDER BY available_at,id LIMIT 6`).bind(now, recipient, recipient).all<Job>()
  for (const job of jobs.results) {
    const { id, attempts } = job
    const time = clock()
    // The lease enables crash recovery. The attempt number fences late writes from prior workers.
    const claim = await env.DB.prepare(`UPDATE outbox SET status='sending',available_at=?,attempts=attempts+1,
      first_attempt_at=COALESCE(first_attempt_at,?) WHERE id=? AND attempts=? AND ${due}`)
      .bind(time + 90, time, id, attempts, time, recipient, recipient).run()
    if (!claim.meta.changes) continue
    const result: Result = await send(env, helpers, job, clock).catch(() => ({ status: 'queued' as const }))
    if (result.status === 'deferred') {
      // A hold arrived while preparing the message. No provider request began this attempt.
      await env.DB.prepare(`UPDATE outbox SET status='queued',available_at=?,first_attempt_at=?
        WHERE id=? AND attempts=? AND status='sending'`).bind(time, job.first_attempt_at, id, attempts + 1).run()
      continue
    }
    const backoff = Math.min(3600, 60 * 2 ** attempts)
    await env.DB.prepare(`UPDATE outbox SET status=?,provider_id=?,available_at=?
      WHERE id=? AND attempts=? AND status='sending'`)
      .bind(result.status, result.providerId ?? null, time + backoff, id, attempts + 1).run()
  }
}
