import { payload } from './body.ts'
import { allowed, recover, redeem, status, ticket } from './claims.ts'
import { drainMail } from './mail.ts'
import { claimPage } from './page.ts'
import { processStripe, receiveStripe } from './stripe.ts'
import type { Context, Env } from './types.ts'

const nowSeconds = () => Math.floor(Date.now() / 1000)
const mail = (env: Env) => drainMail(env, { token: id => ticket(env, id) })
const drain = async (env: Env) => { await processStripe(env); await mail(env) }

function originFor(req: Request, env: Env, path: string) {
  const origin = req.headers.get('Origin')
  if (!origin || origin === env.ORIGIN) return env.ORIGIN
  if (path !== '/recover' && path !== '/status') return null
  if (origin === env.APP_ORIGIN) return origin
  if (env.ENVIRONMENT === 'test' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return origin
  return null
}

async function api(req: Request, env: Env, ctx: Context, path: string) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (req.method !== 'POST' || !req.headers.get('content-type')?.startsWith('application/json'))
    return new Response(null, { status: 400 })
  const now = nowSeconds()
  const ip = req.headers.get('CF-Connecting-IP') || 'local'
  if (!await allowed(env, path + ':' + ip, path === '/recover' ? 10 : 60, now))
    return new Response(null, { status: 429 })
  const raw = await payload(req, 2048)
  if (!raw) return new Response(null, { status: 413 })
  let data
  try { data = JSON.parse(new TextDecoder().decode(raw)) }
  catch { return new Response(null, { status: 400 }) }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return new Response(null, { status: 400 })
  if (path === '/recover') {
    ctx.waitUntil(recover(env, data.email, now).then(() => mail(env)))
    return Response.json({ accepted: true }, { status: 202 })
  }
  if (path === '/status') return status(env, data.licenseId)
  const result = await redeem(env, data, path === '/inspect', now)
  if (result.ok && path === '/claim') ctx.waitUntil(mail(env))
  return result
}

export default {
  async fetch(req: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(req.url), path = url.pathname
    if (url.origin !== env.ORIGIN || url.search) return new Response(null, { status: 404 })
    try {
      if (req.method === 'GET' && path === '/health')
        return Response.json({ service: 'retwin.field.v1', environment: env.ENVIRONMENT })
      if (req.method === 'GET' && path === '/claim') return claimPage(env)
      const size = Number(req.headers.get('content-length'))
      if (size > (path === '/stripe' ? 524288 : 2048)) return new Response(null, { status: 413 })
      if (path === '/stripe') {
        const result = await receiveStripe(req, env)
        if (result.ok) ctx.waitUntil(drain(env))
        return result
      }
      if (!['/claim', '/inspect', '/status', '/recover'].includes(path)) return new Response(null, { status: 404 })
      const origin = originFor(req, env, path)
      if (!origin) return new Response(null, { status: 403 })
      const result = await api(req, env, ctx, path)
      result.headers.set('Cache-Control', 'private, no-store')
      result.headers.set('Access-Control-Allow-Origin', origin)
      result.headers.set('Access-Control-Allow-Methods', 'POST')
      result.headers.set('Access-Control-Allow-Headers', 'Content-Type')
      result.headers.set('Vary', 'Origin')
      result.headers.set('X-Content-Type-Options', 'nosniff')
      return result
    } catch {
      return new Response('Temporarily unavailable', { status: 503 })
    }
  },
  async scheduled(_event: unknown, env: Env) {
    await drain(env)
    await env.DB.prepare('DELETE FROM limits WHERE expires_at<=?').bind(nowSeconds()).run()
  },
}
