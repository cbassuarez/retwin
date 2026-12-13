// Run against a local Vite production preview. Playwright is an optional QA
// dependency. Browser profiles, downloads and screenshots stay in a temp dir.
import { build } from 'esbuild'
import { checkGrid } from './grid-browser.mjs'
import { openAdvancedTool } from './settings-navigation.mjs'
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const output = mkdtempSync(join(tmpdir(), 'retwin-ui-'))
console.log('Test files', output)

const fixture = join(output, 'room.cjs')
await build({ entryPoints: ['training/floor-fixture.ts'], outfile: fixture, bundle: true, platform: 'node' })
const { K, map, pixels } = require(fixture)
const bridge = runInNewContext(readFileSync('native/shared/generated/registration.js', 'utf8') + '\nRetwinRegistration')
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader'] })
const errors = []
let page
async function open(width, height, locale = 'en-US') {
  const p = await browser.newPage({
    locale,
    viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce'
  })
  p.on('pageerror', err => errors.push(err.message))
  p.setDefaultTimeout(45000)
  return p
}
const click = name => page.getByRole('button', {name, exact: true}).first().click()
const read = file => page.locator('input[type=file]').first().setInputFiles(file)
const text = label => page.getByText(label, {exact: true}).first()
async function screen(name) {
  await page.screenshot({ path: join(output, name + '.png') })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow on ' + name)
}
async function download(button, prefix = '') {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
  const path = join(output, prefix + file.suggestedFilename())
  await file.saveAs(path)
  return path
}

async function sendToPhone(prefix = '', fromTape = false) {
  await click('Send to phone')
  const handoff = page.locator('dialog.phone-handoff[open]')
  await handoff.waitFor()
  assert.equal(await page.locator('dialog.tape-gate[open]').count(),0)
  assert.equal(await page.locator('.setup .page-1').count(),fromTape ? 1 : 0)
  assert.equal(await page.getByRole('button', {name:'Show QR code', exact:true}).count(),0)
  return download(handoff.getByRole('button', {name:'Download plan', exact:true}), prefix)
}

try {
  await checkGrid(browser)
  // Camera handoff without drawing or intermediate placement dialogs.
  // Only the OS capability check is simulated. No camera access is needed.
  for(const platform of ['webxr','quicklook','simulation']){
    page=await open(390,844)
    await page.addInitScript(platform=>{
      if(platform==='quicklook'){
        const supported=DOMTokenList.prototype.supports
        DOMTokenList.prototype.supports=function(token){return token==='ar'||supported.call(this,token)}
      }else if(platform==='simulation') Object.defineProperty(navigator,'xr',{value:undefined})
      else Object.defineProperty(navigator,'xr',{value:{
        isSessionSupported:async()=>true,
        requestSession:async()=>{
          document.body.dataset.userGesture=String(navigator.userActivation.isActive)
          throw new DOMException('Denied','NotAllowedError')
        }
      }})
    },platform)
    await page.goto(url+'#start')
    await page.getByText(/GLB, glTF, OBJ/).waitFor()
    await click('Try an example')
    await page.locator('.page-1 .tape-stock-picker').waitFor()
    const action = {webxr:'Open camera', quicklook:'Send to phone', simulation:'Preview placement'}
    const launch=page.getByRole('button',{name:action[platform],exact:true})
    await launch.waitFor()
    assert.equal(await page.locator('.desk,.rg,.sp-choices,input[type=number]:visible').count(),0)
    assert.equal(await page.getByRole('button',{name:'Place in room'}).count(),0)
    await screen('camera-'+platform)
    if(platform==='webxr'){
      await launch.click()
      await page.getByText(/AR could not start/).waitFor()
      assert.equal(await page.locator('body').getAttribute('data-user-gesture'),'true')
      const fallback=await sendToPhone('denied-', true)
      await click('Close')
      assert.equal(JSON.parse(readFileSync(fallback,'utf8')).attributes.handoff.kind,'plan')
      assert.equal(await page.locator('a[rel=ar], dialog, .desk').count(),0)
      await click('Back')
      await page.getByRole('button',{name:'Choose tape',exact:true}).waitFor()
      await click('Open workspace')
      await page.locator('.sp-work').waitFor()
      assert.equal(await page.locator('.rg,.desk').count(),0)
    }else if(platform==='simulation'){
      await launch.click()
      const sim = page.locator('dialog.rc-preview .rc-sim[data-source="gaussian"]')
      await sim.locator('.rc-tray:enabled').tap()
      await sim.and(page.locator('[data-tray="false"]')).waitFor()
      await sim.locator('.rc-accept:enabled').waitFor()
      assert.equal(await sim.locator('.rc-accept').innerText(),'Lock position')
      await screen('exhibit-on-grid')
      await sim.locator('.rc-exit').tap()
      await launch.waitFor()
    }else{
      assert.equal(await page.locator('a[rel=ar]').count(),0)
      const fieldFile=await sendToPhone('field-', true)
      await click('Close')
      assert.equal(JSON.parse(readFileSync(fieldFile,'utf8')).attributes.handoff.kind,'plan')
      assert.equal(await page.locator('dialog, .desk').count(),0)
      await text('Advanced · Unlocked preview').click()
      const quick=page.getByRole('link',{name:'Quick Look preview',exact:true})
      await quick.waitFor()
      assert.match(await quick.getAttribute('href'),/^blob:.*#allowsContentScaling=0$/)
      const size=()=>quick.evaluate(async a=>(await (await fetch(a.href)).blob()).size)
      const model=await size()
      const previous=await quick.getAttribute('href')
      await click('Tape only')
      await page.getByRole('button',{name:'Include grid',exact:true}).waitFor()
      assert.notEqual(await quick.getAttribute('href'),previous)
      assert.ok(await size()<model)
      await text('Advanced · Unlocked preview').click()
      await quick.waitFor({state:'detached'})
    }
    await page.close()
  }
  console.log('Passed direct camera entry, permission denial, saved workspace and Quick Look export')
  const desk = page = await open(1350, 850)
  // Use the five-wall About plan for the reference survey below.
  await page.goto(new URL('?example=room#start', url).href)
  await page.locator('.sp-model').waitFor()
  assert.equal(await page.locator('.sp-choices').count(),0)
  assert.equal(await page.locator('input[type=number]:visible').count(),0)
  const directPlan = await sendToPhone('direct-')
  await click('Close')
  await page.locator('.page-2 .sp-model').waitFor()
  assert.equal(await page.locator('dialog, .desk').count(),0)
  const direct=JSON.parse(readFileSync(directPlan,'utf8'))
  assert.equal(direct.attributes.handoff.kind,'plan')
  assert.ok(direct.features.twin.properties.scans.every(s=>s.blobs.length===0))
  await click('Open workspace')
  await page.waitForSelector('.sp-work')
  await click('Settings')
  const settings = page.locator('.settings-page')
  await settings.getByRole('heading',{name:'Advanced',exact:true}).waitFor()
  assert.equal(await page.locator('dialog[open]').count(),0)
  const unitChoice = name => settings.getByRole('radio',{name,exact:true})
  await unitChoice('in').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await unitChoice('mm').getAttribute('aria-checked'),'true')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await unitChoice('in').getAttribute('aria-checked'),'true')
  await page.keyboard.press('Escape')
  await settings.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Settings')
  await openAdvancedTool(page, 'Floor plan')
  await page.waitForSelector('.desk')
  // Changing measurement units must never switch the language of a printed plan.
  const drawingUnits = page.getByRole('group', {name: 'Drawing units'})
  assert.equal(await drawingUnits.getByText('in', {exact:true}).getAttribute('aria-pressed'), 'true')
  for (const [unit, name] of [['mm', 'millimeters'], ['in', 'inches']]) {
    await drawingUnits.getByText(unit, {exact:true}).click()
    await click('Field sheet')
    const sheet = await page.locator('.field-sheet').innerText()
    assert.match(sheet, /\bcenter\b/i)
    assert.ok(sheet.toLowerCase().includes(name))
    assert.doesNotMatch(sheet, /\b(?:centre\w*|millimetres|colours?|grey)\b/i)
    await click('Close')
  }
  await screen('desk')
  const plan = await sendToPhone()

  const units = JSON.parse(readFileSync(plan, 'utf8')).attributes.units
  assert.equal(units, 'in')
  assert.equal(JSON.parse(readFileSync(plan,'utf8')).attributes.handoff.planId, direct.attributes.handoff.planId)
  const fromMm = mm => String(units === 'in' ? mm / 25.4 : mm)
  // The imported inch plan keeps its units on a phone with metric defaults.
  page = await open(390, 844, 'en-GB')
  await page.goto(url.href)
  await read(plan)
  await page.locator('.sp-work .sp-direct').waitFor()
  assert.equal(await page.locator('.rg, .desk, input[type=number]:visible').count(),0)
  await openAdvancedTool(page, 'Placement tools')
  await page.locator('.rg').waitFor()
  assert.equal(await page.locator('.rg-plan:visible').count(),0)
  await text('Advanced · Measure by hand').click()
  await text('Mark the floor').waitFor()
  await click('Switch to millimetres')
  await click('Switch to inches')
  assert.equal(await page.getByRole('button', {name:'Print tags'}).count(), 0)
  assert.equal(await page.locator('.rg-reach dd').count(), 2)
  await click('Next point')
  await click('Previous point')
  await screen('no-printer')
  await text('Advanced · Printed tags').click()
  await click('Survey with floor tags')
  await click('Enter measured positions')
  const rows = page.locator('.room-scroll details .room-row')
  const numbers = [27, 34, 48, 55]
  for (const [index, x, z] of [[0, 0, 0], [1, 1200, 0], [2, 0, 900], [3, 1200, 900]]) {
    const fields = rows.nth(index).locator('input')
    await fields.nth(0).fill(String(numbers[index]))
    if (!index) continue
    await fields.nth(1).fill(fromMm(x))
    await fields.nth(2).fill(fromMm(z))
  }
  const span = page.getByPlaceholder('Measure independently')
  await span.fill(fromMm(1510))
  await page.getByText(/longest span/).waitFor()
  assert(await page.getByRole('button', {name: 'Confirm placement'}).isDisabled())
  await span.fill(fromMm(1500))
  await page.locator('.room-accept input').check()
  await screen('confirm')
  // Fail the first placement write in this disposable profile. A retry must
  // retain all the entered measurements and survive an immediate reload.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value?.features?.site?.properties?.floorMap) {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return put.call(this, value, ...args)
    }
  })
  await click('Confirm placement')
  await page.locator('.room-page').getByText(/no more storage/).waitFor()
  assert.equal(await span.inputValue(), fromMm(1500))
  await click('Confirm placement')
  await page.waitForSelector('.room-page', {state: 'hidden'})
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.context().setOffline(true)
  await page.reload()
  await click('Edit placement')
  assert.equal(await rows.first().locator('input').first().inputValue(), '27')
  await page.locator('.room-page header button').click()
  await page.locator('.app-session').click()
  const report = await download(page.getByRole('button', {name: 'Return field report'}))
  const site = JSON.parse(readFileSync(report, 'utf8')).features.site.properties
  assert(Math.abs(site.floorMap.baseline - 1.5) < 1e-9)
  assert.deepEqual(site.floorMap.marks.map(m => m.id), numbers)
  await page.close()

  page = desk
  await page.goto(url + '#home')
  await read(report)
  await text('Open local plan').waitFor()
  await screen('return')
  await click('Open local plan')
  await page.waitForSelector('.sp-work')
  await page.goto(url + '#about')
  await page.getByText('Proposed terms').click()
  await screen('about')
  console.log('Passed manual placement, offline reload and return to the original plan')

  // Exercise the actual native JS asset against the browser export, including
  // the field sheet. This tests interchange, not the device AR frameworks.
  const raw = readFileSync(plan, 'utf8')
  const binding = bridge.planBinding(raw)
  assert(binding)
  const lane = JSON.parse(bridge.nativeLanes(raw)).find(l => l.plane === 'floor')
  for (const platform of ['ios', 'android']) {
    const placement = { platform, x: 1, z: 0, angle: 0.2, floorY: -1, method: 'manual',
      count: 0, marks: [{lineId: lane.id, index: 0, missMm: 7.2}] }
    const body = bridge.nativeReport(raw, JSON.stringify(placement), binding)
    assert(body)
    await page.goto(url + '#home')
    await read({name: platform + '.report.retwin.json', mimeType: 'application/json', buffer: Buffer.from(body)})
    await text(units === 'in' ? '0.283 in' : '7.2 mm').waitFor()
    assert(await page.getByText(/carry no accuracy grade/).count())
    await click('Field sheet')
    await text('Ungraded').waitFor()
    const printed = page.locator('.fs-page')
    assert(await printed.count() >= 3)
    for (const sheet of await printed.all()) {
      assert.match(await sheet.locator('header').innerText(), /STOP/i)
      assert.match(await sheet.locator('footer').innerText(), /Plan .+Rev .+Job /i)
    }
    await screen(platform + '-sheet')
    await page.pdf({ path: join(output, platform + '-sheet.pdf'), preferCSSPageSize: true })
    await click('Close')
    await click('Open local plan')
    await page.waitForSelector('.sp-work')
  }
  console.log('Passed both native report formats and ungraded print sheets')

  // Give the camera trial a corrected source. The room survey can align
  // the tape, but it cannot verify the original room or clear this notice.
  page = desk
  await page.goto(new URL('?example=room#start', url).href)
  await page.locator('.source-check summary').click()
  for (const [i, length] of [4000, 2400, Math.hypot(4000, 2400)].entries()) {
    await page.locator('.source-check input').nth(i).fill(fromMm(length*1.02))
  }
  await click('Adjust scale using A–B')
  const caution = 'Scale adjusted from A–B. Preview only.'
  await text(caution).waitFor()
  const cameraPlan = await sendToPhone('corrected-')

  // The real detector and media pipeline see successive image frames only.
  page = await open(390, 844)
  await page.goto(url.href)
  const installCamera = async () => page.evaluate(({width, height}) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    let data
    window.setImage = encoded => {
      data = new ImageData(new Uint8ClampedArray(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))), width, height)
      ctx.putImageData(data, 0, 0)
    }
    window.resume = () => { window.loop = setInterval(() => { if (data) ctx.putImageData(data, 0, 0) }, 80) }
    window.resume()
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(16)
  }, {width: K.width, height: K.height})
  await installCamera()
  const render = async x => {
    await page.evaluate(data => window.setImage(data), Buffer.from(pixels(x)).toString('base64'))
    await page.waitForTimeout(300)
  }
  await read(cameraPlan)
  await page.locator('.sp-panel').getByText(caution).waitFor()
  await page.locator('.sp-work .sp-direct').waitFor()
  assert.equal(await page.locator('.rg, .desk, input[type=number]:visible').count(),0)
  await openAdvancedTool(page, 'Placement tools')
  await page.locator('.rg').waitFor()
  await text('Advanced · Printed tags').click()
  await click('Survey with floor tags')
  await render(-.35)
  await click('Scan floor')
  await page.locator('.room-page video').waitFor()
  await page.evaluate(() => clearInterval(window.loop))
  await page.waitForTimeout(750)
  await click('Take view 1 of 3')
  await text('Wait for a fresh camera image.').waitFor()
  await page.evaluate(() => window.resume())
  for (const [index, x] of [-.35, 0, .36].entries()) {
    await render(x)
    await click('Take view ' + (index + 1) + ' of 3')
  }
  await page.getByPlaceholder('Measure independently').fill(fromMm(map.baseline * 1000))
  await page.locator('.room-accept input').check()
  await screen('captured-map')
  await click('Confirm placement')
  await click('Start camera')
  await text('Tracking · Uncalibrated').waitFor()
  assert.ok((await page.locator('.status-hint').innerText()).includes(caution))
  await screen('live')
  await page.evaluate(() => clearInterval(window.loop))
  await text('Alignment lost').waitFor()
  assert.equal(await text('Tracking · Uncalibrated').count(), 0)
  const checkPanel = page.getByRole('button', {name: /Step .*Check the tape lines/}).first()
  await checkPanel.click()
  const capture = page.getByRole('button', {name: 'Capture point', exact: true})
  await capture.waitFor()
  await page.locator('.step-check').getByText(caution).waitFor()
  assert(await capture.isDisabled())
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.resume())
  await text('Tracking · Uncalibrated').waitFor()
  await checkPanel.click()
  await capture.click()
  await page.getByLabel('Measured distance from the line').fill(fromMm(3.175))
  assert(await page.getByRole('button', {name: 'Record check'}).isDisabled())
  await page.getByRole('checkbox', {name:/independent mark established/}).check()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value?.features?.checks?.properties?.entries?.length) {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Quota exceeded','QuotaExceededError')
      }
      return put.call(this,value,...args)
    }
  })
  await click('Record check')
  await page.locator('.step-check').getByText(/no more storage/).first().waitFor()
  assert.equal(await page.getByLabel('Measured distance from the line').inputValue(),fromMm(3.175))
  await click('Record check')
  await capture.waitFor()
  await page.reload()
  await page.locator('.app-session').click()
  const checked = await download(page.getByRole('button', {name: 'Return field report'}), 'Simulated_camera_')
  const recorded = JSON.parse(readFileSync(checked, 'utf8')).features
  assert.equal(recorded.twin.properties.scans[0].reviewNote, caution)
  assert.ok(Math.abs(recorded.twin.properties.scans[0].sourceScale.factor - 1.02) < 1e-6)
  assert.equal(recorded.checks.properties.entries.length, 1)
  assert(Math.abs(recorded.checks.properties.entries[0].measured - .003175) < 1e-9)
  assert.equal(recorded.site.properties.floorMap.survey.views, 3)
  assert.equal(recorded.checks.properties.entries[0].independent,true)

  // A large miss inside a broad prediction must withdraw guidance. Capture
  // a fresh view after the reload and keep the first report for comparison.
  await page.keyboard.press('Escape')
  await installCamera()
  await render(.36)
  await click('Open field view')
  await text('Tracking · Uncalibrated').waitFor()
  await checkPanel.click()
  await capture.click()
  await page.getByLabel('Measured distance from the line').fill(fromMm(8))
  await page.getByRole('checkbox', {name:/independent mark established/}).check()
  await click('Record check')
  await text('Field checks failed').waitFor()
  assert(await capture.isDisabled())
  await screen('failed-check')
  await page.keyboard.press('Escape')
  await text('Stop · Review setup').waitFor()
  await page.reload()
  await text('Stop. Check the measurements and correct the setup before taping.').waitFor()
  await page.getByRole('button',{name:'Review checks'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Place in room'}).count(),0)
  await page.locator('.app-session').click()
  const failed = await download(page.getByRole('button', {name: 'Return field report'}), 'Over_limit_')
  const failures = JSON.parse(readFileSync(failed,'utf8')).features.checks.properties.entries
  assert.equal(failures.length,2)
  assert(Math.abs(failures[1].measured - .008) < 1e-9)
  await page.getByText('Send a new plan without checks').click()
  assert.equal(await page.getByRole('button',{name:'Send to phone',exact:true}).count(),0)
  page = desk
  await page.goto(url + '#home')
  await read(checked)
  await text('3 views · Registration model v1').waitFor()
  await text(caution).waitFor()
  await text('Incomplete').waitFor()
  await screen('checked-report')
  await page.goto(url + '#home')
  await read(failed)
  await text('Failed').waitFor()
  await page.getByText(/Measurements over the physical limit/).waitFor()
  await screen('failed-report')
  console.log('Passed over-limit stop, reload, blocked fresh handoff and failed return')
  console.log('Passed synthetic camera capture, lock, stale check refusal, recovery and saved measurement')
  assert.deepEqual(errors, [])
} catch (err) {
  if (page && !page.isClosed()) await page.screenshot({path: join(output, 'failure.png')})
  console.error(errors)
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(-820))
  throw err
} finally {
  await browser.close()
}
