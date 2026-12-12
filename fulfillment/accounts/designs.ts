import { portableDesign } from '../../src/lib/accountPlan'
import { parseSession } from '../../src/lib/session'
import { payload } from '../hosted/body'
import type { Database } from '../hosted/types'

const maxBytes = 512 * 1024
const maxDesigns = 100
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const empty = (status: number) => new Response(null, { status, headers })

async function create(req: Request, db: Database, owner: string, now: number) {
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return empty(415)
  if (Number(req.headers.get('content-length')) > maxBytes) return empty(413)
  const bytes = await payload(req, maxBytes)
  if (!bytes) return empty(413)
  let layout: string, name: string, lines: number
  try {
    const incoming = parseSession(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const handoff = incoming.attributes.handoff
    if (!handoff || handoff.kind === 'report') return empty(400)
    // fieldCopy has the same geometry as a plan. Require the same checksum
    // and absence of field records even if the uploader used the field tag.
    handoff.kind = 'plan'
    const plan = portableDesign(incoming)
    layout = JSON.stringify(plan)
    name = plan.attributes.name
    lines = plan.features.layout.properties.lines.length
  } catch {
    return empty(400)
  }
  if (new TextEncoder().encode(layout).length > maxBytes) return empty(413)
  const id = crypto.randomUUID()
  // Keep the quota decision and insert in a single statement across devices.
  const added = await db.prepare(`INSERT INTO account_designs (id, owner_id, name, updated_at, lines, layout)
    SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM account_designs WHERE owner_id = ?) < ?`)
    .bind(id, owner, name, now, lines, layout, owner, maxDesigns).run()
  if (added.meta.changes === 0) return empty(409)
  return Response.json({ id, name, updatedAt: now, lines }, { status: 201, headers })
}

/** The account worker supplies the authenticated, paid account ID. */
export async function designs(req: Request, db: Database, owner: string, now: number): Promise<Response> {
  const url = new URL(req.url)
  if (url.search) return empty(404)
  if (url.pathname === '/designs') {
    if (req.method === 'POST') return create(req, db, owner, now)
    if (req.method !== 'GET') return empty(405)
    const { results } = await db.prepare(`SELECT id, name, updated_at AS updatedAt, lines FROM account_designs
      WHERE owner_id = ? ORDER BY updated_at DESC, rowid DESC`).bind(owner).all()
    return Response.json({ designs: results }, { headers })
  }
  const id = /^\/designs\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(url.pathname)?.[1]
  if (!id) return empty(404)
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT layout FROM account_designs WHERE owner_id = ? AND id = ?')
      .bind(owner, id).first<{ layout: string }>()
    return row ? new Response(row.layout, { headers: { ...headers, 'Content-Type': 'application/json' } }) : empty(404)
  }
  if (req.method === 'DELETE') {
    const result = await db.prepare('DELETE FROM account_designs WHERE owner_id = ? AND id = ?')
      .bind(owner, id).run()
    return empty(result.meta.changes ? 204 : 404)
  }
  return empty(405)
}
