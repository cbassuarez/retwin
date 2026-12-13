// Run with RETWIN_URL set to a local production preview and Playwright available.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { openAdvancedTool } from './settings-navigation.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname), 'Use a local preview')
const folder = mkdtempSync(join(tmpdir(), 'retwin-languages-'))
console.log('Language checks', folder)
const file = join(folder, 'catalog.cjs')
await build({entryPoints:['src/i18n/index.ts'], bundle:true, platform:'node', outfile:file})
const messages = Object.assign({}, ...require(file).catalogs)
// Catalog column order, then English.
const tags = ['de-DE','fr-FR','ja-JP','es-US','pt-BR','it-CH','zh-Hans-CN','ko-KR','en-US']
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE, args:['--enable-unsafe-swiftshader']})
const errors = []
const page = await browser.newPage({locale:'en-US', reducedMotion:'reduce', viewport:{width:1320,height:880}})
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(12000)
const trigger = page.locator('button.language-menu:visible').last()
const menu = page.locator('.language-choices:visible')
const row = code => menu.locator('button[data-language="' + code + '"]')
const back = menu.locator('.language-back')
const device = menu.locator('.language-device')
const language = () => page.locator('html').getAttribute('lang')
const focused = locator => locator.evaluate(el => el === document.activeElement)
const regions = {
  de: ['de-DE','de-AT','de-CH'],
  en: ['en-US','en-GB','en-AU','en-CA','en-IE','en-NZ'],
  es: ['es-ES','es-US','es-MX','es-419'],
  fr: ['fr-FR','fr-CA','fr-BE','fr-CH'],
  it: ['it-IT','it-CH'],
  ja: ['ja-JP'],
  ko: ['ko-KR'],
  pt: ['pt-BR'],
  'zh-Hans': ['zh-Hans-CN','zh-Hans-SG'],
}
async function inViewport(locator, label) {
  const box = await locator.boundingBox()
  const {width,height} = page.viewportSize()
  assert.ok(box && box.x >= -0.5 && box.x + box.width <= width + 0.5 &&
    box.y >= -0.5 && box.y + box.height <= height + 0.5, label + ' at ' + width)
  assert.ok(await locator.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label + ' overflow')
}
async function openMenu() {
  await trigger.click()
  await menu.waitFor()
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  await inViewport(menu, 'Language list')
}
async function closed() {
  await menu.waitFor({state:'hidden'})
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
}
async function select(tag) {
  const code = Object.keys(regions).find(code => regions[code].includes(tag))
  await openMenu()
  if (regions[code].length > 1) {
    const previous = await language()
    await row(code).click()
    await back.waitFor()
    assert.equal(await language(), previous)
    await inViewport(menu, code + ' regions')
  }
  await menu.locator('button[data-locale="' + tag + '"]').click()
  await closed()
  assert.equal(await language(), tag)
  assert.equal(await page.evaluate(() => localStorage.getItem('retwin.language')), tag)
}
async function checkChoices() {
  await openMenu()
  const langs = await menu.locator('button[data-language]').evaluateAll(nodes => nodes.map(el => el.dataset.language))
  assert.deepEqual(langs.sort(), Object.keys(regions).sort())
  const labels = new Set()
  for (const [code, tags] of Object.entries(regions)) {
    const name = (await row(code).innerText()).trim()
    assert.ok(name)
    if (tags.length > 1) {
      await row(code).click()
      await back.waitFor()
      const choices = await menu.locator('button[data-locale]').evaluateAll(nodes =>
        nodes.map(el => [el.dataset.locale, el.innerText.trim()]))
      assert.deepEqual(choices.map(([tag]) => tag).sort(), [...tags].sort())
      for (const [, label] of choices) {
        assert.ok(label)
        labels.add(name + ' ' + label)
      }
      await back.click()
      await row(code).waitFor()
      assert.equal(await language(), 'en-GB')
      assert.equal(new URL(page.url()).searchParams.get('lang'), 'en-GB')
    } else {
      assert.equal(await row(code).getAttribute('data-locale'), tags[0])
      labels.add(name)
    }
  }
  assert.equal(labels.size, 24)
  await page.keyboard.press('Escape')
  await closed()
}
async function checkKeyboard() {
  await trigger.focus()
  await page.keyboard.press('Enter')
  await menu.waitFor()
  assert.ok(await focused(row('en')))
  await page.keyboard.press('ArrowDown')
  assert.ok(!await focused(row('en')))
  await page.keyboard.press('ArrowUp')
  assert.ok(await focused(row('en')))
  await page.keyboard.press('ArrowRight')
  await back.waitFor()
  await page.keyboard.press('Escape')
  await row('en').waitFor()
  assert.ok(await focused(row('en')))
  await page.keyboard.press('Escape')
  await closed()
  assert.ok(await focused(trigger))
  assert.equal(await language(), 'en-GB')
}
async function checkShortScreen() {
  await page.setViewportSize({width:568, height:320})
  await openMenu()
  await row('en').click()
  await back.waitFor()
  const control = await trigger.boundingBox()
  const panel = await menu.boundingBox()
  assert.ok(panel.y >= control.y + control.height, 'The menu must leave its trigger accessible')
  await page.keyboard.press('End')
  assert.ok(await focused(device))
  await inViewport(device, 'Device language')
  await page.mouse.click(12, 150)
  await closed()
  assert.equal(await language(), 'en-GB')
  await page.setViewportSize({width:1320, height:880})
}
async function fits(name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
  assert.doesNotMatch(await page.locator('body').innerText(), /\{\w+\}/, name)
}

async function checkDeviceDefault() {
  const devicePage = await browser.newPage({locale:'fr-CA', reducedMotion:'reduce', serviceWorkers:'block'})
  devicePage.on('pageerror', e => errors.push(e.message))
  devicePage.setDefaultTimeout(8000)
  const menuButton = devicePage.locator('button.language-menu:visible').first()
  const automatic = devicePage.locator('.language-device')
  const saved = () => devicePage.evaluate(() => localStorage.getItem('retwin.language'))
  const expectLang = async tag => {
    await devicePage.waitForFunction(tag => document.documentElement.lang === tag, tag)
    await menuButton.waitFor()
  }
  const change = languages => devicePage.evaluate(list => {
    Object.defineProperty(navigator,'languages',{value:list, configurable:true})
    Object.defineProperty(navigator,'language',{value:list[0], configurable:true})
    window.dispatchEvent(new Event('languagechange'))
  }, languages)
  try {
    await devicePage.goto(url.href)
    await expectLang('fr-CA')
    await devicePage.getByText(messages['Try retwin'][1], {exact:true}).first().waitFor()
    assert.equal(await saved(), null)
    await menuButton.click()
    assert.equal(await automatic.getAttribute('aria-checked'), 'true')
    await devicePage.keyboard.press('Escape')
    await change(['it-IT','de-AT','en-US'])
    await expectLang('de-AT')
    await devicePage.getByText(messages['Try retwin'][0], {exact:true}).first().waitFor()
    assert.equal(await saved(), null)

    await change(['ja-JP'])
    await expectLang('ja-JP')
    await menuButton.click()
    assert.equal(await devicePage.locator('.language-choices [aria-checked=true]').count(),1)
    assert.equal(await automatic.getAttribute('aria-checked'), 'true')
    await devicePage.locator('[data-locale="ja-JP"]').click()
    await change(['fr-CA'])
    assert.equal(await devicePage.locator('html').getAttribute('lang'), 'ja-JP')
    await devicePage.goto(new URL('blog.html?lang=fr-CA',url).href)
    await expectLang('fr-CA')
    await devicePage.locator('.reading-tile[href$="?lang=fr-CA"]').first().waitFor()
    assert.equal(await saved(),'ja-JP')
    await menuButton.click()
    assert.equal(await automatic.getAttribute('aria-checked'), 'false')
    await automatic.click()
    assert.equal(await saved(),null)
    assert.equal(await devicePage.locator('.reading-tile[href*="lang="]').count(),0)
    await change(['es-MX'])
    await expectLang('es-MX')
    await devicePage.waitForFunction(() => document.querySelector('meta[property="og:locale"]').content === 'es_MX')
    await change(['it-IT','ko-KR'])
    await expectLang('en-US')
    await devicePage.goto(new URL('?lang=not-a-locale#start',url).href)
    await expectLang('fr-CA')
    await devicePage.getByRole('button',{name:messages['Open scan'][1],exact:true}).waitFor()
    assert.equal(await saved(),null)
    console.log('Passed device default, live changes, ordered fallback, manual choices and link overrides')
  } finally {
    await devicePage.close()
  }
}

try {
  await checkDeviceDefault()
  await page.goto(url + '?lang=en-GB')
  await trigger.waitFor()
  assert.equal(await language(), 'en-GB')
  await checkChoices()
  await checkKeyboard()
  await checkShortScreen()
  for (const tag of Object.values(regions).flat()) await select(tag)
  await select('fr-FR')
  assert.equal(new URL(page.url()).searchParams.has('lang'),false)
  await page.reload()
  await trigger.waitFor()
  assert.equal(await language(),'fr-FR')
  await openMenu()
  await device.click()
  await closed()
  assert.equal(await language(),'en-US')
  assert.equal(await page.evaluate(() => localStorage.getItem('retwin.language')), null)
  for (const width of [320,390,1320]) {
    await page.setViewportSize({width,height:width===320?568:860})
    await page.screenshot({path:join(folder,'picker-'+width+'.png')})
    await openMenu()
    await page.screenshot({path:join(folder,'languages-'+width+'.png')})
    await row('en').click()
    await back.waitFor()
    await page.screenshot({path:join(folder,'regions-'+width+'.png')})
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await closed()
    for (const [i,tag] of tags.entries()) {
      await select(tag)
      const label = messages['Try retwin'][i] ?? 'Try retwin'
      await page.getByText(label,{exact:true}).first().waitFor()
      await fits(tag + ' home ' + width)
      await inViewport(trigger, tag + ' trigger')
    }
  }
  console.log('Passed all 24 choices, Back, keyboard, nine languages at 320, 390 and 1320 px, reload and device default')
  await page.goto(new URL('?example=room#start', url).href)
  const button = name => page.getByRole('button',{name,exact:true}).first()
  await page.locator('.sp-model').waitFor()
  await button('Open workspace').click()
  await openAdvancedTool(page, 'Floor plan')
  await page.locator('.desk').waitFor()
  await page.getByRole('group',{name:'Drawing units'}).getByText('mm',{exact:true}).click()
  for (const [i,tag] of tags.entries()) {
    await select(tag)
    const translate = key => messages[key][i] ?? key
    const units = page.getByRole('group',{name:translate('Drawing units')})
    assert.equal(await units.getByText('mm',{exact:true}).getAttribute('aria-pressed'),'true')
    await fits(tag + ' drawing')
    await button(translate('Field sheet')).click()
    const sheet = page.locator('.field-sheet')
    await sheet.waitFor()
    assert.ok((await sheet.innerText()).includes(translate('Field sheet')))
    const paper = sheet.locator('.paper-size')
    assert.equal(await paper.inputValue(), i===0 ? 'Letter' : 'A4')
    await paper.selectOption('A4')
    await page.emulateMedia({media:'print'})
    assert.equal(await paper.isVisible(), false)
    assert.equal(await trigger.count(), 0)
    assert.ok(await sheet.locator('.fs-page').count() > 0)
    assert.doesNotMatch(await sheet.innerText(),/\{\w+\}/)
    await page.emulateMedia({media:'screen'})
    await sheet.getByRole('button',{name:translate('Close'),exact:true}).click()
  }
  assert.deepEqual(errors, [])
  console.log('Passed in-place language changes in an open metric drawing and nine field sheets with persisted A4')
} catch (e) {
  await page.screenshot({path:join(folder,'failed.png')})
  console.log(await page.locator('body').innerText().then(s => s.slice(0,450)))
  throw e
} finally { await browser.close() }
