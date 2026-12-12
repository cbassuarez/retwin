// Run against a local production preview. Chromium simulates iOS and the
// install event here. The OS prompts and launcher still need a device check.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE })
const errors = []
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1'

async function open({ standalone = false, native = false, blocked = false } = {}) {
  // Each page owns a fresh context, including storage and worker registration.
  const page = await browser.newPage({
    locale: 'en-US', reducedMotion: 'reduce',
    serviceWorkers: standalone ? 'allow' : 'block',
    ...(!native && { userAgent: iphone, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } }),
  })
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  if (blocked) await page.addInitScript(() => {
    IDBFactory.prototype.open = () => { throw new DOMException('Storage blocked', 'InvalidStateError') }
  })
  await page.addInitScript(installed => {
    if (installed) Object.defineProperty(navigator, 'standalone', { value: true })
    // A real Chromium offer must not replace our synthetic prompt or iOS guide.
    window.addEventListener('beforeinstallprompt', event => {
      if (event.isTrusted) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }, true)
  }, standalone)
  await page.goto(url.href)
  await page.getByRole('button', { name: 'Import session', exact: true }).waitFor()
  return page
}

async function checkManifest(page) {
  const href = await page.locator('link[rel=manifest]').evaluate(el => el.href)
  assert.equal(new URL(href).origin, url.origin)
  const response = await page.request.get(href)
  assert.ok(response.ok(), href)
  const manifest = await response.json()
  assert.equal(manifest.display, 'standalone')
  assert.equal(new URL(manifest.scope, href).href, new URL('./', url).href)
  assert.equal(new URL(manifest.start_url, href).pathname, new URL('./', url).pathname)
  const has = (size, purpose) => manifest.icons.some(icon =>
    icon.sizes === size && (icon.purpose || 'any').split(' ').includes(purpose))
  assert.ok(has('192x192', 'any') && has('512x512', 'any') && has('512x512', 'maskable'))
  const apple = await page.locator('link[rel=apple-touch-icon]').evaluate(el => el.href)
  for (const form of ['wide', 'narrow']) assert.ok(manifest.screenshots.some(s => s.form_factor === form && s.label))
  for (const icon of [...manifest.icons, ...manifest.screenshots, { src: apple, sizes: '180x180' }]) {
    const src = new URL(icon.src, href)
    assert.equal(src.origin, url.origin)
    const size = await page.evaluate(async ({src, mask}) => {
      const image = new Image()
      image.src = src
      await image.decode()
      if (mask) {
        // The paper and citron tips must survive even the minimum safe circle.
        const canvas = document.createElement('canvas')
        const side = canvas.width = canvas.height = image.naturalWidth
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        const pixels = ctx.getImageData(0, 0, side, side).data
        let ink = 0
        for (let i = 0; i < side * side; i++) {
          if (pixels[4*i+3] !== 255) throw Error('Transparent launcher tile')
          if (pixels[4*i+1] < 190) continue
          ink++
          const radius = Math.hypot(i % side + .5 - side/2, Math.floor(i/side) + .5 - side/2)
          if (radius > .4 * side) throw Error('Clipped launcher artwork')
        }
        if (ink < .1 * side * side) throw Error('Missing symbol')
      }
      return image.naturalWidth + 'x' + image.naturalHeight
    }, {src:src.href, mask:icon.purpose === 'maskable'})
    if (icon.sizes !== 'any') assert.equal(size, icon.sizes, src.href)
  }
}

async function checkGuide() {
  const page = await open()
  await checkManifest(page)
  const action = page.locator('.install-action:visible')
  const sheet = page.locator('dialog.install-sheet')
  await action.focus()
  await action.press('Enter')
  await sheet.waitFor()
  assert.match(await sheet.innerText(), /Share/i)
  assert.match(await sheet.innerText(), /Add to Home Screen/i)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  await page.waitForSelector('.install-action:focus')
  await page.close()
}

async function checkNative() {
  const page = await open({ native: true })
  const action = page.locator('.install-action:visible')
  await page.evaluate(() => {
    window.calls = []
    window.offer = () => {
      const event = new Event('beforeinstallprompt', { cancelable: true })
      event.prompt = async () => {
        window.calls.push(navigator.userActivation.isActive)
        return { outcome: 'dismissed', platform: 'web' }
      }
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
  })
  assert.ok(await page.evaluate(() => window.offer()))
  await action.waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls), [], 'No automatic prompt')
  await action.click()
  await action.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.offer())
  assert.equal(await action.count(), 0, 'Respect dismissal for this tab')
  assert.deepEqual(await page.evaluate(() => window.calls), [true], 'One prompt during a user gesture')
  await page.close()
}

async function checkStandalone() {
  const page = await open({ standalone: true })
  const home = page.locator('.installed-home')
  const start = home.getByRole('link', { name: 'New layout', exact: true })
  async function checkHome() {
    await start.waitFor()
    assert.equal(await start.getAttribute('href'), '#start')
    await home.getByRole('button', { name: 'Import session', exact: true }).waitFor()
    assert.equal(await page.locator('.install-action:visible, .phone-link:visible').count(), 0)
    assert.doesNotMatch(await home.innerText(), /LiDAR-camera based AR|Tape your 3D files/i)
  }
  await checkHome()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.enable')
  assert.deepEqual((await cdp.send('Page.getAppManifest')).errors, [])
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, [])
  await page.context().setOffline(true)
  const response = await page.reload()
  assert.ok(response.ok() && response.fromServiceWorker(), 'Offline launch from the production worker')
  await checkHome()
  await start.click()
  await page.locator('.setup-track').waitFor()
  await page.close()
}

// A file launch and the first #work navigation can happen in the same task.
// The selected report must win over the most recently saved local layout.
async function checkFileLaunch() {
  const page = await open({standalone:true})
  const fixture = await build({
    stdin: {
      contents: "export {store, newSession} from './src/lib/session'; export {fieldReport} from './src/lib/transfer'",
      resolveDir: process.cwd(),
    },
    write: false, bundle: true, platform: 'browser', globalName: 'fixture',
  })
  await page.addScriptTag({content: fixture.outputFiles[0].text})
  const report = await page.evaluate(async () => {
    const {store, newSession, fieldReport} = window.fixture
    await store.saveSession(newSession('wall', 'Studio'))
    const file = fieldReport(newSession('wall', 'Annex'))
    return {name: file.name, text: await file.text()}
  })
  await page.addInitScript(() => Object.defineProperty(window, 'launchQueue', {
    value: {setConsumer: consume => { window.receiveFile = consume }},
  }))
  await page.reload()
  await page.waitForFunction(() => typeof window.receiveFile === 'function')
  assert.equal(await page.locator('.installed-home h1').innerText(), 'Studio')
  await page.evaluate(file => window.receiveFile({
    targetURL: new URL('./', location.href).href,
    files: [{kind: 'file', getFile: async () => new File([file.text], file.name)}],
  }), report)
  await page.locator('.report-review').waitFor()
  await page.evaluate(() => { location.hash = 'home' })
  await page.locator('.layout-list button').filter({hasText:'Studio'}).waitFor()
  await page.getByRole('button', { name: 'Review report', exact: true }).click()
  await page.locator('.report-review').waitFor()
  await page.close()
}

try {
  await checkGuide()
  await checkNative()
  await checkStandalone()
  await checkFileLaunch()
  const blocked = await open({ standalone: true, blocked: true })
  await blocked.locator('.installed-home [role=alert]').waitFor()
  await blocked.close()
  assert.deepEqual(errors, [])
  console.log('Passed manifest, screenshots, icon mask, simulated iOS guide, prompt dismissal, offline launch, file launch and blocked storage')
} finally {
  await browser.close()
}
