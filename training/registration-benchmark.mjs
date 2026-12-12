// Run the exact JSCore / Android bundle. No labelled point correspondences,
// sensor images or private models are supplied to the native matcher.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
// Use the real export contract. A benchmark must not need a privileged
// numeric entry point in the application on the phone.
const built = await build({
  stdin: { contents: "export { newSession,parseSession } from './src/lib/session'; export { checkResult } from './src/lib/checks'; export { phonePlan } from './src/lib/transfer'", resolveDir: process.cwd() },
  platform: 'node', bundle: true, write: false, format: 'esm',
})
const {newSession,phonePlan,parseSession,checkResult} = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'))
const vm = {}
runInNewContext(readFileSync(new URL('../native/shared/generated/registration.js',import.meta.url),'utf8'),vm)
const {recommend,planBinding,nativeReport}=vm.RetwinRegistration
function noise(seed) {
  const u=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)+.5)/4294967296
  return {u,g:()=>Math.sqrt(-2*Math.log(u()))*Math.cos(2*Math.PI*u())}
}
const {u,g}=noise(38902), other=noise(38903)
const q={range:2,incidence:.7,views:6,scatter:2}
const transform=([x,z],{x:dx,z:dz,angle:t})=>[dx+x*Math.cos(t)-z*Math.sin(t),dz+x*Math.sin(t)+z*Math.cos(t)]
const n=250, rows={}, errors=[]
for(let i=0;i<n;i++){
  const dx=2+4*u(),dz=2+4*u(),ex=dx*(.22+.56*u()),ez=dz*(.22+.56*u())
  const pts=[[0,0],[dx,0],[dx,ez],[ex,ez],[ex,dz],[0,dz]]
  const truth={x:u()*20-10,z:u()*20-10,angle:Math.PI*(2*u()-1)}
  const targets=pts.map(p=>transform(p,truth))
  const obs=targets.map(([x,z])=>({...q,x:x+.001*g(),z:z+.001*g()})).reverse()
  const job = newSession('wall')
  const y = -job.features.site.properties.floorToCenter
  job.features.layout.properties.lines = [{
    id:'survey', label:'Benchmark', source:'manual', plane:'floor', pts:pts.map(([x,z])=>[x,y,z])
  }]
  const plan = await phonePlan(job).text()
  function test(name,landmarks){
    const res=JSON.parse(recommend(plan,JSON.stringify(landmarks)))
    const row=rows[name]??={matched:0,ambiguous:0,declined:0,beyondTarget:0}
    if(res.state==='match'){
      row.matched++
      const misses=pts.map((p,j)=>{
        const [x,z]=transform(p,res)
        return 1000*Math.hypot(x-targets[j][0],z-targets[j][1])
      })
      const miss = Math.max(...misses)
      // Leave physical truth out of matching. Only a separate measurement
      // can reveal common bias. Feed the worst vertex back via the actual
      // native report path and verify what the reviewer would see.
      const placement = {...res,platform:'ios',floorY:-1,method:'match',
        marks:[{lineId:'survey',index:misses.indexOf(miss),missMm:miss}]}
      const raw = nativeReport(plan,JSON.stringify(placement),planBinding(plan))
      assert.ok(raw,'A matched observation must survive a report round trip')
      const review = checkResult(parseSession(raw))
      assert.equal(review.pass,false)
      assert.equal(review.count,0)
      if (miss > 6.35) assert.equal(review.fail,true)
      if(name==='partial') errors.push(miss)
      if(miss>6.35) row.beyondTarget++
    } else if(res.state==='ambiguous') row.ambiguous++
    else row.declined++
  }
  test('partial',[...obs.slice(0,5),{x:-20,z:20,...q}])
  test('repeated',obs.concat(obs.map(p=>({...p,x:p.x+9}))))
  // An adjacent copy can be easier to see than the intended bay. Vary
  // its yaw and measurement noise independently of the existing trials.
  const second={x:truth.x+18,z:truth.z,angle:Math.PI*(2*other.u()-1)}
  const complete=pts.map(p=>transform(p,second)).map(([x,z])=>({...q,x:x+.001*other.g(),z:z+.001*other.g()}))
  for(const missing of [1,2]){
    const intended=obs.slice(0,-missing)
    test('repeatedMissing'+missing,i%2 ? intended.concat(complete) : complete.concat(intended))
  }
  test('unrelated',obs.map(p=>({...p,x:u()*8,z:u()*8})))
  test('uniformBias',obs.map(p=>({...p,x:p.x+.01})))
  test('oneObservation',obs.map(p=>({...p,views:1})))
}
const p95=errors.sort((a,b)=>a-b)[Math.ceil(.95*errors.length)-1]
console.log(JSON.stringify({seed:38902,secondBaySeed:38903,roomsPerCondition:n,partialP95mm:p95,rows},null,2))
assert.ok(rows.partial.matched>=n*.95 && p95<=6.35)
assert.ok(!rows.repeated.matched && !rows.unrelated.matched && !rows.oneObservation.matched)
assert.equal(rows.repeatedMissing1.ambiguous,n)
assert.equal(rows.repeatedMissing2.ambiguous,n)
assert.equal(rows.uniformBias.matched + rows.uniformBias.ambiguous + rows.uniformBias.declined, n)
