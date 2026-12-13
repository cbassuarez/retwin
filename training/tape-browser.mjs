// Run against a local production preview. Keep storage and imports in a fresh context.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { openAdvancedTool } from './settings-navigation.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
const browser = await chromium.launch({
  headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader'],
})

const errors = []
const page = await browser.newPage({locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block'})
page.setDefaultTimeout(45000)
page.on('pageerror', e => errors.push(e.message))
const button = name => page.getByRole('button', {name, exact:true})
const picker = page.locator('.tape-stock-picker')
const selected = picker.locator('.width-picks [aria-pressed=true]')

async function example() {
  // The mobile preparation route keeps tape selection available; desktop sends directly.
  await button('Try an example').click()
  await picker.waitFor()
}

async function checkLayout() {
  await page.evaluate(() => document.fonts.ready)
  const data = await picker.evaluate(root => {
    const model = root.querySelector('.model-open')
    const group = root.querySelector('.width-picks')
    const chips = [...group.querySelectorAll('.width-sample')]
    const clipped = [...root.querySelectorAll('button, strong, small')].filter(el =>
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    return {
      clipped: clipped.map(el => el.textContent),
      background: getComputedStyle(root).backgroundImage,
      full: model.offsetWidth === root.clientWidth,
      stacked: model.getBoundingClientRect().bottom < group.getBoundingClientRect().top,
      row: new Set(chips.map(el => el.offsetTop)).size,
      pageWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }
  })
  assert.deepEqual(data.clipped, [])
  assert.equal(data.background, 'none')
  assert.ok(data.full && data.stacked && data.row === 1 && data.pageWidth <= data.viewport, JSON.stringify(data))
  assert.equal(await selected.count(), 1)
}

try {
  // About's former playback bar shared a selector with the tape chooser.
  await page.setViewportSize({width:390,height:844})
  await page.goto(new URL('about.html', url).href)
  await page.locator('.welcome-about').waitFor()
  await page.getByRole('link', {name:'New layout', exact:true}).first().click()
  await example()
  for (const width of [1440, 956, 768, 390, 320]) {
    await page.setViewportSize({width, height:844})
    await checkLayout()
  }
  assert.equal(await selected.getAttribute('aria-label'), '1.89 in, 48 mm')
  await button('0.945 in, 24 mm').click()
  assert.equal(await page.locator('.setup-roll figcaption .num').innerText(), '0.945 in')
  await button('Enter measured width').click()
  await picker.locator('input[type=number]').fill('0.93')
  await button('Use measured width').click()
  assert.match(await selected.innerText(), /0\.93 in/)
  await page.setViewportSize({width:1280, height:844})
  await button('Send to phone').click()
  await page.locator('dialog.phone-handoff[open]').waitFor()
  assert.equal(await page.locator('dialog.tape-gate[open]').count(),0)
  await page.locator('.phone-symbol svg').waitFor()
  await button('Download plan').waitFor()
  await button('Close').click()
  await button('Back').click()
  await button('Open workspace').click()
  await page.waitForSelector('.sp-work')
  await button('Send to phone').click()
  await page.locator('dialog.phone-handoff[open]').waitFor()
  assert.equal(await page.locator('dialog.tape-gate[open]').count(),0)
  await button('Close').click()
  await openAdvancedTool(page, 'Alignment and camera')
  await page.locator('summary').filter({hasText:'Change tape'}).click()
  await picker.waitFor()
  await checkLayout()
  assert.match(await selected.innerText(), /0\.93 in/)

  await page.setViewportSize({width:390,height:844})
  await page.goto(new URL('./?lang=en-US#start', url).href)
  await example()
  assert.match(await selected.innerText(), /0\.93 in/)
  await button('1.89 in, 48 mm').click()
  await picker.locator('.width-saved').click()
  assert.match(await selected.innerText(), /0\.93 in/)
  assert.deepEqual(errors, [])
  console.log('Passed tape layout, units, workspace handoff and measured-width restoration.')
} finally {
  await browser.close()
}
