// Run against a production preview. Use the same optional Playwright setup as browser.mjs.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAdvancedTool } from './settings-navigation.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const output = mkdtempSync(join(tmpdir(), 'retwin-handoff-'))
const fixture = join(output, 'handoff.cjs')
await build({ stdin: { contents: `
  export { catalogs } from './src/i18n'
  export { translate } from './src/i18n/core'
  export { planRevision, validHandoff } from './src/lib/lineage'
  export { checkResult } from './src/lib/checks'
`, resolveDir: process.cwd() }, outfile: fixture, bundle: true, platform: 'node' })
const { catalogs, translate, planRevision, validHandoff, checkResult } = require(fixture)
const messages = Object.assign(Object.create(null), ...catalogs)
const es = key => translate(messages, 'es-ES', key)
const de = key => translate(messages, 'de-DE', key)
const errors = []
const browser = await chromium.launch({
  headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader']
})
let active
async function open(locale, mobile) {
  const p = await browser.newPage({ locale, reducedMotion: 'reduce', isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 880 } })
  p.on('pageerror', e => errors.push(e.message))
  p.setDefaultTimeout(30000)
  active = p
  return p
}
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const text = (page, name) => page.getByText(name, { exact: true }).first()
async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  const path = join(output, file.suggestedFilename())
  await file.saveAs(path)
  const session = JSON.parse(readFileSync(path, 'utf8'))
  assert.ok(validHandoff(session))
  return { path, session }
}
async function offline(page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  await page.context().setOffline(true)
  await page.reload()
  assert.equal(await page.evaluate(() => navigator.onLine), false)
}
try {
  const desk = await open('en-US', false)
  await desk.goto(new URL('?example=room#start', url).href)
  assert.equal(await desk.locator('html').getAttribute('lang'), 'en-US')
  await button(desk, 'Send to phone').click()
  await desk.locator('dialog.phone-handoff[open]').waitFor()
  assert.equal(await desk.locator('dialog.tape-gate[open], .setup .page-1').count(),0)
  assert.equal(await button(desk, 'Show QR code').count(),0)
  const { path, session: plan } = await download(desk, 'Download plan')
  assert.equal(plan.attributes.handoff.kind, 'plan')
  assert.equal(plan.attributes.units, 'in')
  assert.ok(plan.features.layout.properties.lines.some(line => line.label))
  await button(desk, 'Close').click()
  await desk.locator('.page-2 .sp-model').waitFor()
  await button(desk, 'Open workspace').click()
  await desk.locator('.app-session').waitFor()
  console.log('Sent English inch plan', plan.attributes.name)

  const phone = await open('es-ES', true)
  await phone.goto(url + '#home')
  await offline(phone)
  await phone.locator('.import-action:enabled').first().waitFor()
  await phone.locator('input[type=file][accept*="json"]').first().setInputFiles(path)
  await button(phone, es('Settings')).waitFor()
  assert.equal(await phone.locator('html').getAttribute('lang'), 'es-ES')
  assert.equal(await phone.locator('.app-session').innerText(), plan.attributes.name)
  assert.notEqual(es(plan.attributes.name), plan.attributes.name, 'The example label must also be a translatable UI phrase')
  const click = label => button(phone, es(label)).click()
  await openAdvancedTool(phone, 'Placement tools', es)
  await text(phone, es('Advanced · Measure by hand')).click()
  await click('Switch to millimeters')
  await click('Switch to inches')
  await text(phone, es('Advanced · Printed tags')).click()
  await click('Survey with floor tags')
  await click('Enter measured positions')
  const rows = phone.locator('.room-scroll details .room-row')
  const inches = mm => String(mm / 25.4)
  const positions = [[27,0,0], [34,1200,0], [48,0,900], [55,1200,900]]
  for (const [index, [id, x, z]] of positions.entries()) {
    const fields = rows.nth(index).locator('input')
    await fields.nth(0).fill(String(id))
    if (!index) continue
    await fields.nth(1).fill(inches(x))
    await fields.nth(2).fill(inches(z))
  }
  const span = phone.getByPlaceholder(es('Measure independently'))
  await span.fill(inches(1510))
  const warning = es('Check the longest span with a tape measure. Adjust the coordinates or scan again if it disagrees.')
  assert.match(warning, /cinta métrica/)
  await phone.locator('.room-page [role=alert]').filter({ hasText: warning }).first().waitFor()
  assert(await button(phone, es('Confirm placement')).isDisabled())
  await span.fill(inches(1500))
  await phone.locator('.room-accept input').check()
  await click('Confirm placement')
  await phone.locator('.room-page').waitFor({ state: 'hidden' })
  await phone.reload()
  await openAdvancedTool(phone, 'Placement tools', es)
  await text(phone, es('Advanced · Printed tags')).click()
  await phone.locator('.rg').getByRole('button', { name: es('Edit placement'), exact: true }).click()
  assert.equal(await rows.first().locator('input').first().inputValue(), '27')
  await phone.locator('.room-page').getByRole('button', { name: es('Back'), exact: true }).click()
  await phone.locator('.rg header button').click()
  await phone.locator('.settings-page .setup-bottom button').click()
  await phone.locator('.app-session').click()
  const { path: reportPath, session: report } = await download(phone, es('Return field report'))
  console.log('Returned Spanish report offline after rejecting a bad span and reloading')
  const h = report.attributes.handoff
  assert.equal(h.kind, 'report')
  assert.equal(h.revision, plan.attributes.handoff.revision)
  assert.equal(h.planId, plan.attributes.handoff.planId)
  assert.equal(h.reportRevision, planRevision(report))
  assert.equal(h.reportRevision, h.revision)
  assert.equal(report.attributes.units, plan.attributes.units)
  assert.equal(report.attributes.name, plan.attributes.name)
  assert.deepEqual(report.features.layout.properties.lines, plan.features.layout.properties.lines)
  assert.deepEqual(report.features.key, plan.features.key)
  const map = report.features.site.properties.floorMap
  assert(Math.abs(map.baseline - 1.5) < 1e-9)
  assert.equal(map.marks.length, positions.length)
  for (const [index, [id, x, z]] of positions.entries()) {
    const mark = map.marks[index]
    assert.equal(mark.id, id)
    assert(Math.abs(mark.x - x / 1000) < 1e-9 && Math.abs(mark.z - z / 1000) < 1e-9)
  }
  assert.equal(checkResult(report).pass, false)
  assert.equal(checkResult(report).fail, false)

  // The original profile retains the source plan. Change only its display language.
  active = desk
  await desk.goto(url + '?lang=de-DE#home')
  await offline(desk)
  await desk.locator('.import-action:enabled').first().waitFor()
  await desk.locator('input[type=file][accept*="json"]').first().setInputFiles(reportPath)
  await text(desk, de('Open local plan')).waitFor()
  await text(desk, de('The revision matches the local plan.')).waitFor()
  assert.equal(await desk.locator('html').getAttribute('lang'), 'de-DE')
  assert.equal(await desk.locator('.report-review h1').innerText(), plan.attributes.name)
  await text(desk, 'Unvollständig').waitFor()
  await text(desk, de('No tape checks in this report.')).waitFor()
  await button(desk, de('Open local plan')).click()
  await desk.locator('.app-session').waitFor()
  assert.equal(await desk.locator('.app-session').innerText(), plan.attributes.name)
  assert.deepEqual(errors, [])
  console.log('Passed German read-only review, original labels, geometry, units and incomplete checks')
} catch (error) {
  console.error('Artifacts', output, errors, active?.url(), (await active?.locator('body').innerText())?.slice(-1200))
  throw error
} finally {
  await browser.close()
}
