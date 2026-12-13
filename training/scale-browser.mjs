// A synthetic 2% export error, with an optional local bend that A/B/C cannot see.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { openAdvancedTool } from './settings-navigation.mjs'
import { resumeLayout } from './model-step.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))

function room(error) {
  const text = ['# units: meters']
  for (const [x,z] of [[-2,2.4],[-2,0],[2,0],[2,1.45-error],[1.25,1.45-error],[1.25,2.4]]) {
    for (const y of [0,2.8]) text.push('v '+[x,y,z].map(n => n*1.02).join(' '))
  }
  for (let n=1;n<10;n+=2) text.push('f '+[n,n+2,n+3,n+1].join(' '))
  text.push('f 3 5 7','f 3 7 9','f 3 9 1','f 1 9 11')
  return { name: 'Return.obj', mimeType: 'text/plain', buffer: Buffer.from(text.join('\n')) }
}

const browser = await chromium.launch({ headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE })
try {
  for (const [width,locale,error] of [[390,'en-GB',.03],[1180,'en-US',0],[320,'de-DE',.03]]) {
    const context = await browser.newContext({ locale, viewport:{width,height:860}, reducedMotion:'reduce', serviceWorkers:'block' })
    const page = await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(12000)
    const length = m => String(Number((m / (locale === 'en-US' ? .0254 : .001)).toFixed(6))).replace('.',locale === 'de-DE' ? ',' : '.')
    const button = name=>page.getByRole('button',{name,exact:true})
    const shot = async label=>{
      if (!process.env.RETWIN_SHOTS) return
      await page.screenshot({path:join(process.env.RETWIN_SHOTS,'span-'+width+'-'+label+'.png')})
    }
    await page.goto(new URL('#start',url).href)
    await page.locator('.setup input[type=file][accept*=".obj"]').setInputFiles(room(error))
    await page.locator('.source-check summary').click()
    const fields=page.locator('.source-values input')
    for (const [i,measured] of [4,2.4,Math.hypot(4,2.4)].entries()) await fields.nth(i).fill(length(measured))
    await page.locator('.source-check .source-adjust').click()
    const scale = page.locator('.source-scale')
    await scale.locator('summary').click()
    const reading = scale.locator('.extra-reading')
    const input = reading.locator('input')
    const compare = reading.locator('button[type=submit]')
    await input.fill('0')
    assert.equal(await input.getAttribute('aria-invalid'),'true')
    assert.ok(await compare.isDisabled())
    await input.fill(length(.95))
    assert.equal(await scale.locator('.extra-record').count(),0)
    if (!error) {
      await reading.locator('.sp-link').click()
      assert.equal(await input.inputValue(),'')
      // The second independent span in this fixture is the 750 mm return.
      await input.fill(length(.75))
    }
    await compare.scrollIntoViewIfNeeded()
    await shot('reading')
    await compare.click()
    const record = scale.locator('.extra-record')
    await record.waitFor()
    assert.equal(await record.locator('.sp-notice').count(),error ? 1 : 0)
    assert.equal(await record.locator('.source-map circle').count(),2)
    assert.equal(await record.locator('.source-map text').allTextContents().then(a=>a.join('')),'DE')
    assert.equal(await record.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
    await record.evaluate(el=>el.scrollIntoView({block:'center'}))
    await shot('result')
    if(locale === 'de-DE') {
      assert.match(await record.innerText(),/30 mm/)
      await context.close()
      continue
    }
    if (error) {
      assert.match(await record.innerText(),/differs by 30 mm/)
      await button('Record again').click()
      await input.fill('0')
      assert.equal(await record.locator('.sp-notice').count(),1)
      await input.fill('980')
      await compare.click()
      await button('Choose tape').click()
      // Without WebXR the tape step offers the phone code, not the camera.
      await shot('tape')
      await button('Send to phone').filter({visible:true}).click()
      await page.locator('dialog.phone-handoff[open]').waitFor()
    } else {
      assert.match(await record.innerText(),/agrees within 0.25 in/)
      await button('Send to phone').click()
      await page.locator('dialog.phone-handoff[open]').waitFor()
      assert.equal(await page.locator('dialog.tape-gate[open], .setup .page-1').count(),0)
    }
    const pending=page.waitForEvent('download')
    await button('Download plan').click()
    const doc=JSON.parse(await readFile(await (await pending).path(),'utf8'))
    const scan=doc.features.twin.properties.scans[0], {factor,extra}=scan.sourceScale
    assert.equal(scan.reviewNote,error?'Source measurements disagree. Preview only.':'Scale adjusted from A–B. Preview only.')
    assert.ok(Math.abs(factor - 1/1.02)<1e-6)
    assert.equal(doc.features.checks.properties.entries.length,0)
    const [[x,z],[u,v]]=extra.points
    assert.ok(Math.abs(Math.hypot(x-u,z-v)-extra.measured)<1e-6)
    if(error)assert.deepEqual(scan.sourceScale.previous,[{points:extra.points,measured:.95}])
    const saved=await context.newPage()
    saved.setDefaultTimeout(12000)
    await saved.goto(url.href)
    await resumeLayout(saved)
    await saved.locator('.source-record summary').click()
    const restored=saved.locator('.source-record .extra-record')
    await restored.waitFor()
    assert.equal(await restored.locator('.sp-notice').count(),0)
    if(error){
      const previous=saved.locator('.source-record .source-check summary')
      await previous.click()
      await saved.locator('.source-record .source-check .extra-record .sp-notice').waitFor()
      assert.equal(await saved.locator('.source-record .extra-record .sp-notice').count(),1)
      await previous.click()
      await saved.locator('.source-record .source-check .extra-record').waitFor({state:'detached'})
    }
    assert.equal(await restored.locator('circle').count(),2)
    await openAdvancedTool(saved,'Floor plan')
    await saved.getByRole('button',{name:'Field sheet',exact:true}).click()
    await saved.locator('.fs-page').first().waitFor()
    await saved.emulateMedia({media:'print'})
    const headings = await saved.locator('.fs-page header').allInnerTexts()
    assert.ok(headings.length >= 2 && headings.every(s => s.includes(error ? scan.reviewNote : 'Preview only')))
    assert.equal(await saved.locator('.fs-source-span').count(),error ? 1 : 0)
    if (error) {
      assert.match(await saved.locator('.fs-source-span').innerText(),/D–E.+980 mm.+950 mm.+30 mm/)
      for (const name of ['D','E']) assert.equal(await saved.locator('.fs-page figure').getByText(name,{exact:true}).count(),1)
    }
    if (process.env.RETWIN_SHOTS) await saved.pdf({path:join(process.env.RETWIN_SHOTS,'span-'+width+'.pdf'),preferCSSPageSize:true})
    assert.deepEqual(errors,[])
    await context.close()
  }
  console.log('Passed adjusted sources in mm and inches, a withheld 30 mm miss, blind entry, remeasurement, phone plans and reopened records')
} finally { await browser.close() }
