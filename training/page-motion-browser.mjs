// Exercise the real links and setup controls on a loopback production preview.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a loopback preview')
const browser = await chromium.launch({
  headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ['--enable-unsafe-swiftshader'],
})
const errors = []

// Scrub both ways along the five runs. The center of the contact shadow
// and the end of the strip must agree in screen space, even on the return.
async function checkWheel(page) {
  const slider = page.locator('.tape-demo input')
  await slider.focus()
  const poses = new Map()
  for (const cm of [120, 240, 400, 640, 726, 785, 820, 860, 915, 955, 915, 820, 400, 120]) {
    const pose = await slider.evaluate(async (input, cm) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, cm)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(requestAnimationFrame)
      const strip = document.querySelector('.laid-tape path:nth-child(2)')
      const end = strip.getPointAtLength(strip.getTotalLength()).matrixTransform(strip.getScreenCTM())
      const roll = document.querySelector('.moving-roll')
      const foot = new DOMPoint().matrixTransform(roll.getScreenCTM())
      const rim = roll.querySelector('circle[stroke="var(--retwin-citron)"]').getBoundingClientRect()
      return {
        gap: Math.hypot(foot.x - end.x, foot.y - end.y),
        upright: rim.top + rim.height / 2 < foot.y - rim.height / 3,
        turn: roll.querySelector('g[transform^="rotate"]').getAttribute('transform'),
      }
    }, cm)
    assert.ok(pose.upright && pose.gap < .05, 'Wheel contact at ' + cm + ' cm')
    if (poses.has(cm)) assert.equal(pose.turn, poses.get(cm))
    poses.set(cm, pose.turn)
  }
  assert.notEqual(poses.get(915), poses.get(955))
}

async function journey(reducedMotion) {
  const page = await browser.newPage({
    viewport: { width: 1350, height: 850 }, serviceWorkers: 'block', locale: 'en-US', reducedMotion,
  })
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(url.href)
  await page.locator('nav .import-action:enabled').waitFor()
  // Observe the handoff before clicking so a slow model load cannot hide a
  // completed transition. A document reload would also lose this observer.
  await page.evaluate(() => {
    window.transfers = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!node.matches?.('.ink-transfer, .start-art')) continue
        const ink = document.getAnimations().some(a =>
          a.id === 'retwin-page' && a.effect.getKeyframes().some(frame => frame.maskPosition))
        window.transfers.push({ ink, inert: node.inert && node.getAttribute('aria-hidden') === 'true' })
      }
    }).observe(document.body, { childList: true })
  })

  const click = (role, name) => () => page.getByRole(role, { name, exact: true }).click()
  async function turn(action, destination, path) {
    await action()
    await page.locator('#root ' + destination).waitFor()
    if (path) assert.equal(page.url(), new URL(path, url).href)
    await page.locator('.ink-transfer, .start-art').waitFor({ state: 'detached' })
    const seen = await page.evaluate(() => window.transfers.splice(0))
    assert.deepEqual(seen, reducedMotion === 'reduce' ? [] : [{ ink: true, inert: true }], destination)
    assert.equal(await page.evaluate(() => document.getAnimations().some(a => a.id === 'retwin-page')), false)
  }

  await turn(click('link', 'About'), '.welcome-about h1', 'about.html')
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://retwin.app/about.html')
  await checkWheel(page)
  await turn(click('link', 'New layout'), '.page-0 .launch', './#start')
  await turn(() => page.goBack(), '.welcome-about h1', 'about.html')
  await turn(() => page.goBack(), '.welcome-home h1', './')
  await turn(() => page.goForward(), '.welcome-about h1', 'about.html')
  await turn(() => page.goForward(), '.page-0 .launch', './#start')
  await turn(click('button', 'Try an example'), '.page-2 .sp-model')
  await page.locator('dialog.rc-preview .rc-sim[data-source="gaussian"] .rc-exit').click()
  await page.evaluate(()=>{window.handoffModel=document.querySelector('.page-2 .sp-model')})
  await click('button','Send to phone')()
  const handoff=page.locator('dialog.phone-handoff[open]')
  await handoff.locator('.phone-symbol svg').waitFor()
  assert.equal(await page.locator('.setup .page-1, dialog.tape-gate[open]').count(),0)
  const fingerprint=await handoff.locator('.phone-ref').innerText()
  await page.waitForTimeout(150)
  assert.equal(await handoff.locator('.phone-ref').innerText(),fingerprint)
  assert.deepEqual(await page.evaluate(()=>window.transfers.splice(0)),[],'The single handoff screen does not replace the working scene')
  if(reducedMotion==='reduce')assert.equal(await handoff.locator('.handoff-path').first().evaluate(el=>getComputedStyle(el).animationName),'none')
  await handoff.getByRole('button',{name:'Close',exact:true}).click()
  await handoff.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.handoffModel===document.querySelector('.page-2 .sp-model')),true)
  await turn(click('button', 'Open workspace'), '.sp-work', './#work')
  await turn(click('button', 'Settings'), '.settings-page h1')
  await page.getByRole('switch', {name:/Floor plan tools/}).check()
  await turn(click('button', 'Floor plan'), '.desk .drawing')
  await turn(click('button', 'Back'), '.settings-page')
  await turn(click('button', 'Session files'), '.step-page')
  await turn(() => page.goBack(), '.settings-page')
  await turn(() => page.goForward(), '.step-page')
  await turn(click('button', 'Done'), '.settings-page')
  await turn(click('button', 'Back'), '.sp-work')
  await page.close()
}

try {
  await journey('no-preference')
  await journey('reduce')
  assert.deepEqual(errors, [])
  console.log('Passed public navigation, history, twin, tape and workspace transitions with and without motion')
} finally {
  await browser.close()
}
