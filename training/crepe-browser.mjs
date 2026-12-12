// RETWIN_URL=http://127.0.0.1:4173/ node training/crepe-browser.mjs
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'

assert.ok(process.env.RETWIN_URL, 'Set RETWIN_URL to a local production preview')
const url = new URL(process.env.RETWIN_URL)
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader'],
})

async function checkLayout(controls) {
  await controls.first().waitFor()
  const issues = await controls.evaluateAll(async buttons => {
    await document.fonts.ready
    const failures = []
    if (document.documentElement.scrollWidth > innerWidth) failures.push('Page overflows')
    for (const button of buttons) {
      const { left, right, width, height } = button.getBoundingClientRect()
      const label = button.innerText.trim()
      if (width < 44 || height < 44) failures.push(`${label} target is ${width} × ${height}`)
      if (left < -1 || right > innerWidth + 1) failures.push(`${label} outside viewport`)
      if (button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1)
        failures.push(`${label} clipped`)
    }
    return failures
  })
  assert.deepEqual(issues, [], controls.toString())
}

async function journey(width, height, locale, reducedMotion) {
  const touch = width < 600
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', locale, reducedMotion,
  })
  page.setDefaultTimeout(60000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const activate = button => touch ? button.tap() : button.click()

  async function actions(selector, primarySelector = '.mitre.launch') {
    const row = page.locator('#root ' + selector)
    const primary = row.locator(primarySelector)
    const secondary = row.locator('.mitre.import-action')
    await secondary.waitFor()
    await primary.waitFor()
    await checkLayout(row.locator('.crepe, .rg-field'))
    return { primary, secondary }
  }

  console.log(`Checking ${width} × ${height}, ${locale}, motion ${reducedMotion}`)
  const home = new URL(url)
  home.searchParams.set('lang', locale)
  await page.goto(home.href)
  const start = await actions('.welcome-home .launch-actions')
  assert.equal(await page.locator('html').getAttribute('lang'), locale)
  if (!touch) {
    await start.primary.hover()
    if (reducedMotion === 'reduce') {
      const moving = await start.primary.evaluate(button => button.getAnimations({ subtree: true }).some(a =>
        a.effect.getTiming().duration > 1 && a.effect.getKeyframes().some(frame =>
          ['transform', 'translate', 'scale', 'rotate'].some(key => key in frame))))
      assert.equal(moving, false, 'Reduced motion should suppress movement on hover')
    }
    await start.primary.focus()
    await page.keyboard.press('Tab')
    assert.ok(await start.secondary.evaluate(button =>
      button.matches(':focus-visible') && parseFloat(getComputedStyle(button).outlineWidth) > 0), 'Visible keyboard focus')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
  } else await activate(start.primary)

  const scan = await actions('.page-0 .launch-actions')
  await activate(scan.secondary)
  const review = page.locator('#root .page-2 ~ .setup-bottom')
  async function chooseTape() {
    await checkLayout(review.locator('.sp-workspace, .mitre.launch'))
    await activate(review.locator('.mitre.launch'))
  }

  // Phones go straight to the picker. On desktop the example opens in
  // the placement preview, then Send to phone leads to the same picker.
  if (!touch) {
    await page.locator('dialog.rc-preview .rc-sim[data-source="gaussian"] .rc-exit').click()
    await chooseTape()
  }
  const tape = await actions('.page-1 ~ .setup-bottom', touch ? '.sp-direct button.rg-launch' : '.mitre.launch')
  const picker = page.locator('#root .page-1 .tape-stock-picker')
  await checkLayout(picker.locator('button'))
  const selected = picker.locator('.width-sample[aria-pressed=true]')
  const other = picker.locator('.width-sample[aria-pressed=false]').first()
  const widthLabel = await other.getAttribute('aria-label')
  assert.notEqual(await selected.getAttribute('aria-label'), widthLabel)
  await activate(other)
  assert.equal(await selected.getAttribute('aria-label'), widthLabel)
  assert.equal(await picker.locator('.selection-strip').count(), 1)
  assert.equal(await selected.locator('.selection-strip').count(), 1)
  if (reducedMotion === 'reduce') {
    assert.equal(await selected.locator('.selection-strip').evaluate(strip => strip.getAnimations().length), 0)
  }
  // Back keeps the choice without generating a QR code or launching a camera.
  await activate(tape.secondary)
  await chooseTape()
  assert.equal(await selected.getAttribute('aria-label'), widthLabel)
  await activate(tape.secondary)
  await review.waitFor()
  assert.deepEqual(errors, [])
  await page.close()
}

try {
  await journey(1350, 850, 'en-US', 'no-preference')
  await journey(1350, 850, 'fr-FR', 'reduce')
  await journey(390, 844, 'en-US', 'no-preference')
  await journey(320, 640, 'fr-FR', 'reduce')
  console.log('Passed Crepe controls on home, import, example, and tape selection.')
} finally {
  await browser.close()
}
