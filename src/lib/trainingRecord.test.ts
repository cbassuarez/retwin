import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { captureCheck } from './checks'
import { newSession, parseSession, type LayoutLine } from './session'
import { trainingFile, trainingPreview, type TrainingInput } from './trainingRecord'
import { fieldReport, phonePlan } from './transfer'

const input: TrainingInput = { site: 'fe14ca32', cameraFamily: '101cab1e', outcome: 'survey' }
const permission = { authorized: true, independent: true, allowTraining: true }
function session() {
  const s = newSession('wall', 'Private office')
  s.attributes.notes = 'Very private notes'
  const y = -s.features.site.properties.floorToCenter
  const l: LayoutLine = {
    id: 'private-line', label: 'Private geometry', plane: 'floor', pts: [[0,y,0], [3,y,0]], source: 'manual',
  }
  s.features.layout.properties.lines.push(l)
  for (const [x,miss] of [[0,.014], [0,0], [2,.003]]) {
    const capture = captureCheck(s,l,{ X: [x,y,0], predicted: .003, displayed: .004 })
    s.features.checks.properties.entries.push({ ...capture, independent: true, measured: miss })
  }
  return s
}

describe('optional training download', () => {
  it('requires an explicit outcome, both pseudonyms and permission for the exact reviewed data', () => {
    const s = session()
    const reviewedText = trainingPreview(s,input)
    const permitted = { ...permission, reviewedText }
    for (const key of Object.keys(permission))
      expect(() => trainingFile(s,input,{ ...permitted, [key]: false })).toThrow()
    for (const edit of [{ outcome: '' as const }, { site: 'This address' }, { cameraFamily: '' }])
      expect(() => trainingPreview(s,{ ...input,...edit })).toThrow()
    s.features.checks.properties.entries[0].measured = .04
    expect(() => trainingFile(s,input,permitted)).toThrow()
    s.features.camera.properties.hfovDeg += 1
    expect(() => trainingPreview(s,input)).toThrow()
  })

  it('preserves a miss and a repeat zero, excludes names, coordinates, identifiers and stale checks', async () => {
    const s = session()
    const entries = s.features.checks.properties.entries
    entries.push({ ...entries[0], id:'legacy', basis: undefined, independent:undefined, measured: 124 })
    const before = JSON.stringify(s)
    const reviewedText = trainingPreview(s,input)
    const file = trainingFile(s,input,{ ...permission, reviewedText })
    expect(await file.text()).toBe(reviewedText)
    const r = JSON.parse(reviewedText)
    expect(r.locations.map((g:{missMm:number}[]) => g.map(p => p.missMm))).toEqual([[14,0],[3]])
    expect(r.outcome).toBe('measured')
    expect(r.evidence).toBe('survey')
    expect(Object.keys(r.locations[0][0])).toEqual(['floor','predictedMm','displayedMm','limitMm','missMm'])
    for (const secret of ['private', s.thingId, entries[0].at, entries[0].id, 'intrinsics', 'basis', '"X"'])
      expect(reviewedText.toLowerCase()).not.toContain(secret.toLowerCase())
    expect(() => parseSession(reviewedText)).toThrow()
    expect(JSON.stringify(s)).toBe(before)
    expect(() => phonePlan(s)).toThrow(/failed checks/)
    const corrected = structuredClone(s)
    corrected.features.checks.properties.cycle = 'rechecked'
    for (const f of [phonePlan(corrected),fieldReport(s)]) {
      expect(await f.text()).not.toContain(input.site)
      expect(await f.text()).not.toContain('retwin:training')
    }
  })

  it.each(['failed','abstained'] as const)('records %s without artificial ground truth', outcome => {
    const s = newSession('wall')
    expect(() => trainingPreview(s,input)).toThrow()
    const r = JSON.parse(trainingPreview(s,{ ...input,outcome }))
    expect(r).toMatchObject({ outcome, evidence:'operator-report', locations:[] })
  })

  it('rejects shared sites, camera families, invalid labels and extra fields across offline partitions', () => {
    const root = mkdtempSync(join(tmpdir(),'retwin-record-'))
    try {
      const paths = ['train','test','validation'].map(name => join(root,name))
      for (const p of paths) mkdirSync(p)
      const s = session()
      const write = (i:number, value:unknown) => writeFileSync(join(paths[i],'record.json'),JSON.stringify(value))
      const run = () => spawnSync(process.execPath,['training/audit-records.mjs',...paths],{encoding:'utf8'})
      const r = JSON.parse(trainingPreview(s,input))
      const another = { ...r, groups:{site:'ddee1122',cameraFamily:'abfe1122'} }
      write(0,r)
      write(1,another)
      write(2,JSON.parse(trainingPreview(s,{site:'abcde123',cameraFamily:'fff00abc',outcome:'abstained'})))
      const good = run()
      expect(good.status).toBe(0)
      expect(JSON.parse(good.stdout).train).toMatchObject({measured:1,locations:2,checks:3})
      for (const key of ['site','cameraFamily']) {
        write(1,{ ...another, groups:{...another.groups, [key]:r.groups[key]} })
        const bad = run()
        expect(bad.status).toBe(1)
        expect(bad.stderr).toContain(key+' leakage')
        expect(bad.stderr).not.toContain(r.groups[key])
      }
      write(1,another)
      write(2,{ ...r, groups: { ...r.groups, site:another.groups.site } })
      expect(run().status).toBe(1)
      for (const change of [{notes:'private'}, {evidence:'accepted'}, {outcome:'failed'}, {locations:[]}]) {
        write(2,{ ...r, groups:{site:'abcde123',cameraFamily:'fff00abc'}, ...change })
        expect(run().status).toBe(1)
      }
    } finally { rmSync(root,{recursive:true}) }
  })
})
