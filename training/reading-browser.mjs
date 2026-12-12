// Run against a local production preview. Playwright is an optional QA dependency.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const base = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Use a loopback preview')
const folder = mkdtempSync(join(tmpdir(), 'retwin-reading-'))
console.log('Reading checks', folder)
const fixture = join(folder, 'articles.cjs')
await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `export { readingFiles } from './src/app/reading/paths'
      export { exampleRoomObj } from './src/lib/exampleRoom'
      export { articles, blogTitle, posts } from './src/app/reading/content'`,
  },
  bundle:true, platform:'node', outfile:fixture,
})
const { readingFiles, articles, blogTitle, posts, exampleRoomObj } = require(fixture)
const tags = ['en-US', 'de-DE', 'fr-FR', 'ja-JP', 'es-MX', 'pt-BR']
const url = key => new URL(readingFiles[key], base).href
const text = value => value.replace(/\s+/g, ' ').trim()
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE})
const errors = []

async function open(javaScriptEnabled) {
  const page = await browser.newPage({
    javaScriptEnabled, locale:'en-US', reducedMotion:'reduce', viewport:{width:390,height:844},
    serviceWorkers:javaScriptEnabled ? 'allow' : 'block',
  })
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(12000)
  return page
}

async function check(page, key, language = 0) {
  const title = (key === 'blog' ? blogTitle : articles[key].title)[language]
  const main = page.locator('.reading-page main')
  await main.waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'), tags[language])
  assert.equal(text(await main.locator('h1').textContent()), text(title), key + ' heading')
  assert.equal(new URL(page.url()).pathname, new URL(url(key)).pathname)
  assert.doesNotMatch(await main.innerText(), /\{\w+\}|\[\[|\]\]/)
  const planner = main.locator('.reading-end a[href$="#start"]')
  assert.equal(new URL(await planner.getAttribute('href'), page.url()).pathname, new URL('./',base).pathname)
  if (key === 'blog') {
    for (const post of posts) {
      assert.ok(text(await main.textContent()).includes(text(articles[post].title[language])))
      await main.locator('a[href*="' + readingFiles[post] + '"]').first().waitFor()
    }
  } else {
    for (const section of articles[key].sections) {
      const heading = main.locator('section#' + section.id + ' h2')
      assert.ok(text(await heading.textContent()).includes(text(section.title[language])), key + ' ' + section.id)
    }
  }
}

async function select(page, tag) {
  await page.locator('button.language-menu:visible').click()
  const menu = page.locator('.language-choices')
  const code = tag.split('-')[0]
  if (!['ja','pt'].includes(code)) await menu.locator('[data-language="' + code + '"]').click()
  await menu.locator('[data-locale="' + tag + '"]').click()
  await menu.waitFor({state:'hidden'})
  await page.waitForFunction(lang => document.documentElement.lang === lang, tag)
}

async function fit(page, name) {
  const width = await page.evaluate(async () => {
    await document.fonts.ready
    return document.documentElement.scrollWidth
  })
  assert.ok(width <= page.viewportSize().width, name + ' overflowed to ' + width + 'px')
  const clipped = await page.locator('.reading-page header a, .reading-page h1, .reading-page button, .reading-index a span, .reading-page .mitre, .reading-compare table').evaluateAll(nodes =>
    nodes.filter(n => n.clientWidth && (n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > innerWidth + 1))
      .map(n => n.className + ' ' + n.innerText))
  assert.deepEqual(clipped, [], name + ' clipped controls')
}

async function interact(page, key) {
  const demo = page.locator('.reading-demo').first()
  const state = () => demo.evaluate(el => [el.innerText, el.querySelector('svg')?.innerHTML])
  if (posts.includes(key)) {
    const controls = demo.locator('button')
    assert.ok(await controls.count() > 1)
    await controls.first().click()
    const before = await state()
    await controls.last().click()
    assert.notDeepEqual(await state(), before, key + ' comparison must change')
    assert.equal(await controls.last().getAttribute('aria-pressed'), 'true')
    await controls.first().click()
  }
}

async function noScript(page) {
  for (const key of Object.keys(readingFiles)) {
    const response = await page.goto(url(key))
    assert.ok(response.ok())
    await check(page, key)
    assert.equal(await page.locator('.needs-script:visible, .language-menu:visible, .reading-page a[href$="#start"]:visible').count(),0)
    await fit(page, key + ' without JavaScript')
    const canonical = await page.locator('link[rel=canonical]').getAttribute('href')
    assert.equal(canonical, 'https://retwin.app/' + readingFiles[key])
    if (key === 'blog') continue
    const section = articles[key].sections[1].id
    await page.goto(url(key) + '#' + section)
    const target = page.locator('#' + section)
    await target.waitFor()
    const box = await target.boundingBox()
    assert.ok(box && box.y < page.viewportSize().height && box.y + box.height > 0, 'Static anchor ' + section)
  }
  await page.goto(base.href)
  for (const key of ['blog', 'howTo']) {
    await page.locator('a[href*="' + readingFiles[key] + '"]:visible').first().click()
    await check(page, key)
    await page.goBack()
  }
  for (const post of posts) {
    await page.goto(url('blog'))
    await page.locator('main a[href*="' + readingFiles[post] + '"]').first().click()
    await check(page, post)
    await page.locator('.reading-end a[href*="' + readingFiles.howTo + '"]').click()
    await check(page, 'howTo')
  }
  console.log('Passed static articles, section links, canonical URLs and discovery without JavaScript')
}

async function localized(page) {
  for (const key of Object.keys(readingFiles)) {
    await page.goto(url(key))
    await check(page, key)
    await interact(page, key)
    for (const [index, tag] of tags.entries()) {
      if (index) await select(page, tag)
      await check(page, key, index)
      for (const width of [320,390,1320]) {
        await page.setViewportSize({width, height:width === 320 ? 568 : 860})
        await fit(page, key + ' ' + tag + ' ' + width)
        if ((index === 0 && width !== 320) || (tag === 'de-DE' && width === 320)) {
          await page.screenshot({fullPage:true, path:join(folder, key + '-' + tag + '-' + width + '.png')})
        }
      }
    }
    await select(page, 'en-US')
  }
  console.log('Passed all five documents in six languages at 320, 390 and 1320 px and all three interactive tools')
}

async function offline(page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {timeout:45000})
  await page.context().setOffline(true)
  for (const key of ['blog', ...posts, 'howTo']) {
    const response = await page.goto(url(key))
    assert.ok(response.ok() && response.fromServiceWorker(), key + ' must open from the offline shell')
    await check(page, key)
  }
  await page.locator('.reading-end a[href$="#start"]').click()
  await page.getByRole('button', {name:'Try an example'}).waitFor()
  assert.equal(new URL(page.url()).pathname, new URL('./',base).pathname)
  assert.equal(new URL(page.url()).hash, '#start')
  console.log('Passed offline reading and the link back to setup')
}

async function plannerLinks(page) {
  // Follow the same links as a visitor. A demo must open a real outline,
  // consume only its own parameter and leave a fresh setup on reload.
  await page.goto(url('walkthrough') + '?lang=en-US')
  await page.locator('.reading-hero a[href*="example=room"]').click()
  await page.locator('.setup .page-2').waitFor()
  assert.match(await page.locator('.setup-track').innerText(), /Example room/i)
  const dest = new URL(page.url())
  assert.equal(dest.search, '?lang=en-US')
  assert.equal(dest.hash, '#start')
  await page.reload()
  await page.getByRole('button', {name:'Try an example'}).waitFor()
  for (const post of ['scan','model']) {
    await page.goto(url(post))
    await page.locator('.reading-inline-actions a[href$="#start"]').click()
    await page.getByRole('button', {name:'Open scan'}).waitFor()
  }
  await page.goto(url('howTo'))
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.reading-hero a[download]').click()])
  assert.equal(file.suggestedFilename(), 'Example room.obj')
  assert.equal(readFileSync(await file.path(),'utf8'), exampleRoomObj())
  console.log('Passed article to real sample, file import entry points and guide OBJ download')
}

async function compareAndPrint(page) {
  await page.goto(url('scan'))
  const inputs = page.locator('.reading-compare input')
  const results = page.locator('.reading-compare output')
  for (const [i, n] of [4000,4080,3000,3060,5000,5100].entries()) await inputs.nth(i).fill(String(n))
  assert.deepEqual(await results.allTextContents(), ['+2%','+2%','+2%'])
  await inputs.nth(5).fill('10000')
  await page.locator('.reading-compare [role=alert]').waitFor()
  assert.deepEqual(await results.allTextContents(), ['—','—','—'])
  await inputs.nth(5).fill('50mm')
  assert.equal(await inputs.nth(5).getAttribute('aria-invalid'), 'true')
  await page.locator('.reading-compare button').click()
  assert.equal(await inputs.first().inputValue(), '')
  await select(page, 'fr-FR')
  await inputs.first().fill('3,0')
  await inputs.nth(1).fill('2,94')
  assert.match(await results.first().innerText(), /-2\s*%/)
  await select(page, 'en-US')
  await page.emulateMedia({media:'print'})
  for (const key of ['howTo', ...posts]) {
    await page.goto(url(key))
    await page.locator('.reading-text section p').last().waitFor()
    assert.equal(await page.locator('.reading-compare:visible, .reading-actions:visible').count(), 0)
    if (key === 'howTo') await page.pdf({path:join(folder,'guide.pdf'), format:'Letter'})
  }
  await page.emulateMedia({media:'screen'})
  console.log('Passed relative differences, invalid measurements, comma decimals and print layouts')
}

let page
try {
  page = await open(false)
  await noScript(page)
  await page.close()
  page = await open(true)
  await localized(page)
  await compareAndPrint(page)
  await plannerLinks(page)
  await offline(page)
  assert.deepEqual(errors, [])
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({path:join(folder,'failed.png')}).catch(() => {})
  throw error
} finally {
  await browser.close()
}
