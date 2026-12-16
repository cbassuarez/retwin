// Run against a local production preview. Disable the service worker for
// cold network checks so its offline installation cannot mask a bad hint.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { openAdvancedTool } from './settings-navigation.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const browser = await chromium.launch({
  headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader'],
})
const errors = []
const setup = /\/Setup-.*\.js$/
const cta = '[data-model-library] a.launch[href="#start"]'
const marks = p => p.evaluate(() => performance.getEntriesByType('mark').map(m => m.name).filter(s => s.startsWith('retwin:preload:')))
async function open(worker = false, fail, models = true) {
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
  if (models) {
    // Home first opens the shared phone model library. Only its New layout
    // action should predictively warm Setup; opening Models must stay light.
    await page.locator('a.launch[href="#models"]').click()
    await page.locator('[data-model-library]').waitFor()
    await page.locator(cta).waitFor()
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.locator('.setup').count(), 0)
  }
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
  // Public guide links still share one prefetch, independently of the model
  // library, which has its own navigation instead of the marketing footer.
  const guide = await open(false, undefined, false)
  const documents = []
  guide.on('request', req => documents.push(req.url()))
  for (const link of await guide.locator('footer a').all()) {
    await link.hover()
    await guide.waitForTimeout(140)
  }
  assert.equal(documents.filter(r => r.endsWith('/about.html')).length, 1)
  assert.ok(!documents.some(r => setup.test(r) || /three\.module|loaders-|exampleExhibit-|\.glb|\.worker-/.test(r)))
  await guide.close()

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
  await activate(page)
  assert.ok(!resources.some(r => /three\.module|loaders-|exampleExhibit-|\.glb|\.worker-/.test(r)))
  const timing = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => /\/Setup-.*\.js$/.test(r.name)).map(r => r.transferSize))
  assert.equal(timing.filter(bytes => bytes > 500).length, 1, 'Only one full script transfer')
  console.log('Setup prefetched', distance, 'px before entry. Script transfer sizes', timing)
  await page.getByRole('button', { name: 'Try an example' }).click()
  await page.locator('dialog.rc-preview .rc-sim[data-source="gaussian"] .rc-exit').click()
  await page.getByRole('button', { name: 'Open workspace',exact:true }).click()
  await openAdvancedTool(page, 'Floor plan')
  const sheet = page.locator('.desk-paper:enabled')
  const sheetResponse = page.waitForResponse(/\/FieldSheet-.*\.js$/)
  await sheet.hover()
  assert.ok((await sheetResponse).ok())
  assert.equal(await page.locator('.field-sheet').count(), 0)
  await sheet.click()
  await page.locator('.field-sheet').waitFor()
  await page.locator('.field-sheet').getByRole('button', { name: 'Close' }).click()
  await page.locator('.app-brand').click()
  if (!await page.locator('[data-model-library]').count()) await page.locator('a.launch[href="#models"]').click()
  await page.locator('[data-model-library]').waitFor()
  await page.getByRole('link', { name: 'About', exact: true }).first().click()
  await page.locator('#files').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => document.querySelector('#files')?.getBoundingClientRect().top < innerHeight)
  await page.getByRole('button', { name: 'Resume session' }).click()
  await page.locator('.sp-work').waitFor()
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
  const pressBox = await press.locator(cta).boundingBox()
  await press.mouse.move(pressBox.x + 10, pressBox.y + 10)
  await press.mouse.down()
  assert.deepEqual(await marks(press), ['retwin:preload:press:setup'])
  await press.mouse.up()
  await press.locator('.setup-track').waitFor()
  await press.close()

  const cached = await open(true)
  await cached.locator('.reading-links a').first().hover()
  await cached.waitForTimeout(130)
  assert.deepEqual(await marks(cached), [])
  const response = cached.waitForResponse(setup)
  // The header can include language and installation controls.
  for (let i = 0; i < 10 && !await cached.locator(cta + ':focus').count(); i++) await cached.keyboard.press('Tab')
  assert.equal(await cached.locator(cta + ':focus-visible').count(), 1)
  assert.ok((await response).fromServiceWorker())
  assert.deepEqual(await marks(cached), ['retwin:preload:focus:setup'])
  await cached.context().setOffline(true)
  await activate(cached)
  assert.equal(await cached.locator('.start-art').count(), 0, 'Reduced motion opens setup directly')
  await cached.close()

  // Exercise the real ink pass as well as the reduced-motion route above.
  const motion = await open()
  await motion.setViewportSize({ width: 390, height: 844 })
  await motion.emulateMedia({ reducedMotion: 'no-preference' })
  await motion.evaluate(() => {
    window.inkPositions = new Set()
    function observe() {
      const pass = document.getElementById('retwin-pass')
      if (pass) window.inkPositions.add(pass.getAttribute('gradientTransform'))
      if (pass || !window.inkPositions.size) requestAnimationFrame(observe)
    }
    observe()
  })
  await activate(motion)
  await motion.waitForFunction(() => window.inkPositions.size > 1)
  await motion.locator('.start-art').waitFor({ state: 'detached' })
  assert.equal(await motion.locator('#retwin-pass').count(), 0)
  assert.equal(await motion.locator('.page-0 .launch').isEnabled(), true)
  await motion.goBack()
  await motion.locator(cta).waitFor()
  await motion.locator('.start-art').waitFor({ state: 'detached' })
  assert.equal(await motion.locator('.projection-settled').count(), 1)
  await motion.close()
  assert.deepEqual(errors, [])
  console.log('Passed model-library setup intent, negative traces, guide deduplication, failed hints, Save-Data, keyboard, offline activation and the mobile start transition')
} finally {
  await browser.close()
}
