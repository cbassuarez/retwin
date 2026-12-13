import { readFileSync } from 'node:fs'
import { describe, expect, it, onTestFinished } from 'vitest'
import { designs } from '../../fulfillment/accounts/designs'
import { portableDesign } from './accountPlan'
import { planRevision } from './lineage'
import { fieldCopy, newSession, parseSession, setStock } from './session'
import { measureRoll, stockById } from './tape'
import { testDb } from './test/fieldDb'
import { fieldReport, importTransfer, phonePlan } from './transfer'

function library() {
  const { db, sqlite } = testDb()
  onTestFinished(() => sqlite.close())
  sqlite.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE, created_at INTEGER);
    INSERT INTO accounts VALUES ('one','first@example.com',0), ('two','other@example.com',0);`)
  sqlite.exec(readFileSync(new URL('../../fulfillment/accounts/designs.sql', import.meta.url), 'utf8'))
  return (owner: string, method = 'GET', id = '', body?: string, time = 100, type = 'application/json') =>
    designs(new Request('https://account.example/designs' + (id && '/' + id),
      { method, headers: { 'Content-Type': type }, body }), db, owner, time)
}

const warning = 'Source floor missing. Preview only.'

function project() {
  const s = newSession('wall', 'West wall')
  s.attributes.notes = 'private notes'
  setStock(s, measureRoll(stockById('painters-blue-48'), .0479))
  const y = -s.features.site.properties.floorToCenter
  s.features.twin.properties.scans = [{
    id: 'scan1', name: 'private.obj', visible: true, triangles: 14,
    blobs: [{ id: 'private1', name: 'private.obj', type: '', size: 2048 }],
    toKey: [1,0,0,0, 0,1,0,y, 0,0,1,0, 0,0,0,1],
    wallFit: { start: [-2,0,0], end: [2,0,0], span: 4 },
    section: { cut: .0508 }, reviewNote: warning,
  }]
  s.features.layout.properties.lines = [{
    id: 'line1', label: 'private.obj · 1', plane: 'floor', source: 'twin-section', scanId: 'scan1',
    pts: [[0,y,0], [2,y,0], [2,y,3]], lane: { side: 'left' },
  }]
  return s
}

describe('paid account layout library', () => {
  it('sends only the named layout, checks the same projection at storage and opens a fresh field job', async () => {
    const api = library(), s = project()
    const { twin, layout, site } = s.features
    Object.assign(twin.properties.scans[0].section!, { source: 'private file' })
    Object.assign(layout.properties.lines[0].lane!, { note: 'private note' })
    Object.assign(site.properties.customStock!, { name: 'private roll', note: 'private comment' })
    Object.assign(s.attributes, { secret: 'private data' })
    s.features.camera.properties.calibrated = true
    const upload = portableDesign(s)
    expect(JSON.stringify(upload)).not.toContain('private')
    expect(upload.features.camera.properties.calibrated).toBe(false)
    expect(s.features.camera.properties.calibrated).toBe(true)
    expect(s.attributes.notes).toBe('private notes')
    // Bypass the client's filter. A normal phone transfer still contains
    // local labels and unknown fields, which must never round trip.
    const file = await phonePlan(s).text()
    expect(file).toContain('private')
    const post = await api('one', 'POST', '', file)
    expect(post.status).toBe(201)
    const item = await post.json()
    expect(item).toEqual({ id: expect.any(String), name: 'West wall', updatedAt: 100, lines: 1 })
    const res = await api('one', 'GET', item.id)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const saved = await res.text()
    expect(saved).not.toContain('private')
    const plan = parseSession(saved)
    expect(plan.attributes.handoff).toEqual(upload.attributes.handoff)
    expect(plan.features).toEqual(upload.features)
    const job = await importTransfer(plan, [s], async () => false)
    expect(job.thingId).not.toBe(s.thingId)
    expect(job.attributes.handoff).toMatchObject({ kind: 'field', planId: s.thingId })
    expect(job.features.twin.properties.scans[0]).toMatchObject({ reviewNote: warning, blobs: [], section: { cut: .0508 } })
    expect(job.features.layout.properties.lines[0]).toMatchObject({ lane: { side: 'left' }, pts: layout.properties.lines[0].pts })
    expect(job.features.site.properties.customStock?.width).toBe(.0479)
  })

  it('removes default filenames and custom warning text without losing the need for review', () => {
    const s = project()
    s.attributes.name = 'private.obj'
    s.features.twin.properties.scans[0].reviewNote = 'private warning'
    const clean = portableDesign(s)
    expect(JSON.stringify(clean)).not.toContain('private')
    expect(clean.features.twin.properties.scans[0].reviewNote).toContain('Preview only.')
  })

  it('retains a contradictory post-scale span and its safety warning without carrying annotations', () => {
    const s = project(), scan = s.features.twin.properties.scans[0]
    scan.toKey![0] = scan.toKey![5] = scan.toKey![10] = 1.02
    scan.sourceScale = {
      factor: 1.02, cut: .0508,
      before: { points: [[0,0], [4,0], [0,3]], measured: [4.08, 3.06, 5.1] },
      after: [[0,0], [4.08,0], [0,3.06]],
      extra: { points: [[4.08,3.06], [4.08,0]], measured: 3 },
    }
    scan.reviewNote = 'Source measurements disagree. Preview only.'
    Object.assign(scan.sourceScale.extra!, { annotation: 'private comment' })
    scan.sourceScale.previous = [{...scan.sourceScale.extra!, measured:3.06}]
    const saved = portableDesign(s).features.twin.properties.scans[0]
    expect(saved.reviewNote).toBe(scan.reviewNote)
    expect(saved.sourceScale?.previous).toEqual([{points:[[4.08,3.06],[4.08,0]], measured:3.06}])
    expect(saved.sourceScale?.extra).toEqual({ points: [[4.08,3.06], [4.08,0]], measured: 3 })
  })

  it('lists metadata newest first, isolates owners and returns indistinguishable misses', async () => {
    const api = library(), body = JSON.stringify(fieldCopy(project()))
    const first = await (await api('one', 'POST', '', body)).json()
    const second = await (await api('one', 'POST', '', body, 102)).json()
    const third = await (await api('one', 'POST', '', body, 102)).json()
    expect(first.id).not.toBe(second.id)
    expect(await (await api('one')).json()).toEqual({ designs: [third, second, first] })
    expect(await (await api('two')).json()).toEqual({ designs: [] })
    for (const method of ['GET', 'DELETE']) {
      const other = await api('two', method, first.id)
      expect(other.status).toBe(404)
      expect(await other.text()).toBe('')
      expect((await api('two', method, crypto.randomUUID())).status).toBe(404)
    }
    expect((await api('one', 'GET', first.id)).status).toBe(200)
    expect((await api('one', 'DELETE', first.id)).status).toBe(204)
    expect((await api('one', 'GET', first.id)).status).toBe(404)
    expect(await (await api('one')).json()).toEqual({ designs: [third, second] })
  })

  it('rejects nonportable data, damaged revisions and invalid geometry, even in field copies', async () => {
    const api = library(), s = project()
    const empty = fieldCopy(newSession('wall'))
    const stale = fieldCopy(s)
    stale.features.layout.properties.lines[0].pts[1][0] += 1
    const invalid = fieldCopy(s)
    invalid.features.layout.properties.lines[0].pts[0][1] += .1
    invalid.attributes.handoff!.revision = planRevision(invalid)
    const blobs = fieldCopy(s)
    blobs.features.twin.properties.scans[0].blobs = s.features.twin.properties.scans[0].blobs
    const long = fieldCopy(s)
    long.attributes.name = 'a'.repeat(121)
    for (const body of ['{', '{}', await fieldReport(s).text(), ...[s, empty, stale, invalid, blobs, long].map(v => JSON.stringify(v))]) {
      expect((await api('one', 'POST', '', body)).status).toBe(400)
    }
    expect((await api('one', 'POST', '', 'é'.repeat(262145))).status).toBe(413)
    expect((await api('one', 'POST', '', '{}', 100, 'text/plain')).status).toBe(415)
    expect(await (await api('one')).json()).toEqual({ designs: [] })
  })

  it('enforces the quota per owner and releases a slot after deletion', async () => {
    const api = library(), body = JSON.stringify(portableDesign(project()))
    const post = (owner = 'one') => api(owner, 'POST', '', body)
    const first = await (await post()).json()
    for (let i = 1; i < 99; i++) expect((await post()).status).toBe(201)
    const last = await Promise.all([post(), post()])
    expect(last.map(r => r.status).sort()).toEqual([201, 409])
    expect((await post('two')).status).toBe(201)
    expect((await api('one', 'DELETE', first.id)).status).toBe(204)
    expect((await post()).status).toBe(201)
  })
})
