// Local end-to-end test. Supply PLAYWRIGHT_MODULE and JSQR_MODULE for stand-alone QA.
// No camera access. Read the QR pixels actually displayed by the desktop browser.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const readQR = require(process.env.JSQR_MODULE || 'jsqr')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
const out = mkdtempSync(join(tmpdir(),'retwin-handoff-'))
console.log('Screens', out)
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
const errors = []
async function open(mobile = false) {
  const page = await browser.newPage({
    viewport:mobile ? {width:390,height:844} : {width:1360,height:864},
    hasTouch:mobile, isMobile:mobile, locale:'en-US', reducedMotion:mobile?'reduce':'no-preference',serviceWorkers:'block',
  })
  page.setDefaultTimeout(20000)
  page.on('pageerror', err=>{console.error(err.message); errors.push(err.message)})
  return page
}
const button = (p,name)=>p.getByRole('button',{name,exact:true})
async function shot(page,name) {
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:join(out,name+'.png'), animations:'disabled'})
  console.log(name)
}
async function qr(page) {
  const svg = page.locator('dialog.phone-card .phone-symbol svg')
  await svg.waitFor()
  const png = await svg.screenshot({animations:'disabled'})
  const {data,w,h} = await page.evaluate(async bytes=>{
    const img = await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}))
    const ctx = new OffscreenCanvas(img.width,img.height).getContext('2d')
    ctx.drawImage(img,0,0)
    return {data:Array.from(ctx.getImageData(0,0,img.width,img.height).data),w:img.width,h:img.height}
  }, [...png])
  const result = readQR(new Uint8ClampedArray(data),w,h)
  assert.ok(result,'The displayed QR must scan')
  const link = new URL(result.data)
  assert.equal(link.origin,url.origin)
  assert.ok(link.hash.startsWith('#receive=1.'))
  return link.href
}

try {
  const desk = await open()
  await desk.goto(new URL('#start',url).href)
  await button(desk,'Try an example').click()
  const sim = desk.locator('.rc-sim[data-source="gaussian"]')
  await sim.locator('.rc-tray:enabled').click()
  await sim.locator('.rc-accept:enabled').waitFor()
  await shot(desk,'placed')
  await sim.locator('.rc-roll').click()
  const pick = desk.locator('dialog.tape-gate[open]')
  await button(pick,'0.945 in, 24 mm').click()
  await shot(desk,'change')
  await button(pick,'Use this roll').click()
  await pick.waitFor({state:'hidden'})
  assert.equal(await sim.getAttribute('data-tray'),'false')
  await sim.locator('.rc-accept:enabled').waitFor()
  await shot(desk,'retaped')
  await sim.locator('.rc-accept').click()
  await sim.locator('.rc-roll').waitFor({state:'hidden'})
  await shot(desk,'locked')
  await sim.locator('.rc-exit').click()
  await button(desk,'Send to phone').click()
  assert.equal(await desk.locator('.setup-roll figcaption .num').innerText(),'0.945 in')
  await desk.waitForTimeout(1000)
  await shot(desk,'roll')
  await button(desk,'Show QR code').click()
  const link = await qr(desk)
  await shot(desk,'sender')
  const code = await desk.locator('.phone-ref').innerText()
  await button(desk.locator('.phone-card'),'Close').click()
  await button(desk,'Show QR code').click()
  assert.notEqual(await qr(desk),link)
  await button(desk.locator('.phone-card'),'Close').click()
  const phone = await open(true)
  await phone.goto(link)
  await button(phone,'Open layout').waitFor()
  assert.equal(new URL(phone.url()).hash,'')
  assert.equal(await phone.locator('.phone-ref').innerText(),code)
  await shot(phone,'receiver')
  await button(phone,'Open layout').click()
  await phone.waitForURL('**/#work')
  await phone.locator('.sp-work,.desk').first().waitFor()
  await button(phone,'Choose tape').waitFor()
  await shot(phone,'workspace')
  await button(phone,'Choose tape').tap()
  const gate = phone.locator('.tape-gate')
  assert.equal(await gate.locator('figcaption .num').innerText(),'0.945 in')
  await button(gate,'1.89 in, 48 mm').tap()
  await shot(phone,'received-tape')
  await button(gate,'Preview placement').tap()
  const copy = phone.locator('.rc-sim[data-source="gaussian"]')
  await copy.locator('.rc-tray:enabled').tap()
  await copy.locator('.rc-accept:enabled').waitFor()
  await shot(phone,'received-exhibit')
  await phone.close()

  const handset = await open(true)
  await handset.goto(new URL('#start',url).href)
  await button(handset,'Try an example').tap()
  await button(handset,'Preview placement').waitFor()
  await shot(handset,'mobile')
  await button(handset,'Preview placement').tap()
  const model = handset.locator('.rc-sim[data-source="gaussian"]')
  await model.locator('.rc-tray:enabled').tap()
  await model.locator('.rc-accept:enabled').waitFor()
  await shot(handset,'mobile-placement')
  await model.locator('.rc-roll').tap()
  await shot(handset,'mobile-tape')
  await handset.locator('.tape-gate .model-open').tap()
  await handset.locator('.roll-library .tape-row').filter({hasText:'Pro Gaff'}).first().tap()
  await handset.getByRole('radio',{name:'Fluorescent Yellow',exact:true}).tap()
  await button(handset,'Use this roll').tap()
  await handset.locator('dialog.tape-gate').waitFor({state:'hidden'})
  assert.equal(await model.getAttribute('data-tray'),'false')
  await model.locator('.rc-accept:enabled').waitFor()
  assert.equal(await model.locator('.rc-roll path').getAttribute('fill'),'rgb(207,220,4)')
  await shot(handset,'mobile-new-tape')
  await model.locator('.rc-exit').tap()
  assert.equal(await handset.locator('.setup-roll figcaption strong').innerText(),'Fluorescent Yellow')
  await handset.close()
  await desk.close()

  // Same 32.4 mm step and sloping section as the floor review, in metric units.
  const review = await browser.newPage({locale:'en-GB',viewport:{width:1360,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  review.on('pageerror', err=>errors.push(err.message))
  const rise=.0324
  const vertices=[[-2,0,0],[2,0,0],[2,0,2],[-2,0,2],[-2,2.7,0],[2,2.7,0],[2,2.7,2],[-2,2.7,2],
    [1,0,0],[1,0,2],[1,rise,0],[2,rise,0],[2,rise,2],[1,rise,2],[-1,0,1],[1,0,1],[1,.2,1.2],[-1,.2,1.2]]
  const faces=[[1,2,6,5],[2,3,7,6],[4,1,5,8],[1,9,10,4],[11,12,13,14],[15,16,17,18]]
  await review.goto(new URL('#start',url).href)
  await review.locator('.setup input[type=file][accept*=".obj"]').setInputFiles({
    name:'Gallery.obj',mimeType:'text/plain',
    buffer:Buffer.from(['# units: meters',...vertices.map(v=>'v '+v.join(' ')),...faces.map(f=>'f '+f.join(' '))].join('\n')),
  })
  const warning = review.locator('.scan-warning')
  await button(warning,'Inspect edge').waitFor()
  await review.locator('.sp-model').waitFor()
  await shot(review,'floor-review')
  await warning.screenshot({path:join(out,'warning.png')})
  assert.match(await warning.innerText(),/32.4 mm/)
  assert.equal(await warning.locator('details').getAttribute('open'),null)
  await warning.locator('summary').click()
  assert.match(await warning.innerText(),/middle 80%/)
  await button(warning,'Inspect edge').click()
  await review.locator('.sp-edge').waitFor()
  await button(warning,'Done').click()
  await review.locator('.sp-edge').waitFor({state:'hidden'})
  await button(review,'Send to phone').click()
  await button(review,'Show QR code').click()
  const flagged = await qr(review)
  const recipient = await open(true)
  await recipient.goto(flagged)
  await recipient.locator('.phone-warning').waitFor()
  assert.match(await recipient.locator('.phone-warning').innerText(),/Preview only/)
  assert.deepEqual(errors,[])
  console.log('Passed example placement, live roll changes, locked state, new QR, reference, import and mobile placement.')
} finally { await browser.close() }
