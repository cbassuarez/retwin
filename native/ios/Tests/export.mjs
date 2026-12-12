// Feed the actual web handoff format to the Swift importer.
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const { outputFiles: [file] } = await build({
  stdin: {
    contents: "export { newSession, parseSession } from './session'; export { phonePlan, fieldReport, importTransfer } from './transfer'; export { checkResult } from './checks'",
    resolveDir: fileURLToPath(new URL('../../../src/lib/', import.meta.url)), loader: 'ts'
  },
  write: false, bundle: true, format: 'esm', platform: 'node'
})
const { newSession, phonePlan, fieldReport, parseSession, importTransfer, checkResult } = await import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'))
if (process.argv[3] === 'read') {
  const read = async name => parseSession(await readFile(process.argv[2] + '/' + name + '.retwin.json','utf8'))
  const source = await read('shop.plan')
  for (const method of ['match','manual']) {
    const report = await importTransfer(await read(method + '.report'), [source], async () => false)
    const {handoff} = report.attributes
    assert.equal(handoff.kind, 'report')
    assert.equal(handoff.planId, source.attributes.handoff.planId)
    assert.equal(handoff.revision, source.attributes.handoff.revision)
    assert.equal(handoff.jobId, source.thingId)
    assert.deepEqual(report.features.checks.properties.entries, [])
    const result = checkResult(report)
    assert.equal(result.pass, false)
    assert.equal(result.count, 0)
    assert.equal(result.fail, method === 'match')
    assert.deepEqual(result.nativeOverLimit.map(m => m.missMm), method === 'match' ? [12.5] : [])
    const entry = report.features.site.properties.nativePlacement
    assert.equal(entry.platform,'ios')
    assert.equal(entry.method,method)
    assert.equal(entry.count,method === 'match' ? 6 : 0)
    if (method === 'match') {
      assert.ok(Math.hypot(entry.x - 1.4, entry.z + 2.1) < 1e-5)
      assert.deepEqual(entry.marks,[{lineId:'run',index:3,missMm:12.5},{lineId:'run',index:3,missMm:0}])
    } else {
      assert.ok(Math.hypot(entry.x - 2.75, entry.z + 0.5) < 1e-5)
      assert.deepEqual(entry.marks,[])
    }
  }
  console.log('PASS • iOS → web import of matched and manual reports, adjusted origins, over-limit stop survives repeat zero, no graded checks')
  process.exit(0)
}
const plan = newSession('wall', 'Shop')
const height = plan.features.site.properties.floorToCenter
plan.features.site.properties.measuredTapeWidth = .0475
plan.features.layout.properties.lines.push({
  id: 'run', label: 'Outline', source: 'manual', plane: 'floor', lane: {side:'inside'},
  pts: [[0,0],[5,0],[5,2],[3,2],[3,3.5],[0,3.5],[0,0]].map(([x,z]) => [x,-height,z])
})
const text = await phonePlan(plan).text()
await writeFile(process.argv[2] + '/shop.plan.retwin.json', text)
await writeFile(process.argv[2] + '/second.plan.retwin.json', await phonePlan(plan).text())
await writeFile(process.argv[2] + '/backup.plan.retwin.json', JSON.stringify(plan))
await writeFile(process.argv[2] + '/report.plan.retwin.json', await fieldReport(plan).text())
const withNote = structuredClone(plan)
withNote.features.twin.properties.scans.push({
  id: 'source-review', visible: true, name: 'Floor', triangles: 20, blobs: [],
  reviewNote: 'Source floor missing. Preview only.'
})
await writeFile(process.argv[2] + '/caution.plan.retwin.json', await phonePlan(withNote).text())
const changed = JSON.parse(text)
changed.features.layout.properties.lines[0].pts[0][0] += 0.2
await writeFile(process.argv[2] + '/stale.plan.retwin.json', JSON.stringify(changed))
plan.features.layout.properties.lines = ['left','right','center','inside','outside'].map(side => ({
  id: side, label: side, source: 'manual', plane: 'floor', pts:[[0,-height,0],[1,-height,0]],
  lane: {side, stockId:'painters-blue-24', towards:[0,-height,1]}
}))
await writeFile(process.argv[2] + '/sides.plan.retwin.json', await phonePlan(plan).text())
for (const [name, green] of [['strict', 0.0035], ['loose', 0.015]]) {
  plan.features.key.properties.tolerance = { green, yellow: 0.02 }
  await writeFile(process.argv[2] + '/' + name + '.plan.retwin.json', await phonePlan(plan).text())
}
