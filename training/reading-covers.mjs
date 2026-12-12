// Reuse each prerendered page's real wordmark, heading and drawing. Run
// against a production preview before rebuilding with updated public assets.
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { readingFiles } from '../src/app/reading/paths.ts'

const base = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
if (!['127.0.0.1','localhost','[::1]'].includes(base.hostname)) throw Error('Use a loopback preview')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE})
const style = `
  .reading-page { padding:0 62px; height:100vh; }
  .reading-page > header { height:140px; gap:42px; }
  .reading-page .app-brand img { width:224px; height:auto; }
  .reading-page .about-grid { height:100vh; }
  .reading-page nav, .reading-actions, .reading-end, article .reading-paper, .reading-intro,
  .reading-mast > p, .reading-tile > div + div, .reading-demo > :not(svg),
  .language-menu, .turn-controls { display:none }
  .reading-page .reading-kicker { font-size:21px; }
  .reading-page h1 { margin:24px 0 0; font-size:59px; text-wrap:balance; }
  .reading-hero { height:420px; gap:20px; grid-template-columns:1fr 1fr; padding:0 }
  .reading-mast { display:block; padding:12px 0 0; }
  .reading-mast h1 { font-size:76px; }
  .reading-paper,.reading-plate { padding:0; background:transparent; box-shadow:none; }
  .reading-posts { padding-top:44px; }
  .reading-tile { display:block; }
  @media (aspect-ratio:1/1) {
    .reading-hero { display:flex; flex-direction:column; align-items:start; height:auto; gap:52px; padding-top:54px; }
    .reading-page h1 { font-size:77px; }
    .reading-page .reading-demo, .reading-page .placement-demo { align-self:center; width:770px; max-width:100%; }
    .reading-mast { padding-top:86px; }
    .reading-mast h1 { font-size:104px; }
    .reading-mast > p { display:block; font-size:36px; margin-top:42px; }
    .reading-posts { padding-top:98px; gap:20px; }
  }`
try {
  await mkdir('public/share',{recursive:true})
  const page = await browser.newPage({locale:'en-US', reducedMotion:'reduce', serviceWorkers:'block'})
  page.setDefaultTimeout(8000)
  for (const file of Object.values(readingFiles)) {
    const response = await page.goto(new URL(file,base).href)
    if (!response.ok()) throw Error('Missing ' + file)
    console.log(file)
    await page.addStyleTag({content:style})
    for (const [width,height,suffix] of [[1200,630,''],[1080,1080,'-square']]) {
      await page.setViewportSize({width,height})
      await page.evaluate(async () => { await document.fonts.ready })
      for (const el of await page.locator('h1,.reading-demo > svg,.placement-demo > svg,.reading-plate svg').all()) {
        const box = await el.boundingBox()
        if (!box || box.y + box.height > height - 20) throw Error('Check crop on ' + file)
      }
      await page.screenshot({path:'public/share/' + file.replace('.html',suffix + '.png')})
    }
  }
} finally {
  await browser.close()
}
