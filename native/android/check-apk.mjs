// Verify what the Android build actually packaged, including the WebView's
// JSON string boundary. This does not emulate Android's camera or WebView.
import { unzipSync, strFromU8 } from 'fflate'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const apk = fileURLToPath(new URL('./build/outputs/apk/debug/RetwinField-debug.apk', import.meta.url))
const asset = 'assets/registration.js'
const js = strFromU8(unzipSync(readFileSync(apk), { filter: entry => entry.name === asset })[asset])
assert.equal(js, readFileSync(new URL('../shared/generated/registration.js', import.meta.url), 'utf8'))
const context = {}
const evaluate = source => runInNewContext(source, context)
evaluate(js)
const call = (method, ...args) =>
  evaluate('RetwinRegistration.' + method + '(' + args.map(arg => JSON.stringify(arg)).join(',') + ')')

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../../src/lib', import.meta.url)),
    contents: "export {newSession,parseSession} from './session';export {phonePlan,fieldReport,reportSource} from './transfer';export {checkResult} from './checks'",
  },
  write: false, bundle: true, format: 'esm', platform: 'node',
})
const { newSession, parseSession, phonePlan, fieldReport, reportSource, checkResult } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const office = newSession('wall', 'Android integration room')
const path = [[0,0],[4,0],[4,1.4],[2.75,1.4],[2.75,2.7],[0,2.7],[0,0]]
office.features.layout.properties.lines = [{
  plane: 'floor', label: 'Room', id: 'r', source: 'manual', lane: { side: 'right' },
  pts: path.map(([x,z]) => [x,-office.features.site.properties.floorToCenter,z]),
}]
const open = text => evaluate('(p=>[RetwinRegistration.planBinding(p),RetwinRegistration.nativeLanes(p)])(' +
  JSON.stringify(text) + ')')
const plan = await phonePlan(office).text()
for (const bad of [await fieldReport(office).text(), JSON.stringify(office), plan.replace('4,-', '9,-'), '{}']) {
  const [token, lanes] = open(bad)
  assert.equal(token, '')
  assert.equal(lanes, '[]')
}
const [binding, lanes] = JSON.parse(JSON.stringify(open(plan)))
const job = parseSession(plan)
assert.deepEqual(JSON.parse(binding), [job.attributes.handoff.planId, job.attributes.handoff.revision, job.thingId])
const bridge = (method, arg) => method === 'nativeReport' ? call(method, plan, arg, binding) : call(method, plan, arg)
const [lane] = JSON.parse(lanes)
assert.equal(lane.baseline.span, 4)
assert.equal(lane.baseline.tall, false)
assert.equal(lane.baseline.a.x, 0)
assert.equal(lane.baseline.b.x, 4)
assert.equal(lane.baseline.a.z, lane.baseline.b.z)
assert.equal(lane.baseline.spots.length, 2)
for (const {x,z} of lane.baseline.spots) assert(path.some(([px,pz]) => px === x && pz === z))
const tallPlan = structuredClone(office)
tallPlan.features.layout.properties.lines[0].pts = path.map(([x,z]) =>
  [z+3, -office.features.site.properties.floorToCenter, x-2])
const [tallLane] = JSON.parse(open(await phonePlan(tallPlan).text())[1])
assert.equal(tallLane.baseline.tall, true)
assert.equal(tallLane.baseline.a.z, -2)
assert.equal(tallLane.baseline.b.z, 2)
assert.equal(tallLane.baseline.a.x, tallLane.baseline.b.x)
assert.deepEqual(tallLane.baseline.spots, lane.baseline.spots.map(({x,z}) => ({x:z+3,z:x-2})))
assert.equal(lane.side, 'right')
assert.equal(lane.width, office.features.site.properties.tapeWidth)
assert.equal(lane.band[0].length, path.length)
assert.equal(lane.band[1].length, path.length)
assert(Math.abs(lane.band[1][1][2] - lane.width) < 1e-6)
const walls = path.slice(1).map((b, i) => ({ a: path[i], b, range: 2, incidence: .7, views: 6, scatter: 3 }))
const infer = walls => JSON.parse(bridge('recommend', JSON.stringify({ walls })))
assert.equal(infer(walls.slice(0,2)).state, 'no-match')
const match = infer(walls)
assert.equal(match.state, 'match')
assert.equal(match.count, 6)
const data = { platform: 'android', x: 2.2, z: -1, angle: .75, floorY: -.8, method: 'match',
  count: match.count, marks: [{ lineId: 'r', index: 1, missMm: 4.1 }] }
assert.equal(call('nativeReport', plan, JSON.stringify(data)), '')
assert.equal(call('nativeReport', plan, JSON.stringify(data), ''), '')
const nextPlan = await phonePlan(office).text()
const [nextBinding, nextLanes] = open(nextPlan)
assert.equal(nextLanes, lanes)
assert.notEqual(nextBinding, binding)
assert.equal(call('nativeReport', nextPlan, JSON.stringify(data), binding), '')
const room = { floors:[path.slice(0,-1)], walls:[path.slice(0,2)] }
const report = parseSession(bridge('nativeReport', JSON.stringify({...data,room})))
assert.deepEqual(report.features.site.properties.roomDrawing, {...room,revision:report.attributes.handoff.reportRevision})
assert.equal(bridge('nativeReport',JSON.stringify({...data,room:{...room,walls:[path]}})), '')
assert.equal(report.attributes.handoff.jobId, job.thingId)
assert.deepEqual(report.features.site.properties.nativePlacement, data)
assert.equal(reportSource(report, [office]).localChanged, false)
assert.equal(reportSource(report, [office]).fieldChanged, false)
assert.equal(checkResult(report).pass, false)
assert.equal(checkResult(report).count, 0)
// A manually centred pose may have a nonzero world translation. It carries no wall matches or field grade.
const manual = { ...data, method: 'manual', count: 0 }
assert.equal(call('nativeReport', nextPlan, JSON.stringify(manual), binding), '')
const second = parseSession(call('nativeReport', nextPlan, JSON.stringify(manual), nextBinding))
assert.equal(second.attributes.handoff.jobId, parseSession(nextPlan).thingId)
const placed = parseSession(bridge('nativeReport', JSON.stringify(manual)))
assert.deepEqual(placed.features.site.properties.nativePlacement, manual)
assert.equal(checkResult(placed).count, 0)
assert.equal(checkResult(placed).pass, false)
assert.equal(bridge('nativeReport', JSON.stringify({ ...data, count: 0 })), '')
assert.equal(bridge('nativeReport', JSON.stringify({ ...data, marks: [{ lineId: 'r', index: 500, missMm: 4 }] })), '')
// A stop freezes the full trace before the camera closes. Both matched and
// independent placement reports must retain earlier readings without a grade.
for (const pose of [data,manual]) {
  const stopped = {...pose, marks:[...pose.marks,{lineId:'r',index:1,missMm:12.4}]}
  const raw = bridge('nativeReport',JSON.stringify(stopped))
  const frozen = parseSession(raw)
  assert.deepEqual(frozen.features.site.properties.nativePlacement, stopped)
  assert.equal(checkResult(frozen).count,0)
  assert.equal(checkResult(frozen).pass,false)
  assert.equal(call('nativeReport',nextPlan,JSON.stringify(stopped),binding),'')
  assert.deepEqual(parseSession(await fieldReport(frozen).text()).features.site.properties.nativePlacement, stopped)
}
console.log('APK asset verified. Phone plan, tape side, shared walls, rejection and both ungraded placement methods including stopped reports passed.')
