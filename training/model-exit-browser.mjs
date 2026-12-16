// Real camera controller UI + real roomXR loop; only XR objects and its GPU
// renderer are simulated, as in roomXR.test.ts. This is lifecycle proof, not
// physical AR or native-device acceptance. Run against a loopback preview.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, extname, join } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const target = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4198/')
assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname),'Loopback only')
const output = resolve(process.env.RETWIN_EXIT_EVIDENCE || 'outputs/model-exit-browser')
const assets = join(output,'fixture')
await mkdir(assets,{recursive:true})
const three = resolve('node_modules/three/build/three.module.js')
const fixture = String.raw`
import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {LazyMotion,domAnimation} from 'framer-motion'
import {PerspectiveCamera,Group,Mesh,BoxGeometry,MeshStandardMaterial} from 'three'
import {DirectCamera} from './src/app/RoomGuide'
import {StudioPreview} from './src/app/CameraPreview'
import {newSession,store} from './src/lib/session'
import {recordRoom} from './src/lib/roomDrawing'
import './src/styles/index.css'
import './src/styles/site.css'
const studio=new URL(location.href).searchParams.get('preview')==='studio'
const events=[]
const gate=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release}}
const ending=gate(),saving=gate(),preparing=gate()
const qa=window.__exitQA={events,ending,saving,preparing,loop:null,time:0,fail:false,room:null,session:null}
const space=new EventTarget()
qa.space=space
const pose=(x,y,z)=>({transform:{position:{x,y,z},matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1]}})
const camera=new PerspectiveCamera(62,1180/840,.02,30)
camera.position.set(0,1.6,0);camera.lookAt(0,0,-1);camera.updateMatrixWorld()
const viewer={...pose(0,1.6,0),views:[{transform:{matrix:camera.matrixWorld.elements},projectionMatrix:camera.projectionMatrix.elements}]}
const plane={planeSpace:{},semanticLabel:'floor',polygon:[[-4,-4],[4,-4],[4,4],[-4,4]].map(([x,z])=>({x,y:0,z}))}
const xr=Object.assign(new EventTarget(),{domOverlayState:{type:'screen'},visibilityState:'visible',
 requestReferenceSpace:async()=>space,requestHitTestSource:async()=>({cancel(){events.push('hit-source-cancel')}}),
 end:async()=>{events.push('end-request');await ending.promise;events.push('end-resolved');xr.dispatchEvent(new Event('end'))}
})
Object.defineProperty(navigator,'xr',{configurable:true,value:{isSessionSupported:async()=>true,requestSession:async()=>xr}})
const frame={session:xr,getViewerPose:()=>viewer,getHitTestResults:()=>[{getPose:()=>pose(0,0,-1)}],detectedPlanes:new Set([plane]),getPose:()=>pose(0,0,0)}
qa.tick=(n=1)=>{for(let i=0;i<n;i++)qa.loop?.(qa.time+=33,frame)}
const initial=newSession('wall','Lifecycle sample')
initial.attributes.units='mm'
initial.features.layout.properties.lines=[{id:'a',label:'A',plane:'floor',source:'manual',pts:[[0,0,0],[2,0,0]]},{id:'b',label:'B',plane:'floor',source:'manual',pts:[[2,0,0],[2,0,1]]}]
const meta={id:'synthetic-mesh',name:'Lifecycle mesh',visible:true,blobs:[],triangles:12,toKey:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
const object=new Group()
const box=new Mesh(new BoxGeometry(2,.4,1),new MeshStandardMaterial({color:0x168fff}))
box.position.set(1,-initial.features.site.properties.floorToCenter+.2,.5);object.add(box)
if(studio)initial.features.twin.properties.scans=[meta]
await store.saveSession(initial)
qa.id=initial.thingId
qa.read=()=>store.listSessions()
function Fixture(){
 const [session,setSession]=useState(initial)
 const [closed,setClosed]=useState(false)
 qa.session=session
 async function saveRoom(room){
  events.push('persist-request');qa.room=room
  await saving.promise
  if(qa.fail){events.push('persist-failed');throw new DOMException('Injected quota failure','QuotaExceededError')}
  const next=structuredClone(session);recordRoom(next,room)
  await store.saveSession(next,session)
  events.push('persist-complete');setSession(next)
 }
 async function beforeModels(){events.push('prepare-request');await preparing.promise;events.push('prepare-complete')}
 if(closed)return <p>Models</p>
 return studio?<StudioPreview session={session} scan={{meta,object}} tapeReady onRoom={saveRoom} beforeModels={beforeModels} onClose={()=>{events.push('preview-close');setClosed(true)}}/>:<DirectCamera session={session} tapeReady onRoom={saveRoom} beforeModels={beforeModels}/>
}
createRoot(document.getElementById('root')).render(<LazyMotion features={domAnimation} strict><Fixture/></LazyMotion>)
window.addEventListener('hashchange',()=>events.push('hash:'+location.hash))
`
await build({
 stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},
 outfile:join(assets,'fixture.js'),bundle:true,format:'esm',platform:'browser',target:'es2022',
 define:{'import.meta.env':'{}'},
 loader:{'.woff':'file','.woff2':'file','.webp':'file','.jpg':'file','.jpeg':'file','.png':'file','.svg':'file'},
 plugins:[{name:'room-xr-gpu-only',setup(builder){
  builder.onResolve({filter:/^three$/},args=>args.importer.endsWith('/src/lib/roomXR.ts')?{path:'xr-three',namespace:'xr-gpu'}:undefined)
  builder.onLoad({filter:/.*/,namespace:'xr-gpu'},()=>({loader:'js',resolveDir:process.cwd(),contents:[
   'export * from '+JSON.stringify(three),
   'export class WebGLRenderer {',
   'xr={setReferenceSpaceType(){},async setSession(){},getReferenceSpace(){return window.__exitQA.space},isPresenting:true};',
   'setAnimationLoop(fn){window.__exitQA.loop=fn}',
   'render(scene){window.__exitQA.mesh=scene.children[0]}',
   'getContext(){return {}}',
   'dispose(){window.__exitQA.events.push("gpu-dispose")}',
   '}',
  ].join('\n')}))
 }}],logLevel:'silent',
})
const report={pass:false,scope:'Real DirectCamera, StudioPreview and CameraControls UI plus actual placeXR/Walk lifecycle. Browser XR objects and roomXR GPU renderer are simulated; storage is actual IndexedDB. Not hardware or native-device acceptance.',checks:[],errors:[]}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
const timeout=setTimeout(()=>{void browser.close()},100000)
async function pageFor(fail,studio=false){
 const context=await browser.newContext({viewport:{width:1180,height:840},locale:'en-US',reducedMotion:'reduce',serviceWorkers:'block'})
 const page=await context.newPage();page.setDefaultTimeout(10000)
 page.on('pageerror',e=>report.errors.push(e.message))
 const prefix=new URL('__model-exit-test/',target).pathname
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url())
  if(url.origin!==target.origin||!['GET','HEAD'].includes(req.method()))return route.abort()
  if(!url.pathname.startsWith(prefix))return route.continue()
  const file=url.pathname.slice(prefix.length)
  if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script type="module" src="fixture.js"></script>'})
  assert.ok(!file.includes('..'))
  const type={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml'}[extname(file)]||'application/octet-stream'
  return route.fulfill({contentType:type,body:await readFile(join(assets,file))})
 })
 await page.goto(new URL('__model-exit-test/'+(studio?'?preview=studio':'')+'#work',target).href)
 await page.waitForFunction(()=>!!window.__exitQA)
 await page.evaluate(fail=>window.__exitQA.fail=fail,fail)
 await page.getByRole('button',{name:studio?'Open in AR':'Open camera',exact:true}).click()
 await page.waitForFunction(()=>!!window.__exitQA.loop)
 await page.evaluate(()=>window.__exitQA.tick(25))
 const root=page.locator('.rc-camera.running:not(.rc-sim)')
 const state=await root.evaluate(el=>({step:el.dataset.step,fixed:el.dataset.fixed,hint:el.querySelector('.rc-hint')?.textContent}))
 for(let attempt=0;attempt<3;attempt++){
  await root.locator('.rc-accept:enabled').click()
  await page.evaluate(()=>window.__exitQA.tick(12))
  if(await root.getAttribute('data-fixed')==='true')break
 }
 assert.equal(await root.getAttribute('data-fixed'),'true','Real loop locks the synthetic placement '+JSON.stringify(state))
 // `rc-model` is the camera gesture event. Inject it at the input boundary
 // after lock to exercise the exit/capture race; no controller function is called.
 await root.locator('.rc-tray').dispatchEvent('rc-model')
 await page.waitForFunction(()=>window.__exitQA.events.includes('end-request'))
 assert.equal(new URL(page.url()).hash,'#work','No navigation while XR end is pending')
 assert.equal(await page.evaluate(()=>window.__exitQA.events.includes('persist-request')),false,'No room persistence before XR end')
 await page.evaluate(()=>window.__exitQA.ending.release())
 await page.waitForFunction(()=>window.__exitQA.events.includes('persist-request'))
 const room=await page.evaluate(()=>window.__exitQA.room)
 assert.ok(room.floors.length>0,'The actual XR room observation is captured')
 assert.equal(new URL(page.url()).hash,'#work','No navigation while room write is pending')
 assert.equal(await page.evaluate(()=>window.__exitQA.events.includes('prepare-request')),false,'No draft preparation before room persistence')
 await page.evaluate(()=>window.__exitQA.saving.release())
 if(fail){
  await page.waitForFunction(()=>window.__exitQA.events.includes('persist-failed'))
  if(studio){
   await page.locator('dialog.rc-preview[open] .rc-warning').waitFor()
   assert.equal(await page.locator('dialog.rc-preview[open]').count(),1,'Failed save restores simulation preview')
  }else await page.getByRole('alert').waitFor()
  assert.equal(new URL(page.url()).hash,'#work','Failure preserves current page')
  const stored=await page.evaluate(()=>window.__exitQA.read())
  assert.equal(stored.length,1);assert.equal(stored[0].features.site.properties.roomDrawing,undefined)
  assert.equal(await page.evaluate(()=>window.__exitQA.events.includes('prepare-request')),false)
  report.checks.push({controller:studio?'StudioPreview':'DirectCamera',name:'Failed room write keeps the current layout and visible error without navigating',pass:true,events:await page.evaluate(()=>window.__exitQA.events)})
 }else{
  await page.waitForFunction(()=>window.__exitQA.events.includes('prepare-request'))
  assert.equal(new URL(page.url()).hash,'#work','Draft preparation is awaited')
  await page.evaluate(()=>window.__exitQA.preparing.release())
  await page.waitForFunction(()=>location.hash==='#models')
  const stored=await page.evaluate(()=>window.__exitQA.read())
  assert.equal(stored.length,1);assert.deepEqual(stored[0].features.site.properties.roomDrawing.floors,room.floors)
  const events=await page.evaluate(()=>window.__exitQA.events)
  for(const [a,b] of [['end-request','end-resolved'],['end-resolved','persist-request'],['persist-request','persist-complete'],['persist-complete','prepare-request'],['prepare-complete','hash:#models']])assert.ok(events.indexOf(a)<events.indexOf(b),a+' precedes '+b)
  report.checks.push({controller:studio?'StudioPreview':'DirectCamera',name:'Model navigation awaits explicit XR exit, actual room write and draft preparation',pass:true,events})
 }
 await page.screenshot({path:join(output,(studio?'studio-':'direct-')+(fail?'room-save-failure.png':'models-after-save.png'))})
 await context.close()
}
try{await pageFor(false);await pageFor(true);await pageFor(false,true);await pageFor(true,true);assert.deepEqual(report.errors,[]);report.pass=true}
catch(e){report.failure=String(e.stack||e)}
finally{clearTimeout(timeout);await browser.close();await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n')}
console.log(JSON.stringify({pass:report.pass,checks:report.checks.length,errors:report.errors,failure:report.failure,report:join(output,'report.json')},null,2))
if(!report.pass)process.exitCode=1
