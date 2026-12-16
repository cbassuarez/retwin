// Bounded real-UI navigation proof against a local production preview.
// Synthetic layouts are built with source constructors and seeded into a fresh
// browser database. Standalone/native markers cover shared page behavior only;
// this does not assert physical installation, ARKit or device tracking results.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { resumeLayout } from './model-step.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname), 'Use a local production preview')
const out = process.env.RETWIN_SHOTS ? resolve(process.env.RETWIN_SHOTS) : await mkdtemp(join(tmpdir(),'retwin-model-library-'))
await mkdir(out,{recursive:true})
const fixture = join(out,'models.cjs')
await build({
  stdin:{resolveDir:process.cwd(), contents:`
    import { newSession, parseSession } from './src/lib/session'
    import { profileById } from './src/lib/profiles'
    import { profileLines } from './src/lib/layout'
    export { exampleRoomObj } from './src/lib/exampleRoom'
    export const layouts = ['Library alpha','Library beta'].map((name,i)=>{
      const s = newSession('wall',name)
      s.thingId = s.policyId = 'retwin:model-library-'+i
      s.attributes.createdAt = s.attributes.updatedAt = '2026-12-15T12:0'+i+':00.000Z'
      s.features.layout.properties.lines = profileLines(profileById('wall'))
      return parseSession(JSON.stringify(s))
    })
  `},
  outfile:fixture,bundle:true,format:'cjs',platform:'node',logLevel:'silent',
})
const { layouts, exampleRoomObj } = require(fixture)
const report = {pass:false,limits:'Browser navigation with emulated standalone/native markers. No physical/native AR acceptance.',checks:[],errors:[],writes:[],cameras:[],screens:[]}
const browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
let activePage
let activeMode
const modes = [
  {name:'desktop',width:1360},
  {name:'android-browser',width:390},
  {name:'iphone-browser',width:390,iphone:true},
  {name:'installed-phone',width:390,standalone:true},
  {name:'iphone-app',width:390,iphone:true,shell:true,clip:false},
  {name:'iphone-clip',width:390,iphone:true,shell:true,clip:true},
].filter(mode=>!process.env.RETWIN_MODEL_MODE || mode.name===process.env.RETWIN_MODEL_MODE)
report.modes=modes.map(mode=>mode.name)
const button = (root,name)=>root.getByRole('button',{name,exact:true})
const check = (mode,label,detail={})=>report.checks.push({mode:mode.name,label,...detail})
async function shot(page,mode,label) {
  const path=join(out,mode.name+'-'+label+'.png')
  await page.screenshot({path,animations:'disabled'})
  report.screens.push(path)
}
async function seed(page) {
  await page.evaluate(rows=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('retwin',1)
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('things','readwrite')
      rows.forEach(row=>tx.objectStore('things').put(row))
      tx.onerror=()=>reject(tx.error)
      tx.oncomplete=()=>{db.close();resolve()}
    }
  }),layouts)
}
async function expectLibrary(page) {
  const library=page.locator('.installed-home')
  await library.waitFor()
  assert.equal(await page.locator('.model-gate,.rc-models,.rc-model-upload').count(),0,'The redundant model chooser is absent')
  assert.equal(await page.locator('[role=dialog][aria-label="Change model"]').count(),0)
  return library
}
async function selected(page,name) {
  await page.waitForURL('**/#work')
  assert.equal(await page.locator('.app-session').innerText(),name)
  const tape=page.locator('dialog.tape-gate[open]')
  await tape.waitFor()
  assert.equal(await tape.getByRole('heading',{name:'Match your tape.',exact:true}).count(),1)
  await button(tape,'Close').click()
  await tape.waitFor({state:'detached'})
}
try {
  for (const mode of modes) {
    const context=await browser.newContext({viewport:{width:mode.width,height:864},hasTouch:mode.width<500,isMobile:mode.width<500,locale:'en-US',reducedMotion:'reduce',serviceWorkers:'block',
      ...(mode.iphone ? {userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'} : {}),
    })
    await context.exposeBinding('__modelCamera',(_source,kind)=>report.cameras.push(mode.name+': '+kind))
    await context.addInitScript(({standalone,shell,clip})=>{
      if(standalone)Object.defineProperty(navigator,'standalone',{get:()=>true})
      if(shell)window.__retwinNative=Object.freeze({xr:false,clip,version:1,depth:false,store:false})
      Object.defineProperty(navigator,'xr',{value:undefined,configurable:true})
      if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=async()=>{
        window.__modelCamera('getUserMedia')
        throw new DOMException('No camera access in navigation proof','NotAllowedError')
      }
    },mode)
    await context.route('**/*',route=>{
      const request=route.request()
      if(!['GET','HEAD'].includes(request.method())) {
        report.writes.push(mode.name+': '+request.method()+' '+new URL(request.url()).pathname)
        return route.abort()
      }
      return route.continue()
    })
    const page=await context.newPage();activePage=page;activeMode=mode;page.setDefaultTimeout(15000)
    page.on('pageerror',error=>report.errors.push(mode.name+': '+error.message))
    await page.goto(new URL('#models',url).href)
    let library=await expectLibrary(page)
    await library.getByRole('heading',{name:'Your layouts',exact:true}).waitFor()
    await shot(page,mode,'empty')
    await library.getByRole('link',{name:'New layout',exact:true}).click()
    await page.locator('.setup h1').waitFor()
    assert.equal(await page.locator('.setup h1').innerText(),'Bring in a scan.')
    await page.goBack()
    await expectLibrary(page)
    check(mode,'Empty model page uses the existing phone layout and New layout returns with browser Back')

    await seed(page)
    await page.goto(new URL('#home',url).href)
    await page.reload()
    if(!await page.locator('.installed-home').isVisible()) {
      const resume=page.getByRole('link',{name:'Resume layout',exact:true})
      await resume.waitFor()
      assert.equal(await resume.getAttribute('href'),'#models')
      await resume.click()
    }
    library=await expectLibrary(page)
    await library.getByRole('heading',{name:'Library beta',exact:true}).waitFor()
    await shot(page,mode,'saved')
    await button(library,'Resume layout').click()
    await selected(page,'Library beta')
    check(mode,'Home resumes through the canonical model page and preserves the selected saved layout')

    await page.goBack()
    library=await expectLibrary(page)
    await library.locator('.layout-list button').filter({hasText:'Library alpha'}).click()
    await selected(page,'Library alpha')
    check(mode,'Browser Back returns to models and another saved layout opens at its tape picker')

    await page.goto(new URL('#home',url).href)
    await resumeLayout(page)
    assert.equal(await page.locator('.app-session').innerText(),'Library beta')
    assert.equal(await page.locator('dialog.tape-gate[open],.model-gate').count(),0)
    check(mode,'The shared resume helper follows the library route and reaches review without an obsolete chooser')

    await page.goto(new URL('#models',url).href)
    library=await expectLibrary(page)
    await library.getByRole('link',{name:'New layout',exact:true}).click()
    await page.locator('.setup input[type=file][accept*=".obj"]').setInputFiles({name:'Library upload.obj',mimeType:'text/plain',buffer:Buffer.from(exampleRoomObj())})
    await page.locator('.setup .page-1,.setup .page-2').first().waitFor()
    check(mode,'New layout opens the actual 3D importer and accepts a local procedural model')

    // Safari delegates its camera to the App Clip. The shared native-shell
    // camera route is covered below with the actual shell marker instead.
    if(mode.iphone && !mode.shell) {
      check(mode,'Safari library and upload routes pass; camera delegation remains an App Clip capability')
      await context.close()
      continue
    }
    // A fresh setup ensures the example opens with its actual model controls.
    await page.goto(new URL('#start',url).href)
    await page.reload()
    await button(page,'Try an example').click()
    const sim=page.locator('dialog.rc-preview .rc-sim')
    if(mode.width>760)await sim.waitFor()
    else await button(page,'Preview placement').click()
    await sim.locator('.rc-tray:enabled').click()
    await sim.locator('.rc-accept:enabled').waitFor()
    if(mode.name!=='desktop') {
      await sim.locator('.rc-accept').click()
      await sim.and(page.locator('[data-fixed="true"]')).waitFor()
    }
    const change=sim.getByRole('button',{name:'Change model',exact:true})
    await change.waitFor()
    if(mode.name==='desktop') {await change.focus();await change.press('Enter')}
    else await change.click()
    await page.waitForURL('**/#models')
    await sim.waitFor({state:'detached'})
    library=await expectLibrary(page)
    await library.getByText('Example exhibit',{exact:true}).first().waitFor()
    const kept=await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('retwin',1)
      request.onerror=()=>reject(request.error)
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction(['things','blobs'],'readonly')
        const things=tx.objectStore('things').getAll(),keys=tx.objectStore('blobs').getAllKeys()
        tx.onerror=()=>reject(tx.error)
        tx.oncomplete=()=>{
          const result=things.result.filter(s=>s.attributes.name==='Example exhibit').map(s=>{
            const scans=s.features.twin.properties.scans,refs=scans.flatMap(scan=>scan.blobs)
            return {id:s.thingId,scans:scans.length,blobCount:refs.length,allBlobsPresent:refs.every(ref=>keys.result.includes(ref.id))}
          })
          db.close();resolve(result)
        }
      }
    }))
    assert.ok(kept.length && kept.every(s=>s.scans>0 && s.blobCount>0 && s.allBlobsPresent),'The previously unsaved setup and source blobs are saved in the library')
    await shot(page,mode,'camera-return')
    check(mode,'Placed model tile exits the camera and opens the same full model page without a chooser',{activation:mode.name==='desktop'?'keyboard Enter before lock':'pointer after lock',savedSetup:kept})
    await context.close()
  }
  assert.deepEqual(report.errors,[])
  assert.deepEqual(report.writes,[])
  assert.deepEqual(report.cameras,[])
  report.pass=true
} catch(error) {
  report.failure=String(error.stack||error)
  if(activePage&&!activePage.isClosed()) {
    report.failedCamera=await activePage.locator('.rc-sim').evaluate(root=>({attrs:Object.fromEntries([...root.attributes].map(a=>[a.name,a.value])),tray:[...root.querySelectorAll('.rc-tray')].map(b=>({label:b.getAttribute('aria-label'),hidden:b.hidden,display:getComputedStyle(b).display,visibility:getComputedStyle(b).visibility,rect:b.getBoundingClientRect().toJSON()}))})).catch(()=>undefined)
    await shot(activePage,activeMode,'failure').catch(()=>{})
  }
}
finally {
  await browser.close()
  await writeFile(join(out,'model-library-browser.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify({pass:report.pass,checks:report.checks.length,errors:report.errors,writes:report.writes,cameras:report.cameras,failure:report.failure,output:out},null,2))
if(!report.pass)process.exitCode=1
