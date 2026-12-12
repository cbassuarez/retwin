// A reference-selection ablation. Node 22+, no libraries. All distances in mm.
// Optimistic problem: metric floor, exact up, eight corresponding landmarks already identified.
// No image detection or phone. Learning sees only repeat observations, distances and incidence.
import assert from 'node:assert/strict'
let seed=1
const U=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)+.5)/4294967296
const G=()=>Math.sqrt(-2*Math.log(U()))*Math.cos(2*Math.PI*U())
const sum=a=>a.reduce((s,x)=>s+x,0)
const mean=a=>sum(a)/a.length
const dot=(a,b)=>sum(a.map((x,i)=>x*b[i]))
const d2=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2
const dist=(a,b)=>Math.sqrt(d2(a,b))
function sample(p,stress=false) {
  const n=3+Math.floor(10*U()),range=.7+3.8*U(),incidence=.2+.8*U()
  const sigma=(.4+.32*range*range)/Math.sqrt(incidence)*(.65+.7*U())
  const bias=(.09+.27*range)/incidence*(stress?1.8:1)
  const offset=[bias*G(),bias*G()]
  const pts=Array.from({length:n},()=>p.map((x,i)=>x+offset[i]+sigma*G()))
  const q=[0,1].map(j=>mean(pts.map(a=>a[j])))
  const v=sum(pts.map(a=>d2(q,a)))/(2*(n-1)*n)
  return {q,v,x:[1,Math.log(range),Math.log(incidence),Math.log(n),Math.log(v+.01)]}
}
// Fit per-axis conditional variance by minimizing Gaussian negative log likelihood.
// Training labels are squared displacements from the clean points. No variation of the real scans used.
seed=91203
const data=Array.from({length:20000},()=>{
  const s=sample([0,0])
  return {x:s.x,y:dot(s.q,s.q)/2}
})
const mu=data[0].x.map((_,j)=>j?mean(data.map(d=>d.x[j])):0)
const sd=mu.map((m,j)=>j?Math.sqrt(mean(data.map(d=>(d.x[j]-m)**2))):1)
const norm=x=>x.map((v,i)=>(v-mu[i])/sd[i])
for(const a of data)a.x=norm(a.x)
const w=[Math.log(mean(data.map(d=>d.y))),0,0,0,0]
for(let epoch=0;epoch<80;epoch++){
  const grad=w.map(()=>0)
  for(const {x,y} of data){
    const v=Math.exp(dot(w,x))
    for(let i=0;i<w.length;i++)grad[i]+=(1-y/v)*x[i]
  }
  for(let i=0;i<w.length;i++)w[i]-=.24*grad[i]/data.length
}
const learned=a=>Math.exp(dot(w,norm(a.x)))
const equal=()=>1
// A competing physical-design rule. Use the measured standard error and a common per-point floor.
// Choose that floor by a disjoint validation set before testing.
const transform=(p,c,s,x,z)=>[c*p[0]-s*p[1]+x,s*p[0]+c*p[1]+z]
function job(stress=false,bias=0) {
  const width=2000+5000*U(),depth=1600+4200*U()
  const t=6.2831853*U(),c=Math.cos(t),s=Math.sin(t),dx=10000*U(),dz=10000*U()
  const truth=p=>transform(p,c,s,dx,dz)
  const points=Array.from({length:8},()=>{
    const p=[width*U(),depth*U()*(stress?.3:1)]
    const a=sample(p,stress),b=sample(truth(p),stress)
    b.q[0]+=bias
    return {a,b}
  })
  const checks=[[0,0],[width,0],[0,depth],[width,depth],[width/2,depth/2]]
  return {points,checks,truth}
}
// Solve one rigid 2D transform, with a fixed scale and no reflection.
function solve(set,variance) {
  const wt=set.map(({a,b})=>1/(variance(a)+variance(b))),mass=sum(wt)
  const centroid=side=>[0,1].map(k=>sum(set.map((r,i)=>wt[i]*r[side].q[k]))/mass)
  const a=centroid('a'),b=centroid('b')
  let cross=0,prod=0,moment=0
  set.forEach((r,i)=>{
    const x=r.a.q[0]-a[0],y=r.a.q[1]-a[1],u=r.b.q[0]-b[0],v=r.b.q[1]-b[1]
    cross+=wt[i]*(x*v-y*u);prod+=wt[i]*(x*u+y*v);moment+=wt[i]*(x*x+y*y)
  })
  const angle=Math.atan2(cross,prod),c=Math.cos(angle),s=Math.sin(angle)
  return {predict:p=>transform([p[0]-a[0],p[1]-a[1]],c,s,...b),risk:p=>1/mass+d2(a,p)/moment}
}
// With a budget of two references, rank all pairs by worst predicted point variance.
// Full-set rows drop the two-reference constraint. Score only after selecting by observables.
function miss({points,truth,checks},variance,kind) {
  let fit
  if(kind==='all')fit=solve(points,variance)
  else{
    let best=Infinity
    for(let i=0;i<points.length;i++)for(let j=0;j<i;j++){
      const r=solve([points[i],points[j]],variance)
      const loss=kind==='widest'?-d2(points[i].a.q,points[j].a.q):Math.max(...checks.map(r.risk))
      if(loss<best){best=loss;fit=r}
    }
  }
  return Math.max(...checks.map(p=>dist(fit.predict(p),truth(p))))
}
const p95=x=>x.toSorted((a,b)=>a-b)[Math.ceil(x.length*.95)-1]
seed=57204
const val=Array.from({length:500},()=>job())
function baseline(kind){
  const grid=[.01,.0625,.25,1,4,16,64,256]
  const losses=grid.map(f=>p95(val.map(job=>miss(job,a=>a.v+f,kind))))
  const floor=grid[losses.indexOf(Math.min(...losses))]
  return {floor,value:a=>a.v+floor}
}
const pair=baseline('pair'),all=baseline('all')
const models=[['widest',equal,'widest'],['equalPair',equal,'pair'],['scatterPair',pair.value,'pair'],['learnedPair',learned,'pair'],['equalAll',equal,'all'],['scatterAll',all.value,'all'],['learnedAll',learned,'all']]
function evaluate(stress=false,bias=0) {
  seed=stress?28814:66382
  const records=Array.from({length:2000},()=>job(stress,bias))
  const results={}
  for(const [name,fn,kind] of models){
    const errors=records.map(rec=>miss(rec,fn,kind))
    results[name]={p95mm:+p95(errors).toFixed(3),jobsInside6_35mm:errors.filter(e=>e<=6.35).length}
  }
  return results
}
const standard=evaluate(),hard=evaluate(true),shift=evaluate(false,10)
assert.ok(shift.learnedAll.p95mm>6.35)
const passed=[standard,hard].every(a=>a.learnedPair.p95mm<Math.min(a.widest.p95mm,a.equalPair.p95mm,a.scatterPair.p95mm)&&a.learnedAll.p95mm<Math.min(a.equalAll.p95mm,a.scatterAll.p95mm))
// Freeze an upper bound calibrated on a SEPARATE sample of ordinary jobs. This is a
// simultaneous bound on the five points. Stress cases are deliberately non-exchangeable.
function measurement(rec) {
  const fit=solve(rec.points,learned)
  const scale=Math.sqrt(Math.max(...rec.checks.map(fit.risk)))
  return {scale,error:miss(rec,learned,'all')}
}
seed=49331
const scores=Array.from({length:1000},()=>{const {scale,error}=measurement(job());return error/scale}).sort((a,b)=>a-b)
const mult=scores[Math.ceil(.95*(scores.length+1))-1]
function audit(stress=false,bias=0) {
  seed=stress?28814:66382
  const rows=Array.from({length:2000},()=>measurement(job(stress,bias)))
  const green=rows.filter(r=>r.scale*mult<=6.35)
  return {insideBound:rows.filter(r=>r.error<=r.scale*mult).length,green:green.length,incorrectGreen:green.filter(r=>r.error>6.35).length}
}
const bound={calibrationJobs:scores.length,mult,standard:audit(),hard:audit(true),shift:audit(false,10)}
console.log(JSON.stringify({trainingObservations:data.length,features:['intercept','logRange','logIncidenceCosine','logCount','logObservedMeanVariancePlus0.01'],mu,sd,w,validationJobs:val.length,scatterVarianceFloors:{pair:pair.floor,all:all.floor},jobsPerTest:2000,standard,hard,shift,beatsGeometryInBothMatchedComparisons:passed,bound},null,2))

// Only export the parameters required on the device. For review, stdout above
// retains the full test set metrics, including confident failures under bias.
if (!passed) throw new Error('Registration model failed its held-out comparisons')
const path = new URL('../src/lib/registration-model.json', import.meta.url)
const model = {version:1,mu,sd,w,mult}
if (process.argv.includes('--verify')) {
  const {readFileSync} = await import('node:fs')
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  // Allow only floating point roundoff between JS engines.
  const equal = (a,b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 1e-8
  if (saved.version !== model.version || !equal(saved.mult, mult) ||
      ['mu','sd','w'].some(k => !Array.isArray(saved[k]) || saved[k].length !== model[k].length ||
        model[k].some((v,i) => !equal(saved[k][i],v)))) {
    throw new Error('The bundled registration model differs from the seeded fit')
  }
  console.error('Bundled registration model verified')
} else if (process.argv.includes('--write')) {
  const {writeFileSync} = await import('node:fs')
  writeFileSync(path, JSON.stringify(model,null,2)+'\n')
}
