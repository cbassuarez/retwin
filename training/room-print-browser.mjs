// Run against a loopback build. Use a fresh database and a synthetic observation.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build } from 'esbuild'
import { resumeLayout } from './model-step.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
const { outputFiles } = await build({
  stdin:{ resolveDir:process.cwd(),contents:`
    import {newSession,store,parseSession} from './src/lib/session'
    import {recordRoom} from './src/lib/roomDrawing'
    import {t} from './src/i18n'
    export async function sample(units) {
      const s = newSession('wall','West gallery · Sample room')
      s.attributes.notes='Illustrative room and guides only. No site measurements were taken.'
      s.attributes.units=units
      const y = -s.features.site.properties.floorToCenter
      const runs = [[[-1.8,.6],[-1.8,3.5],[1.1,3.5]],[[1.1,3.5],[1.1,2.4],[2.6,2.4]],
        [[2.6,2.4],[2.6,.6],[1.4,.6]], [[.4,.6],[-1.8,.6]], [[-.8,1.5],[.1,1.5],[.1,2.5],[-.8,2.5],[-.8,1.5]]]
      s.features.layout.properties.lines = runs.map((path,i)=>({id:'run'+i,plane:'floor',label:'Run '+(i+1),
        source:'manual',pts:path.map(([x,z])=>[x,y,z])}))
      recordRoom(s,{floors:[
        [[-2.9,-.55],[3.6,-.55],[3.6,2.9],[1.8,2.9],[1.8,4.3],[-2.9,4.3]],
        [[2.1,3.2],[3.2,3.2],[3.2,4.1],[2.1,4.1]]],
        walls:[[[-2.9,-.55],[-2.9,4.3]],[[-2.9,4.3],[1.8,4.3]],[[-2.9,-.55],[.1,-.55]],
        [[1.3,-.55],[3.6,-.55]],[[3.6,-.55],[3.6,2.9]]]})
      await store.saveSession(parseSession(JSON.stringify(s)))
      return [t('Settings'), t('Approximate coverage'), Object.fromEntries(['Resume layout','Choose tape','Close'].map(k=>[k,t(k)]))]
    }
  `},write:false,bundle:true,format:'iife',globalName:'fixture',
})
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE,headless:true})
try {
  for(const locale of ['en-US','de-DE','fr-FR','es-ES','pt-BR','ja-JP']){
    const page = await browser.newPage({locale,reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1150,height:850}})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(new URL('?lang='+locale,url).href)
    await page.addScriptTag({content:outputFiles[0].text})
    const [settings,legend,words]=await page.evaluate(units=>fixture.sample(units),locale==='en-US'?'in':'mm')
    // The printed sheet is a Pro floor plan tool. This test checks the print, not the switch.
    await page.evaluate(()=>localStorage.setItem('retwin.floorPlanTools','on'))
    await page.reload()
    await resumeLayout(page,key=>words[key])
    await page.locator('.sp-work, .desk-paper').first().waitFor()
    if(await page.locator('.sp-work').count()){
      await page.getByRole('button',{name:settings,exact:true}).click()
      await page.locator('.settings-tools button').first().click()
    }
    await page.locator('.desk-paper').click()
    await page.locator('.fs-room-key').waitFor()
    assert.equal(await page.locator('.fs-floor').count(),2)
    assert.equal(await page.locator('.fs-observed-wall').count(),5)
    assert.equal(await page.locator('.fs-wall svg').count(),0)
    assert.ok((await page.locator('.fs-room-key').innerText()).includes(legend))
    assert.equal(await page.locator('.fs-page').count(),2)
    await page.evaluate(()=>document.fonts.ready)
    await page.setViewportSize({width:320,height:568})
    assert.ok(await page.locator('.fs-page').evaluateAll(pages=>pages.every(p=>p.scrollWidth<=p.clientWidth+1)),locale)
    await page.setViewportSize({width:1150,height:850})
    for(const size of ['Letter','A4']){
      await page.locator('.paper-size').selectOption(size)
      await page.emulateMedia({media:'print'})
      const overflow=await page.locator('.fs-page').evaluateAll(pages=>pages.map(p=>p.scrollWidth-p.clientWidth))
      assert.ok(overflow.every(x=>x<=1),locale+JSON.stringify(overflow))
      const dir=process.env.RETWIN_SHOTS
      const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,path:dir?join(dir,locale+'-'+size+'.pdf'):undefined})
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)??[]).length,2,locale+' '+size)
      await page.emulateMedia({media:'screen'})
    }
    assert.deepEqual(errors,[])
    await page.close()
    console.log(locale,'passed narrow preview, Letter and A4')
  }
} finally {await browser.close()}
