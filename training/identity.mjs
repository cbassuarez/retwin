// From the repository root, run node training/identity.mjs with Playwright
// installed or set PLAYWRIGHT_MODULE to its path (as in the browser checks).
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const wordmark = await readFile('public/retwin.svg', 'utf8')
const mark = wordmark.match(/<path [^>]* d="([^"]+)"/)?.[1]
if (!mark) throw Error('Missing retwin symbol')
const font = async name => (await readFile(
  `node_modules/@fontsource/ibm-plex-${name}/files/ibm-plex-${name}-latin-500-normal.woff2`
)).toString('base64')
const type = `
@font-face { font-family: Plex; src: url(data:font/woff2;base64,${await font('sans')}); font-weight: 500 }
@font-face { font-family: Mono; src: url(data:font/woff2;base64,${await font('mono')}); font-weight: 500 }
`

// Borrow the actual projection and guide drawings in their settled SSR pose.
async function drawings(page) {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const { render } = await server.ssrLoadModule('/src/prerender.tsx')
    const svg = selector => page.locator(selector).evaluate(el => el.outerHTML)
    await page.setContent(render('<!--retwin-page-->', 'home'))
    const grid = await svg('.projected-grid')
    const room = await svg('.projected-room')
    await page.setContent(render('<!--retwin-page-->', 'about'))
    return { grid, room, guide: await svg('.about-drawing') }
  } finally {
    await server.close()
  }
}

function cover({grid, room, guide}, about, square) {
  const lines = about ? ['Walk the room', 'at full scale.'] : ['Your 3D files,', 'at full scale.']
  return `<style>
    ${type}
    body { --retwin-paper:#f8f7f1; --retwin-blueprint:#0059bd; --retwin-citron:#bef21a;
      color:var(--retwin-paper); background:var(--retwin-blueprint);
      margin:0; overflow:hidden; font:500 80px/1.04 Plex }
    .num { font-family:Mono }
    .raking-light { display:none }
    .art { position:absolute; width:595px; height:588px; top:21px; right:28px }
    .art svg { position:absolute; width:100%; height:100%; overflow:visible }
    .art .about-drawing { width:105%; left:-2% }
    .ink { position:absolute; inset:0; background:linear-gradient(90deg,#0059bdd1 0%,#0059bdc2 39%,transparent 61%) }
    header { position:absolute; top:74px; left:72px; width:246px }
    h1 { position:absolute; left:68px; top:232px; font:inherit; letter-spacing:-.056em; margin:0 }
    span { display:block; color:var(--retwin-citron) }
    .measure { display:flex; position:absolute; left:76px; width:443px; top:534px; height:1px;
      justify-content:space-between; align-items:center; background:#f8f7f191 }
    .measure::before,.measure::after { content:''; width:2px; height:22px; background:currentColor; transform:skew(-36deg) }
    @media (aspect-ratio:1/1) {
      .art { width:745px; height:735px; top:210px; right:168px }
      .ink { background:linear-gradient(#0059bdce,transparent 42%) }
      header { left:78px; width:292px }
      h1 { display:none }
      .measure { left:424px; width:574px; top:108px }
    }
  </style>
  <div class="art">${grid}</div><div class="ink"></div>
  <div class="art">${about ? guide : room}</div>
  <header>${wordmark}</header>
  ${square ? '' : `<h1>${lines[0]}<span>${lines[1]}</span></h1>`}
  <div class="measure"></div>`
}

// The two offset pieces of tape are the same cuts as the wordmark. The
// Android maskable variant fits even the far tips inside the safe circle.
function tile(size, maskable) {
  const small = size <= 48
  const scale = maskable ? 4.4 : small ? 5.45 : 5.1
  const center = maskable ? 34.5 : 32
  return `<style>body{margin:0}</style><svg width="${size}" height="${size}" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="blue" x2=".48" y2="1">
        <stop stop-color="#1377e0"/><stop offset=".48" stop-color="#0059bd"/><stop offset="1" stop-color="#004296"/>
      </linearGradient>
      <linearGradient id="paper" x2=".72" y2="1">
        <stop stop-color="white"/><stop offset=".56" stop-color="#f8f7f1"/><stop offset="1" stop-color="#dee8ef"/>
      </linearGradient>
      <linearGradient id="tape" x2=".7" y2="1">
        <stop stop-color="#e5ff83"/><stop offset=".6" stop-color="#bef21a"/><stop offset="1" stop-color="#9dd50c"/>
      </linearGradient>
      <filter id="cast" x="-40%" y="-40%" width="180%" height="180%">
        <feDropShadow dx="0" dy="2.1" stdDeviation="2.2" flood-color="#002b6a" flood-opacity=".57"/>
      </filter>
      <filter id="lift" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx=".3" dy=".85" stdDeviation=".93" flood-color="#003b52" flood-opacity=".53"/>
      </filter>
      <path id="cut" d="${mark}"/>
    </defs>
    <rect width="512" height="512" fill="url(#blue)"/>
    <g transform="translate(256 256) scale(${scale}) translate(-${center} -${center})" filter="${small ? 'none' : 'url(#cast)'}">
      <use href="#cut" transform="translate(6.5 6.5)" fill="url(#tape)"/>
      <use href="#cut" fill="url(#paper)" filter="${small ? 'none' : 'url(#lift)'}"/>
    </g>
  </svg>`
}

// Set RETWIN_URL to a local production preview to refresh the native install
// gallery. Use a clean context and the shipped example, never a saved project.
async function gallery(browser, url) {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw Error('Use a loopback preview')
  await mkdir('public/install', {recursive:true})
  for (const [name, width, height] of [['phone', 390, 844], ['desktop', 1280, 800]]) {
    const page = await browser.newPage({
      viewport: { width, height }, isMobile: name === 'phone', hasTouch: name === 'phone',
      locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value:true}))
    await page.goto(url.href)
    const start = page.getByRole('link', { name: 'New layout', exact: true })
    await start.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({path: 'public/install/' + name + '.png'})
    // This image illustrates the five-wall drawing linked from About.
    await page.goto(new URL('?example=room#start', url).href)
    await page.locator('.sp-model canvas:visible').first().waitFor()
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({path: 'public/install/' + name + '-room.png', animations: 'disabled'})
    await page.close()
  }
}

const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader'], executablePath: process.env.PLAYWRIGHT_EXECUTABLE})
try {
  const page = await browser.newPage()
  async function save(name, width, height, html) {
    await page.setViewportSize({width, height})
    await page.setContent('<!doctype html>' + html)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({path: 'public/' + name + '.png'})
  }
  await mkdir('public/share', {recursive:true})
  const art = await drawings(page)
  for (const [slug, about] of [['retwin', false], ['guide', true]]) {
    await save('share/' + slug, 1200, 630, cover(art, about, false))
    await save('share/' + slug + '-square', 1080, 1080, cover(art, about, true))
  }
  for (const size of [32,180,192,512]) {
    await save('icon-' + size, size, size, tile(size, false))
  }
  await save('icon-maskable', 512, 512, tile(512, true))
  if (process.env.RETWIN_URL) await gallery(browser, new URL(process.env.RETWIN_URL))
} finally {
  await browser.close()
}
