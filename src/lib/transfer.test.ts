import { describe, expect, it, vi } from 'vitest'
import { newSession, parseSession, setFloor } from './session'
import { phonePlan, sessionFileName, sharePlan, supportsPlanShare } from './transfer'

describe('phone plan handoff', () => {
  it('gives every download its own identity and matches the latest layout', async () => {
    const s = newSession('rim', 'Gallery / West')
    setFloor(s, 1.5)
    s.attributes.notes = 'Use the west entrance.'
    const f = s.features
    f.twin.properties.scans = [{ id: 's', name: 'Room', visible: true, triangles: 20, blobs: [{ id: 'local', name: 'room.glb', type: '', size: 1024 }] }]
    f.layout.properties.lines.push({ id: 'a', label: 'Floor', pts: [[0, -1.5, 0], [1, -1.5, 0]], plane: 'floor', source: 'manual' })
    f.camera.properties.calibrated = true
    const first = phonePlan(s)
    expect(first.type).toBe('application/json')
    expect(first.name).toBe('Gallery_West.plan.retwin.json')
    f.layout.properties.lines.push({ id: 'b', label: 'Wall', pts: [[0, -1, 0], [0, 0, 0]], plane: 'wall', source: 'manual' })
    const a = parseSession(await first.text())
    const b = parseSession(await phonePlan(s).text())
    expect(a.features.layout.properties.lines).toHaveLength(1)
    expect(b.features.layout).toEqual(f.layout)
    expect(new Set([a.thingId, b.thingId, s.thingId]).size).toBe(3)
    expect(b.attributes.notes).toBe(s.attributes.notes)
    expect(b.features.camera.properties.calibrated).toBe(false)
    expect(b.features.twin.properties.scans[0].blobs).toEqual([])
    expect(f.twin.properties.scans[0].blobs).toHaveLength(1)
    expect(f.camera.properties.calibrated).toBe(true)
    expect(s.attributes.exportedAt).toBeUndefined()
  })

  it('keeps the extension for long names, blank names and non-English names', () => {
    expect(sessionFileName('../ ..')).toBe('retwin.retwin.json')
    expect(sessionFileName('北棟', true)).toBe('北棟.plan.retwin.json')
    const long = sessionFileName('長'.repeat(200), true)
    expect(new TextEncoder().encode(long).length).toBeLessThan(255)
    expect(long).toMatch(/\.plan\.retwin\.json$/)
  })

  it('rejects data that would break import before the file leaves the device', () => {
    const s = newSession('wall')
    s.features.layout.properties.lines = [{ id: 'a', label: 'Short', source: 'manual', plane: 'floor', pts: [] }]
    expect(() => phonePlan(s)).toThrow()
  })

  it('does not share a link or an empty probe file if this device cannot share the real attachment', async () => {
    const share = vi.fn()
    const device = { canShare: ({ files }: ShareData) => files?.[0].size === 2, share } as unknown as Navigator
    expect(supportsPlanShare(device)).toBe(true)
    expect(supportsPlanShare({ share } as unknown as Navigator)).toBe(false)
    expect(supportsPlanShare({ canShare: () => { throw new Error('No files') }, share } as unknown as Navigator)).toBe(false)
    expect(await sharePlan(device, phonePlan(newSession('wall')))).toBe('unavailable')
    expect(share).not.toHaveBeenCalled()
  })

  it('offers exactly the plan file and distinguishes cancellation from failure', async () => {
    const file = phonePlan(newSession('wall'))
    const share = vi.fn().mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
    const device = { canShare: () => true, share } as unknown as Navigator
    expect(await sharePlan(device, file)).toBe('shared')
    expect(share).toHaveBeenCalledWith({ files: [file] })
    expect(await sharePlan(device, file)).toBe('cancelled')
    expect(await sharePlan(device, file)).toBe('unavailable')
  })
})

import { captureCheck, checkResult } from './checks'
import { fieldReport, importTransfer, planId, planRevision, reportSource } from './transfer'

async function pairedJob() {
  const plan = newSession('wall', 'South wall')
  plan.attributes.notes = 'Use the south wall.'
  const f = plan.features
  const y = -f.site.properties.floorToCenter
  f.layout.properties.lines = [{
    id: 'run', label: 'Return', source: 'twin-section', scanId: 'scan', plane: 'floor',
    pts: [[0,y,0],[3,y,0]], lane: { side: 'right' },
  }]
  f.twin.properties.scans = [{
    id: 'scan', name: 'South wall', visible: true, triangles: 12,
    blobs: [{ id: 'private-blob', name: 'room.obj', type: '', size: 128 }],
    toKey: [1,0,0,0,0,1,0,y,0,0,1,0,0,0,0,1],
    wallFit: { start: [-3,0,0], end: [3,0,0], span: 6 }, section: { cut: .05 },
  }]
  f.camera.properties = { calibrated: true, hfovDeg: 64, focalSigma: .003 }
  const raw = parseSession(await phonePlan(plan).text())
  const job = await importTransfer(raw, [], async () => false)
  const g = job.features
  g.camera.properties = { calibrated: true, hfovDeg: 73, focalSigma: .006 }
  g.tagMap.properties.tags[0].status = 'surveyed'
  for (let i = 0; i < 5; i++) {
    const e = captureCheck(job, g.layout.properties.lines[0], { X: [.75*i,y,0], predicted: .003, displayed: .004 })
    g.checks.properties.entries.push({...e, independent:true, measured:.002})
  }
  return { plan, job, raw }
}

describe('return a field report', () => {
  it('preserves the camera, guides and readings on a separate review without replacing the source', async () => {
    const { plan, job, raw } = await pairedJob()
    expect(planId(job)).toBe(plan.thingId)
    expect(planRevision(plan)).toBe(planRevision(job))
    const sent = fieldReport(job)
    expect(sent.name).toBe('South_wall.report.retwin.json')
    const text = await sent.text()
    expect(text).not.toContain('private-blob')
    const report = await importTransfer(parseSession(text), [plan], async () => true)
    expect(report.attributes.handoff).toMatchObject({ kind: 'report', planId: plan.thingId, jobId: job.thingId })
    expect(report.features.camera).toEqual(job.features.camera)
    expect(report.features.layout).toEqual(plan.features.layout)
    expect(reportSource(report, [plan])).toEqual({ plan, localChanged: false, fieldChanged: false })
    expect(checkResult(report)).toMatchObject({ pass: true, points: 5 })
    expect(plan.features.checks.properties.entries).toHaveLength(0)
    expect(plan.features.camera.properties.hfovDeg).toBe(64)
    expect(await fieldReport(report).text()).toBe(text)
    const duplicate = await importTransfer(parseSession(text), [report], async () => true)
    const duplicateJob = await importTransfer(raw, [job], async () => true)
    expect(new Set([plan, job, report, duplicate, duplicateJob].map(s => s.thingId)).size).toBe(5)
    expect(checkResult(duplicate).pass).toBe(true)
    expect(duplicateJob.features.camera.properties.calibrated).toBe(false)
    expect(duplicateJob.features.checks.properties.entries).toEqual([])
    expect(checkResult(job).pass).toBe(true)
  })

  it('isolates stale office revisions and changed site settings while preserving failed readings', async () => {
    const { plan, job } = await pairedJob()
    job.features.checks.properties.entries[1].measured = .02
    plan.features.layout.properties.lines[0].lane!.side = 'left'
    const report = parseSession(await fieldReport(job).text())
    expect(reportSource(report, [plan])).toMatchObject({ localChanged: true, fieldChanged: false })
    expect(checkResult(report).fail).toBe(true)
    job.features.twin.properties.scans[0].toKey![3] += .2
    expect(checkResult(job).count).toBe(0)
    const changed = parseSession(await fieldReport(job).text())
    expect(reportSource(changed, [])).toMatchObject({ plan: undefined, fieldChanged: true })
    expect(changed.features.checks.properties.entries[1].measured).toBe(.02)
  })

  it('keeps old camera readings as history and rejects evidence from another job', async () => {
    const { job, raw } = await pairedJob()
    const other = await importTransfer(raw, [job], async () => false)
    other.features = structuredClone(job.features)
    expect(checkResult(other).count).toBe(0)
    job.features.camera.properties.hfovDeg = 60
    expect(checkResult(job)).toMatchObject({ count: 0, pass: false })
    const report = parseSession(await fieldReport(job).text())
    expect(report.features.checks.properties.entries[0].calibration?.hfovDeg).toBe(73)
    expect(checkResult(report).count).toBe(0)
  })

  it('rejects a changed plan, invalid provenance or an edited report before storing it', async () => {
    const { raw, job } = await pairedJob()
    raw.features.layout.properties.lines[0].pts[0][0] = .5
    expect(() => parseSession(JSON.stringify(raw))).toThrow()
    const report = parseSession(await fieldReport(job).text())
    report.features.checks.properties.entries[0].measured = 0
    expect(() => parseSession(JSON.stringify(report))).toThrow()
    job.attributes.handoff!.planId = ''
    expect(() => parseSession(JSON.stringify(job))).toThrow()
  })
})

it('keeps floor surveys and placement in reports only, separate from the original design revision', async () => {
  const { job, plan } = await pairedJob()
  const site = job.features.site.properties
  const marks = [[0,0],[1,0],[0,1],[1,1]].map(([x,z], id) => ({ x, z, id, angle: 0, sigma: .003 }))
  site.floorMap = { version: 1, method: 'measured', confirmedAt: '2026-01-01T00:00:00.000Z', size: .15, marks, baseline: Math.SQRT2, placement: { x: .15, z: .6, angle: .01 } }
  expect(planRevision(job)).toBe(planRevision(plan))
  expect(checkResult(job).count).toBe(0)
  const report = parseSession(await fieldReport(job).text())
  expect(report.features.site.properties.floorMap).toEqual(site.floorMap)
  const raw = parseSession(await phonePlan(job).text())
  expect(raw.features.site.properties.floorMap).toBeUndefined()
  raw.features.site.properties.floorMap = site.floorMap
  expect(() => parseSession(JSON.stringify(raw))).toThrow()
})
