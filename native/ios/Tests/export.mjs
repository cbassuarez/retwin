// Feed the actual web handoff format to the Swift importer.
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const { outputFiles: [file] } = await build({
  stdin: {
    contents: "export { newSession, parseSession } from './session'; export { phonePlan, fieldReport, importTransfer } from './transfer'; export { checkResult } from './checks'; export { stockById } from './tape'",
    resolveDir: fileURLToPath(new URL('../../../src/lib/', import.meta.url)), loader: 'ts'
  },
  write: false, bundle: true, format: 'esm', platform: 'node'
})
const { newSession, phonePlan, fieldReport, parseSession, importTransfer, checkResult, stockById } = await import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'))
if (process.argv[3] === 'read') {
  const read = async name => parseSession(await readFile(process.argv[2] + '/' + name + '.retwin.json','utf8'))
  const source = await read('shop.plan')
  const retaped = await importTransfer(await read('retaped.report'), [source], async () => false)
  const { handoff } = retaped.attributes
  assert.equal(handoff.revision, source.attributes.handoff.revision)
  assert.equal(handoff.jobId, source.thingId)
  assert.notEqual(handoff.reportRevision, handoff.revision)
  assert.equal(retaped.features.site.properties.tapeStockId, 'gaffer-fluorescent-yellow-24')
  assert.equal(retaped.features.site.properties.tapeWidth, .024)
  assert.equal(retaped.features.site.properties.roomDrawing.revision, handoff.reportRevision)
  assert.deepEqual(retaped.features.site.properties.roomDrawing.floors,
    (await read('match.report')).features.site.properties.roomDrawing.floors)
  assert.equal(retaped.features.site.properties.measuredTapeWidth, undefined)
  assert.deepEqual(retaped.features.layout, source.features.layout)
  assert.deepEqual(retaped.features.key, source.features.key)
  const fixed = retaped.features.site.properties.nativePlacement
  assert.deepEqual(fixed.marks,[{lineId:'run',index:3,missMm:1.25,rollId:'gaffer-fluorescent-yellow-24',
    tapeStockId:'gaffer-fluorescent-yellow-24',tapeWidth:.024}])
  assert.deepEqual({...fixed, marks:[]}, {...(await read('match.report')).features.site.properties.nativePlacement, marks:[]})
  const restored = await read('restored.report')
  assert.equal(restored.features.site.properties.measuredTapeWidth, .0475)
  assert.deepEqual(restored.features.site.properties.nativePlacement.marks,[
    {lineId:'run',index:3,missMm:1.25,rollId:'gaffer-fluorescent-yellow-24',tapeStockId:'gaffer-fluorescent-yellow-24',tapeWidth:.024},
    {lineId:'run',index:3,missMm:2.5,rollId:'',tapeStockId:stockById(source.features.site.properties.tapeStockId).id,tapeWidth:.0475},
  ])
  console.log('PASS • iOS → web changed/restored roll, original lock and job identity, revised report and retained per-roll observations')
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
    const room = report.features.site.properties.roomDrawing
    if (method === 'match') {
      assert.equal(room.revision,handoff.reportRevision)
      assert.equal(room.floors.length,1)
      assert.equal(room.floors[0].length,6)
      assert.equal(room.walls.length,2)
      assert.deepEqual(room.walls[1],room.floors[0].slice(1,3))
      assert.ok(Math.hypot(room.floors[0][4][0]-3, room.floors[0][4][1]-3.5) < 1e-5)
      assert.ok(Math.hypot(entry.x - 1.4, entry.z + 2.1) < 1e-5)
      assert.deepEqual(entry.marks,[12.5,0].map(missMm=>({lineId:'run',index:3,missMm,rollId:'',
        tapeStockId:stockById(source.features.site.properties.tapeStockId).id,tapeWidth:.0475})))
    } else {
      assert.equal(room,undefined)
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
