// Run against a local production preview. Disable the service worker for
// cold network checks so its offline installation cannot mask a bad hint.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE })
const errors = []
const setup = /\/Setup-.*\.js$/
const cta = 'a.launch[href="#start"]'
const marks = p => p.evaluate(() => performance.getEntriesByType('mark').map(m => m.name).filter(s => s.startsWith('retwin:preload:')))
async function open(worker = false, fail) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 }, serviceWorkers: worker ? 'allow' : 'block', reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => errors.push(e.message))
  if (fail) await page.route(fail, route => route.abort(), { times: 1 })
  await page.goto(url.href)
  await page.waitForSelector('.import-action:enabled')
  await page.evaluate(() => document.fonts.ready)
  if (worker) await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  return page
}

// Dispatch browser mouse input with fixed sample times, independent of CI
// scheduling. Stop 58px above the button centre, still outside its bounds.
async function reach(p) {
  const session = await p.context().newCDPSession(p)
  const box = await p.locator(cta).boundingBox()
  await p.waitForFunction(() => performance.now() >= 150)
  const start = Date.now() / 1000 - .13
  for (const [i, offset] of [500, 378, 268, 178, 108, 58].entries()) {
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', timestamp: start + .02 * i,
      x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) - offset,
    })
  }
  await session.detach()
  assert.equal(await p.locator(cta + ':hover').count(), 0)
  return Math.round(58 - box.height / 2)
}

async function activate(p) {
  await p.locator(cta).click()
  await p.locator('.setup-track').waitFor()
  assert.equal(await p.locator('.setup-track').evaluate(el => getComputedStyle(el).display), 'grid')
}

try {
  const page = await open()
  const resources = []
  page.on('request', req => resources.push(req.url()))
  const box = await page.locator(cta).boundingBox()
  await page.mouse.move(box.x + 60, box.y - 120)
  await page.mouse.move(box.x + 60, box.y + 110, { steps: 4 })
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 10)
  await page.waitForTimeout(140)
  await page.mouse.move(5, 5)
  await page.mouse.up()
  await page.locator(cta).hover()
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')))
  await page.waitForTimeout(150)
  assert.deepEqual(await marks(page), [])
  const incoming = page.waitForResponse(setup)
  const distance = await reach(page)
  assert.ok((await incoming).ok())
  assert.deepEqual(await marks(page), ['retwin:preload:aim:setup'])
  assert.equal(await page.locator('.setup').count(), 0)
  assert.equal(resources.filter(r => setup.test(r)).length, 1)
  for (const link of await page.locator('footer a').all()) {
    await link.hover()
    await page.waitForTimeout(140)
  }
  assert.equal(resources.filter(r => r.endsWith('/about.html')).length, 1)
  await activate(page)
  assert.ok(!resources.some(r => /three\.module|loaders-|\.glb|\.worker-/.test(r)))
  const timing = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => /\/Setup-.*\.js$/.test(r.name)).map(r => r.transferSize))
  assert.equal(timing.filter(bytes => bytes > 500).length, 1, 'Only one full script transfer')
  console.log('Setup prefetched', distance, 'px before entry. Script transfer sizes', timing)
  await page.getByRole('button', { name: 'Try an example' }).click()
  await page.getByRole('button', { name: 'Review plan' }).click()
  const consent = page.locator('.setup-warning input')
  if (await consent.count()) await consent.check()
  await page.getByRole('button', { name: 'Save and open' }).click()
  const sheet = page.locator('.desk-paper:enabled')
  const sheetResponse = page.waitForResponse(/\/FieldSheet-.*\.js$/)
  await sheet.hover()
  assert.ok((await sheetResponse).ok())
  assert.equal(await page.locator('.field-sheet').count(), 0)
  await sheet.click()
  await page.locator('.field-sheet').waitFor()
  await page.locator('.field-sheet').getByRole('button', { name: 'Close' }).click()
  await page.locator('.app-brand').click()
  await page.locator('footer a[href="#files"]').click()
  await page.waitForFunction(() => document.querySelector('#files')?.getBoundingClientRect().top < innerHeight)
  await page.getByRole('button', { name: 'Resume session' }).click()
  await page.locator('.desk').waitFor()
  await page.close()

  for (const type of ['js', 'css']) {
    const file = new RegExp('/Setup-.*\\.' + type + '$')
    const p = await open(false, file)
    const failure = p.waitForEvent('requestfailed', req => file.test(req.url()))
    await p.locator(cta).hover()
    await failure
    await activate(p)
    await p.close()
  }

  const slow = await open()
  await slow.evaluate(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }))
  await slow.locator(cta).hover()
  await slow.waitForTimeout(160)
  await activate(slow)
  assert.deepEqual(await marks(slow), [])
  await slow.close()

  const press = await open()
  await press.mouse.move(box.x + 10, box.y + 10)
  await press.mouse.down()
  assert.deepEqual(await marks(press), ['retwin:preload:press:setup'])
  await press.mouse.up()
  await press.locator('.setup-track').waitFor()
  await press.close()

  const cached = await open(true)
  await cached.locator('footer a').first().hover()
  await cached.waitForTimeout(130)
  assert.deepEqual(await marks(cached), [])
  const response = cached.waitForResponse(setup)
  for (let i = 0; i < 4; i++) await cached.keyboard.press('Tab')
  assert.ok((await response).fromServiceWorker())
  assert.deepEqual(await marks(cached), ['retwin:preload:focus:setup'])
  await cached.context().setOffline(true)
  await activate(cached)
  await cached.close()
  assert.deepEqual(errors, [])
  console.log('Passed negative traces, guide deduplication, failed hints, Save-Data, keyboard and offline activation')
} finally {
  await browser.close()
}
