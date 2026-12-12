// Run against a local Vite production preview. Playwright is an optional QA
// dependency. Browser profiles, downloads and screenshots stay in a temp dir.
import { build } from 'esbuild'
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
async function open(width, height) {
  const p = await browser.newPage({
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

try {
  const desk = page = await open(1350, 850)
  await page.goto(url + '#start')
  await click('Try an example')
  await click('Review plan')
  const consent = page.locator('.setup-warning input')
  if (await consent.count()) await consent.check()
  await click('Save and open')
  await page.waitForSelector('.desk')
  await screen('desk')
  await click('Send plan')
  const plan = await download(page.getByRole('dialog').getByRole('button', { name: 'Send plan', exact: true }))

  const units = JSON.parse(readFileSync(plan, 'utf8')).attributes.units
  const fromMm = mm => String(units === 'in' ? mm / 25.4 : mm)
  page = await open(390, 844)
  await page.goto(url.href)
  await read(plan)
  await click('Place in room')
  await text('Mark the floor').waitFor()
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
  await page.locator('.room-dialog').getByText(/no more storage/).waitFor()
  assert.equal(await span.inputValue(), fromMm(1500))
  await click('Confirm placement')
  await page.waitForSelector('.room-dialog', {state: 'hidden'})
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.context().setOffline(true)
  await page.reload()
  await click('Edit placement')
  assert.equal(await rows.first().locator('input').first().inputValue(), '27')
  await page.locator('.room-dialog button[aria-label=Close]').click()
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
  await page.waitForSelector('.desk')
  await page.goto(url + '#about')
  await page.getByText('Proposed Field terms').click()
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
    await page.waitForSelector('.desk')
  }
  console.log('Passed both native report formats and ungraded print sheets')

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
  await read(plan)
  await click('Place in room')
  await text('Advanced · Printed tags').click()
  await click('Survey with floor tags')
  await render(-.35)
  await click('Scan floor')
  await page.locator('.room-dialog video').waitFor()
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
  await screen('live')
  await page.evaluate(() => clearInterval(window.loop))
  await text('Alignment lost').waitFor()
  assert.equal(await text('Tracking · Uncalibrated').count(), 0)
  const checkPanel = page.getByRole('button', {name: /Step .*Check the tape lines/}).first()
  await checkPanel.click()
  const capture = page.getByRole('button', {name: 'Capture point', exact: true})
  await capture.waitFor()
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
  await page.getByRole('dialog').getByText(/no more storage/).first().waitFor()
  assert.equal(await page.getByLabel('Measured distance from the line').inputValue(),fromMm(3.175))
  await click('Record check')
  await capture.waitFor()
  await page.reload()
  await page.locator('.app-session').click()
  const checked = await download(page.getByRole('button', {name: 'Return field report'}), 'Simulated_camera_')
  const recorded = JSON.parse(readFileSync(checked, 'utf8')).features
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
  assert.equal(await page.getByRole('button',{name:'Send plan',exact:true}).count(),0)
  page = desk
  await page.goto(url + '#home')
  await read(checked)
  await text('3 views · Registration model v1').waitFor()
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
