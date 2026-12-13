// Run against a loopback production preview with Playwright installed.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { openAdvancedTool } from './settings-navigation.mjs'
import { resumeLayout } from './model-step.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE })
const errors = []
const about = new URL('about.html', url).href
const clean = text => text.replace(/\s+/g, ' ').trim()

async function open(width, javaScriptEnabled, offlineTest = false) {
  const context = await browser.newContext({
    viewport: { width, height: 820 }, reducedMotion: 'reduce', javaScriptEnabled, locale: 'en-US',
    serviceWorkers: offlineTest ? 'allow' : 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(url.href)
  await page.locator('.launch-actions a[href="./about.html"]').waitFor()
  if (javaScriptEnabled) await page.locator('nav button.import-action:enabled').waitFor({ state: 'attached' })
  return page
}

async function checkTape(page) {
  const slider = page.getByRole('slider', { name: 'Tape laid in the example room' })
  const art = page.locator('.about-drawing')
  const path = page.locator('.laid-tape path').first()
  const at = async value => {
    assert.equal(await slider.inputValue(), String(value))
    assert.equal(await slider.getAttribute('aria-valuetext'), (value / 100).toFixed(2) + ' meters')
  }
  await page.locator('.launch-actions a[href="./about.html"]').click()
  await page.waitForURL(about)
  await slider.waitFor()
  await at(955)
  assert.equal(await page.locator('.tape-demo button, .tape-demo output, .tape-controls').count(), 0)
  const full = await path.evaluate(el => el.getTotalLength())
  await slider.press('Home')
  await at(0)
  assert.equal(await path.evaluate(el => el.getTotalLength()), 0)
  await slider.press('ArrowRight')
  await at(1)
  await slider.press('End')
  await at(955)
  assert.equal(await path.evaluate(el => el.getTotalLength()), full)

  // The interactive target is the drawing. Follow the two actual back corners.
  const coords = await art.evaluate(el => {
    const matrix = el.getScreenCTM()
    return [[300,440],[213,259],[581,367]].map(([x,y]) => {
      const point = new DOMPoint(x,y).matrixTransform(matrix)
      return [point.x,point.y]
    })
  })
  await page.mouse.move(...coords[0])
  await page.mouse.down()
  await page.mouse.move(...coords[1], { steps: 8 })
  await at(240)
  await page.mouse.move(...coords[2], { steps: 10 })
  await page.mouse.up()
  await at(640)
  await page.mouse.move(5,5)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await page.waitForFunction(() => {
    const slider = document.querySelector('.tape-demo input')
    return slider && slider.valueAsNumber > 5 && slider.valueAsNumber < Number(slider.max)
  })
  const grid = page.locator('#room-grid')
  const base = await grid.getAttribute('patternTransform')
  await art.hover({position:{x:100,y:160}})
  await page.waitForFunction(value => document.getElementById('room-grid').getAttribute('patternTransform') !== value, base)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(value => document.getElementById('room-grid').getAttribute('patternTransform') === value, base)
  const stopped = await slider.inputValue()
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  assert.equal(await slider.inputValue(), stopped)
}

async function downloadPlan(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Send to phone').click()
  await page.locator('dialog.phone-handoff[open] .phone-symbol svg').waitFor()
  assert.equal(await page.locator('dialog.tape-gate[open]').count(),0)
  const pending = page.waitForEvent('download')
  await button('Download plan').click()
  const plan = JSON.parse(await readFile(await (await pending).path(), 'utf8'))
  await button('Close').click()
  await page.locator('.source-check summary').waitFor()
  return plan
}

async function openDownloadedRoom(page) {
  const pending = page.waitForEvent('download')
  await page.locator('a[download="Example room.obj"]').click()
  const file = await pending
  assert.equal(file.suggestedFilename(), 'Example room.obj')
  const buffer = await readFile(await file.path())
  await page.locator('.about-close a[href$="#start"]').click()
  await page.getByRole('button', { name: 'Try an example' }).waitFor()
  await page.locator('.setup input[type=file][accept*=".obj"]').setInputFiles({
    name: file.suggestedFilename(), mimeType: 'text/plain', buffer,
  })
  await page.locator('.setup-track').getByText('Example room', { exact: true }).waitFor()
  assert.equal(await page.getByText(/This OBJ has no scale/).count(), 0)

  const details = page.locator('.source-check')
  await details.locator('summary').click()
  const fields = details.locator('input')
  const status = details.getByRole('status')
  const measured = [4, 2.4, Math.hypot(4, 2.4)]
  for (const [i, length] of measured.entries()) {
    await fields.nth(i).fill((length / .0254).toFixed(4))
    assert.match(await status.innerText(), i < 2 ? /Measure all three/ : /agree within 0.25 in/)
  }
  await fields.nth(1).fill('0')
  assert.match(await status.innerText(), /positive length/)
  // Only A–B sets the factor. Keep two deliberately different residuals on the other spans.
  const readings = [4*1.02, 2.4*1.02+.002, Math.hypot(4,2.4)*1.02-.003]
  const adjust = details.getByRole('button', { name: 'Adjust scale using A–B' })
  for (const [i, length] of readings.entries()) {
    assert.equal(await adjust.count(), 0)
    await fields.nth(i).fill((length / .0254).toFixed(6))
  }
  await adjust.click()
  const receipt = page.locator('.source-scale')
  assert.match(await receipt.innerText(), /Scale adjusted from A–B. Preview only./)
  assert.match(await receipt.innerText(), /A–C 0\.079 in · B–C 0\.118 in/)
  const adjusted = (await downloadPlan(page)).features
  const corrected = adjusted.twin.properties.scans[0]
  assert.ok(Math.abs(corrected.sourceScale.factor - 1.02) < 1e-6)
  assert.equal(corrected.reviewNote, 'Scale adjusted from A–B. Preview only.')
  assert.equal(corrected.sourceDimensions, undefined)
  assert.equal(adjusted.checks.properties.entries.length, 0)
  // Open the saved plan in another tab, without relying on the in-memory import.
  const saved = await page.context().newPage()
  saved.setDefaultTimeout(10000)
  saved.on('pageerror', e => errors.push(e.message))
  await saved.goto(url.href)
  await resumeLayout(saved)
  await saved.getByText('Scale adjusted from A–B. Preview only.').waitFor()
  await saved.locator('.source-record summary').click()
  await saved.locator('.source-record svg').waitFor()
  assert.match(await saved.locator('.source-record').innerText(), /A–C 0\.079 in · B–C 0\.118 in/)
  await saved.close()
  await receipt.getByRole('button', { name:'Restore file scale' }).click()
  await details.locator('summary').click()
  await adjust.waitFor()
  for (const [i, length] of measured.entries()) {
    await fields.nth(i).fill((length / .0254).toFixed(4))
  }
  // 48 mm out of shape. A single scale correction cannot repair it.
  await fields.nth(1).fill((2.448 / .0254).toFixed(4))
  assert.match(await status.innerText(), /One scale cannot fit/)
  assert.equal(await adjust.count(), 0)
  await details.locator('summary').click()
  await page.getByText('Source measurements disagree. Preview only.').waitFor()
  const plan = await downloadPlan(page)
  const scan = plan.features.twin.properties.scans[0]
  assert.equal(scan.sourceScale, undefined)
  assert.equal(scan.toKey[5], 1)
  const width = f => {
    const xs = f.layout.properties.lines.flatMap(l => l.pts.map(([x]) => x))
    return Math.max(...xs) - Math.min(...xs)
  }
  assert.ok(Math.abs(width(adjusted) / width(plan.features) - 1.02) < 1e-6)
  assert.equal(scan.reviewNote, 'Source measurements disagree. Preview only.')
  assert.ok(Math.abs(scan.sourceDimensions.measured[1] - 2.448) < .00001)
  assert.equal(scan.blobs.length, 0)
  assert.equal(plan.features.checks.properties.entries.length, 0)
  await details.locator('summary').click()
  await details.getByRole('button', { name:'Move point C' }).press('ArrowRight')
  assert.ok(await fields.first().inputValue())
  assert.equal(await fields.nth(1).inputValue(), '')
  assert.equal(await fields.nth(2).inputValue(), '')
  await details.getByRole('button', { name:'Clear measurements' }).click()
  assert.equal(await page.locator('.source-caution').count(), 0)
  await fields.first().fill('157.48')
  await page.getByRole('button', { name:'Open workspace' }).click()
  await page.getByText('Source measurements incomplete. Preview only.').waitFor()
  await page.locator('.source-record summary').click()
  await page.locator('.source-record svg').waitFor()
  assert.match(await page.locator('.source-record').innerText(), /157.48 in/)
  await openAdvancedTool(page, 'Floor plan')
  await page.getByRole('button', { name:'Field sheet' }).click()
  await page.locator('.fs-page').first().waitFor()
  const headings = await page.locator('.fs-page header').allInnerTexts()
  assert.ok(headings.length >= 2 && headings.every(text => /Preview only/i.test(text)))
}

async function inspectCorners(checks, mode, width) {
  const corners = checks.locator('.inspect-corner')
  assert.equal(await corners.count(), 6)
  const misses = mode === 'Stretched' ? [48, 0, 0, 29, 29, 48] : Array(6).fill(mode === 'Shifted' ? 100 : 0)
  const names = ['Front left', 'Back left', 'Back right', 'Outer turn', 'Inner turn', 'Front right']
  for (const [i, name] of names.entries()) {
    const corner = checks.getByRole('button', { name: name + ' corner', exact: true })
    await corner.click()
    assert.equal(await corner.getAttribute('aria-pressed'), 'true')
    assert.equal(await checks.locator('.inspect-corner[aria-pressed=true]').count(), 1)
    const status = clean(await checks.getByRole('status').innerText())
    assert.ok(status.includes(name) && status.endsWith(' ' + misses[i] + ' mm'), mode + ' ' + status)
    const fits = await checks.locator('figure').evaluate(figure => {
      const lines = [...figure.querySelectorAll('.room-line')]
      const drawing = figure.querySelector('.compare-view').getBoundingClientRect()
      const first = lines[0].getBoundingClientRect(), last = lines.at(-1).getBoundingClientRect()
      const inside = figure.hasAttribute('data-inside')
      const placed = inside ? first.top >= drawing.top && last.bottom <= drawing.bottom : first.top >= drawing.bottom
      return { inside, placed, fits: lines.every(el => el.scrollWidth <= el.clientWidth + 1) }
    })
    assert.ok(fits.placed && fits.fits, 'Caption bounds at ' + width + ' ' + mode + ' ' + name)
    if (width === 1440) assert.ok(fits.inside, 'Desktop caption inside the diagram')
    if (width === 320 && mode === 'Stretched') assert.ok(!fits.inside, 'Narrow caption below the diagram')
  }
}

async function checkRoomKey(page, js) {
  await page.locator('a[href="#faq"]').click()
  await page.waitForURL(about + '#faq')
  const key = page.locator('#faq')
  const answer = key.locator('.faq-answer:visible')
  const current = async id => {
    assert.ok(await key.locator('#faq-' + id).isChecked(), id)
    assert.equal(await answer.count(), 1)
    assert.equal(await answer.locator('p').getAttribute('id'), 'faq-' + id + '-answer')
  }
  await current('scale')
  for (const id of ['example', 'files', 'scale', 'tape', 'phone', 'offline']) {
    const pin = key.locator('label[for="faq-' + id + '"]')
    const bounds = await pin.boundingBox()
    assert.ok(bounds.height >= 44 && bounds.width >= 44)
    await pin.click()
    await current(id)
    if (id === 'phone') assert.match(await answer.innerText(), /Send to phone.*scan.*Import session/s)
  }
  await key.locator('#faq-offline').press('ArrowRight')
  await current('example')
  if (js) {
    await key.getByRole('button', { name: 'Previous question' }).click()
    await current('offline')
    await key.getByRole('button', { name: 'Next · Example' }).click()
    await current('example')
  } else assert.equal(await key.locator('button:visible').count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Room key width')
}

async function checkPage(page, js) {
  await page.evaluate(() => document.fonts.ready)
  const h1 = page.locator('main h1')
  await h1.waitFor()
  assert.equal(clean(await h1.innerText()), 'Walk the room at full scale.')
  const title = await page.title()
  const description = await page.locator('meta[name=description]').getAttribute('content')
  assert.match(title, /retwin/i)
  assert.ok(description)
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://retwin.app/about.html')
  assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), title)
  assert.equal(await page.locator('meta[property="og:description"]').getAttribute('content'), description)
  for (const id of ['scan', 'field', 'checks', 'files']) await page.locator('#' + id).waitFor()
  const example = page.locator('a[download="Example room.obj"]')
  const obj = decodeURIComponent((await example.getAttribute('href')).split(',')[1])
  assert.equal(obj.match(/^v /gm).length, 12)
  assert.equal(obj.match(/^f /gm).length, 9)
  await page.locator('.placement-demo svg').scrollIntoViewIfNeeded()
  if (js) {
    const angle = page.getByRole('slider', { name: 'Turn the model' })
    const line = page.locator('.placement-demo .sketch-line')
    const grid = page.locator('.scan-grid')
    const floor = await grid.getAttribute('d')
    const shape = await line.getAttribute('d')
    assert.equal(await angle.getAttribute('step'), '90')
    await angle.press('End')
    assert.equal(await angle.inputValue(), '90')
    assert.notEqual(await line.getAttribute('d'), shape)
    assert.equal(await grid.getAttribute('d'), floor)
    assert.equal(await page.locator('.turn-controls output').innerText(), '90°')
  } else assert.equal(await page.locator('.turn-controls:visible').count(), 0)
  const checks = page.locator('#checks')
  await page.locator('.about-drawing').waitFor()
  if (js) await checks.locator('.room-line').first().waitFor()
  else {
    assert.equal(await page.locator('.tape-controls:visible, .inspect-corner, .room-line').count(), 0)
    assert.equal((await page.locator('.laid-tape path').first().getAttribute('d')).split('L').length, 6)
  }
  const caption = async () => clean(await checks.locator('figcaption:visible').innerText())
  const initial = await caption()
  const transforms = new Set()
  for (const [name, expected] of [['Shifted', '100 mm'], ['Stretched', '48 mm'], ['As drawn', initial]]) {
    await checks.locator('label').filter({ hasText: name }).click()
    assert.ok(await checks.getByLabel(name, { exact: true }).isChecked(), name)
    const text = await caption()
    if (name === 'As drawn') assert.equal(text, initial)
    else assert.ok(text.includes(expected) && text !== initial, name + ' caption: ' + text)
    transforms.add(await checks.locator('.test-line').evaluate(el => getComputedStyle(el).transform))
    if (js) await inspectCorners(checks, name, page.viewportSize().width)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + page.viewportSize().width)
  }
  assert.equal(transforms.size, 3, 'Each layout changes the tape line')
  await checkRoomKey(page, js)
}

try {
  const demo = await open(1440, true)
  await checkTape(demo)
  await openDownloadedRoom(demo)
  await demo.context().close()
  for (const js of [false, true]) for (const width of [320, 390, 1440]) {
    const page = await open(width, js)
    for (const id of ['scan', 'files']) {
      await page.locator('footer a[href="./about.html#' + id + '"]').click()
      await page.waitForURL(new URL('about.html#' + id, url).href)
      const box = await page.locator('#' + id).boundingBox()
      assert.ok(box && box.y < page.viewportSize().height && box.y + box.height > 0, 'Jump to #' + id)
      if (id === 'scan') await page.locator('nav a[href="./"]').click()
    }
    await checkPage(page, js)
    if (js) {
      await page.locator('nav a[href="./#start"]').click()
      await page.getByRole('button', { name: 'Try an example' }).waitFor()
    } else assert.equal(await page.locator('a[href$="#start"]:visible').count(), 0)
    await page.context().close()
  }
  const offline = await open(390, true, true)
  await offline.waitForFunction(() => !!navigator.serviceWorker.controller)
  await offline.context().setOffline(true)
  const response = await offline.goto(about)
  assert.ok(response.ok() && response.fromServiceWorker())
  await checkPage(offline, true)
  await offline.getByRole('slider', { name: 'Tape laid in the example room' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Passed About metadata, room key, direct tape manipulation, reduced motion, corners, Pretext, no-JS, offline, source measurements, transfer and print warnings')
} finally {
  await browser.close()
}
