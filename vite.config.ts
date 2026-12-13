import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { screenAssets } from './src/app/screenAssets'
import { pages, publicFiles } from './src/app/reading/paths'

function labelReader(): Plugin {
  // Serve the same local assets in development and in self-contained builds.
  const files:Record<string,string> = {
    'worker.min.js':'tesseract.js/dist/worker.min.js',
    'core.js':'tesseract.js-core/tesseract-core-lstm.wasm.js',
    'eng.traineddata.gz':'@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  }
  return {
    name:'retwin-label-reader',
    configureServer(server) {
      server.middlewares.use('/roll-reader',(req,res,next)=>{
        const name=req.url?.slice(1)??''
        if(!Object.hasOwn(files,name))return next()
        res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':'application/octet-stream')
        res.end(readFileSync('node_modules/'+files[name]))
      })
    },
    generateBundle() {
      for (const [name,path] of Object.entries(files))
        this.emitFile({type:'asset',fileName:'roll-reader/'+name,source:readFileSync('node_modules/'+path)})
    }
  }
}

function publicPages(): Plugin {
  const pageFor = (url?: string) => pages.find(id => '/' + publicFiles[id] === url?.split('?')[0])
  return {
    name: 'retwin-public-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (pageFor(req.url)) req.url = req.url?.replace(/^[^?]+/, '/index.html')
        next()
      })
    },
    transformIndexHtml: {
      order: 'post',
      async handler(template, ctx) {
        if (!ctx.server || ctx.path !== '/index.html') return
        const { render } = await ctx.server.ssrLoadModule('/src/prerender.tsx')
        return render(template, pageFor(ctx.originalUrl) ?? 'home')
      },
    },
    generateBundle: {
      order: 'post',
      async handler(_, bundle) {
        const entry = bundle['index.html']
        if (entry?.type !== 'asset') throw Error('Missing HTML template')
        const server = await createServer({
          configFile: false,
          server: { middlewareMode: true, ws: false, watch: null },
          optimizeDeps: { noDiscovery: true },
        })
        try {
          const { render } = await server.ssrLoadModule('/src/prerender.tsx')
          // Tell the predictor the final hashed filenames without inserting
          // eager hints. Only one level of small, static imports is eligible.
          const hints: Record<string, string[]> = {}
          for (const [key, name] of Object.entries(screenAssets)) {
            const chunk = Object.values(bundle).find(item =>
              item.type === 'chunk' && item.facadeModuleId?.endsWith('/src/app/' + name + '.tsx'))
            if (chunk?.type !== 'chunk') continue
            const shared = chunk.imports.filter(file => {
              const dep = bundle[file]
              return dep?.type === 'chunk' && !dep.isEntry && dep.code.length < 24000
            })
            hints[key] = [chunk.fileName, ...chunk.viteMetadata?.importedCss ?? [], ...shared]
          }
          const data = JSON.stringify(hints).replaceAll('<', '\\u003c')
          const template = entry.source.toString().replace('</head>',
            '<script type="application/json" id="screen-assets">' + data + '</script></head>')
          entry.source = render(template, 'home')
          for (const page of pages) if (page !== 'home') {
            this.emitFile({ type: 'asset', fileName: publicFiles[page], source: render(template, page) })
          }
        } finally {
          await server.close()
        }
      },
    },
  }
}

/**
 * Loading, from the build output:
 * - preload the five Latin font files the first screen draws with (checked with document.fonts:
 *   IBM Plex Sans 400/500/600, IBM Plex Mono 400/500). Other subsets load only if a page needs them.
 * - sw.js: precache the app shell (index.html, every JS chunk and worker, CSS, the Latin fonts,
 *   the icon and manifest) so the app opens in a shop with no network. Vite already adds
 *   modulepreload for the entry's static imports; three.js, the scan loaders and the Twin step are
 *   lazy chunks, precached but not preloaded.
 */
const legalPages = ['privacy.html', 'terms.html']
function shell(): Plugin {
  const FONT = /ibm-plex-(sans|mono)-latin-(\d+)-normal-[^/]*\.woff2$/
  const FIRST = new Set(['sans-400', 'sans-500', 'sans-600', 'mono-400', 'mono-500'])
  return {
    name: 'retwin-shell',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle) return []
        return Object.keys(ctx.bundle)
          .filter((f) => { const m = FONT.exec(f); return !!m && FIRST.has(`${m[1]}-${m[2]}`) })
          .sort()
          .map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `./${f}` }, injectTo: 'head' as const }))
      },
    },
    generateBundle: {
      order: 'post',
      handler(_opts, bundle) {
        const files = Object.keys(bundle).filter((f) => f.startsWith('roll-reader/') || /\.(js|css|webp)$/.test(f) || /-latin-\d+-normal-[^/]*\.woff2$/.test(f))
        const pub = [...legalPages, 'legal.css', ...readdirSync('public').filter(f => /\.(svg|png|webmanifest|glb)$/.test(f))]
        const documents = Object.values(publicFiles)
        const list = [...documents, ...pub, ...files.sort()].map(f => `./${f}`)
        // HTML and public files do not have content hashes in their names.
        const hash = createHash('sha256').update(list.join('\n'))
        for (const name of [...documents,...files.filter(f=>f.startsWith('roll-reader/'))]) {
          const doc = bundle[name]
          if (doc?.type !== 'asset') throw Error('Missing page ' + name)
          hash.update(doc.source)
        }
        for (const name of pub) hash.update(readFileSync('public/' + name))
        const version = hash.digest('hex').slice(0, 12)
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(version, list) })
      },
    },
  }
}

function appClip(): Plugin {
  // The App Clip's invocation page, where an iPhone's Preview placement goes. Apple's
  // site association and the page's App Clip card need the App Store IDs (repository
  // variable RETWIN_APP_CLIP). Bundle IDs match native/clip/project.yml.
  const clip = process.env.VITE_APP_CLIP, team = process.env.APPLE_TEAM_ID ?? '', store = process.env.APP_STORE_ID ?? ''
  return {
    name: 'retwin-app-clip',
    configureServer(server) {
      const fonts = { regular: '/node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2',
        medium: '/node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2' }
      server.middlewares.use((req, res, next) => {
        if (!/^\/c\/(index\.html)?(\?|$)/.test(req.url ?? '')) return next()
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(clipPage(store, clip, fonts))
      })
    },
    generateBundle(_, bundle) {
      if (clip && (clip !== 'app.retwin.Clip' || !/^[A-Z0-9]{10}$/.test(team) || !/^\d+$/.test(store)))
        throw Error('The App Clip needs bundle ID app.retwin.Clip, APPLE_TEAM_ID and APP_STORE_ID.')
      if (clip) this.emitFile({ type: 'asset', fileName: '.well-known/apple-app-site-association', source: JSON.stringify({
        // With the app installed, the camera link opens the app instead of the App Clip.
        applinks: { details: [{ appIDs: [`${team}.app.retwin`], components: [{ '/': '/c/*' }] }] },
        appclips: { apps: [`${team}.${clip}`] },
      }) })
      // The site's own Plex files, with their content hashes.
      const font = (weight: number) => {
        const file = Object.keys(bundle).find(f => new RegExp(`ibm-plex-sans-latin-${weight}-normal-[^/]*\\.woff2$`).test(f))
        if (!file) throw Error('The App Clip page needs IBM Plex Sans ' + weight + '.')
        return '../' + file
      }
      this.emitFile({ type: 'asset', fileName: 'c/index.html', source: clipPage(store, clip, { regular: font(400), medium: font(500) }) })
    },
  }
}

/** Preview placement on an iPhone lands here, under the App Clip card (native/clip/app-clip-card.jpg).
 * The same blueprint, survey grid and tape outline as the computer's Send to phone screen
 * (phoneHandoff.css). Every other device continues to the site with the plan. */
function clipPage(store: string, clip: string | undefined, fonts: { regular: string; medium: string }) {
  // Kicker, title and body under the card; then the same for browsers that cannot show
  // the card, with the copy button, its confirmation and the fallback when copying fails.
  const copy = {
    en: ['Preview placement', 'Open the camera', 'Choose Open on the App Clip card to place the layout in the room.',
      'Open in Safari', 'On iPhone, the camera opens from Safari. Copy the link, then paste it into Safari.', 'Copy link', 'Link copied. Paste it into Safari.', 'Copy the address of this page and open it in Safari.'],
    de: ['Platzierung ansehen', 'Kamera öffnen', 'Wählen Sie auf der App-Clip-Karte „Öffnen“, um den Plan im Raum zu platzieren.',
      'In Safari öffnen', 'Auf dem iPhone öffnet sich die Kamera aus Safari. Kopieren Sie den Link und fügen Sie ihn in Safari ein.', 'Link kopieren', 'Link kopiert. Fügen Sie ihn in Safari ein.', 'Kopieren Sie die Adresse dieser Seite und öffnen Sie sie in Safari.'],
    fr: ['Aperçu du placement', 'Ouvrir la caméra', 'Choisissez Ouvrir sur la fiche App Clip pour placer le plan dans la pièce.',
      'Ouvrir dans Safari', 'Sur iPhone, la caméra s’ouvre depuis Safari. Copiez le lien, puis collez-le dans Safari.', 'Copier le lien', 'Lien copié. Collez-le dans Safari.', 'Copiez l’adresse de cette page et ouvrez-la dans Safari.'],
    ja: ['配置をプレビュー', 'カメラを開く', 'App Clip カードで「開く」を選ぶと、図面を部屋に配置できます。',
      'Safari で開く', 'iPhone では、カメラは Safari から開きます。リンクをコピーして Safari に貼り付けてください。', 'リンクをコピー', 'コピーしました。Safari に貼り付けてください。', 'このページのアドレスをコピーして Safari で開いてください。'],
    es: ['Ver colocación', 'Abrir la cámara', 'Elige Abrir en la tarjeta del App Clip para colocar el plano en la habitación.',
      'Abrir en Safari', 'En el iPhone, la cámara se abre desde Safari. Copia el enlace y pégalo en Safari.', 'Copiar enlace', 'Enlace copiado. Pégalo en Safari.', 'Copia la dirección de esta página y ábrela en Safari.'],
    pt: ['Ver posição', 'Abrir a câmera', 'Escolha Abrir no cartão do App Clip para posicionar a planta no ambiente.',
      'Abrir no Safari', 'No iPhone, a câmera abre pelo Safari. Copie o link e cole no Safari.', 'Copiar link', 'Link copiado. Cole no Safari.', 'Copie o endereço desta página e abra no Safari.'],
    it: ['Anteprima del posizionamento', 'Apri la fotocamera', 'Scegli Apri nella scheda dell’App Clip per posizionare il layout nella stanza.',
      'Apri in Safari', 'Su iPhone la fotocamera si apre da Safari. Copia il link e incollalo in Safari.', 'Copia link', 'Link copiato. Incollalo in Safari.', 'Copia l’indirizzo di questa pagina e aprilo in Safari.'],
    'zh-Hans': ['预览放置', '打开相机', '在 App Clip 卡片上选择“打开”，即可将布局放置到房间中。',
      '在 Safari 中打开', '在 iPhone 上，相机需从 Safari 打开。请拷贝链接，然后粘贴到 Safari 中。', '拷贝链接', '链接已拷贝。请粘贴到 Safari 中。', '请拷贝此页面的地址，然后在 Safari 中打开。'],
    ko: ['배치 미리 보기', '카메라 열기', 'App Clip 카드에서 ‘열기’를 선택하면 레이아웃을 방에 배치할 수 있습니다.',
      'Safari에서 열기', 'iPhone에서는 Safari에서 카메라가 열립니다. 링크를 복사한 다음 Safari에 붙여 넣으세요.', '링크 복사', '링크를 복사했습니다. Safari에 붙여 넣으세요.', '이 페이지의 주소를 복사해 Safari에서 여세요.'],
  }
  // The example exhibit's footprint with its tape, in the survey grid's projection (src/app/projection.ts).
  const outline = 'M245 43.5L660 175.9L475 296.5L60 164.1Z'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0059bd">
${clip ? `<meta name="apple-itunes-app" content="app-id=${store}, app-clip-bundle-id=${clip}, app-clip-display=card">\n` : ''}<title>retwin</title>
<link rel="icon" href="../icon.svg">
<link rel="preload" href="${fonts.medium}" as="font" type="font/woff2" crossorigin>
<script>
// The plan stays in the fragment, so it never reaches a server.
var touch = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
if (!touch) location.replace('../' + location.hash)
</script>
<style>
@font-face { font-family: 'IBM Plex Sans'; font-weight: 400; font-display: swap; src: url(${fonts.regular}) format('woff2'); }
@font-face { font-family: 'IBM Plex Sans'; font-weight: 500; font-display: swap; src: url(${fonts.medium}) format('woff2'); }
:root { color-scheme: light; background: #0059bd; color: #f8f7f1; font: 400 15px/1.5 'IBM Plex Sans', -apple-system, system-ui, sans-serif; -webkit-text-size-adjust: 100%; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; overflow: hidden; }
/* The App Clip card covers the lower half of the screen. Keep the page above it. */
body { position: relative; isolation: isolate; display: flex; flex-direction: column;
  padding: env(safe-area-inset-top) max(20px, env(safe-area-inset-right)) env(safe-area-inset-bottom) max(20px, env(safe-area-inset-left)); }
.grid { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; opacity: .65;
  -webkit-mask-image: linear-gradient(125deg, transparent 0%, #000 75%); mask-image: linear-gradient(125deg, transparent 0%, #000 75%); }
header { display: flex; align-items: center; gap: 12px; min-height: 62px; }
header img { width: 96px; height: auto; flex: none; }
.dimension { flex: 1; display: flex; align-items: center; justify-content: space-between; height: 1px; margin: 0 6px; background: #f8f7f175; }
.dimension::before, .dimension::after { content: ''; height: 13px; width: 1px; background: #f8f7f1; transform: skew(-36deg); }
main { display: flex; flex-direction: column; padding-top: clamp(14px, 4.5vh, 44px); max-width: 560px; }
.kicker { margin: 0 0 12px; font-size: 12px; letter-spacing: .09em; text-transform: uppercase; opacity: .76; }
h1 { margin: 0; font-weight: 500; font-size: clamp(36px, 11vw, 56px); line-height: 1.02; letter-spacing: -.05em; text-wrap: balance; }
.lead { margin: 14px 0 0; max-width: 30ch; font-size: 15px; line-height: 1.5; opacity: .8; text-wrap: pretty; }
.copy { align-self: flex-start; display: inline-flex; align-items: center; gap: 10px; min-height: 48px; margin-top: 22px; padding: 0 18px;
  border: 0; border-radius: 0; background: #bef21a; color: #062a52; font: 500 16px/1.2 inherit; letter-spacing: -.01em; box-shadow: 3px 3px 0 #003879;
  cursor: pointer; -webkit-tap-highlight-color: transparent; }
.copy:active { transform: translate(2px, 2px); box-shadow: 1px 1px 0 #003879; }
.copy:focus-visible { outline: 2px solid #f8f7f1; outline-offset: 3px; }
.copy svg { flex: none; width: 18px; height: 18px; }
.status { margin: 12px 0 0; min-height: 1.5em; font-size: 14px; font-weight: 500; }
.copy[hidden], .status:empty { display: none; }
.art { display: block; width: 100%; max-width: 440px; height: auto; margin-top: clamp(18px, 4vh, 40px); overflow: visible; }
.art path { fill: none; stroke-linejoin: round; stroke-linecap: round; }
.art .shadow { stroke: #003879; stroke-width: 9; }
.art .tape { stroke: #bef21a; stroke-width: 4; stroke-dasharray: 1; }
@media (prefers-reduced-motion: no-preference) {
  .grid { animation: grid-in .9s cubic-bezier(.18, .75, .26, 1) both; }
  .art .tape { animation: outline 1.2s cubic-bezier(.18, .75, .26, 1) .3s both; }
  .art .shadow { animation: grid-in .9s ease-out .2s both; }
}
@keyframes grid-in { from { opacity: 0; } }
@keyframes outline { from { stroke-dashoffset: 1; opacity: .2; } to { stroke-dashoffset: 0; opacity: 1; } }
@media (min-width: 701px) { h1 { font-size: 64px; } }
</style>
</head>
<body>
<svg class="grid" aria-hidden="true" fill="none">
<defs>
<pattern id="survey-grid" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="matrix(.94 .3 -.66 .43 410 293)" stroke="#f8f7f1">
<path d="M0 30H120M0 60H120M0 90H120M30 0V120M60 0V120M90 0V120" stroke-width="1" opacity=".15"/>
<path d="M0 0H120V120H0Z" stroke-width="1.6" opacity=".26"/>
<path d="M55 60h10m-5 -5v10" stroke-width="1.6" opacity=".36"/>
</pattern>
</defs>
<rect x="-4000" y="-3000" width="8000" height="6000" fill="url(#survey-grid)"/>
</svg>
<header><img src="../retwin.svg" alt="retwin" width="96" height="22"><span class="dimension" aria-hidden="true"></span></header>
<main>
<p class="kicker" id="kicker">${copy.en[0]}</p>
<h1 id="title">${copy.en[1]}</h1>
<p class="lead" id="body">${copy.en[2]}</p>
<button type="button" class="copy" id="copy" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="1"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg><span id="copy-label">${copy.en[5]}</span></button>
<p class="status" id="status" role="status"></p>
<svg class="art" viewBox="0 0 720 340" aria-hidden="true"><path class="shadow" d="${outline}"/><path class="tape" pathLength="1" d="${outline}"/></svg>
</main>
<script>
// Apple shows the App Clip card only in Safari. Other iPhone browsers and in-app views
// get a link to paste into Safari, fragment and all.
var ua = navigator.userAgent
var safari = /Safari[/]/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT[/]|Ddg[/]|GSA[/]|YaBrowser|FBAN|FBAV|Instagram|Line[/]/.test(ua)
// The site's language: a ?lang link, the saved choice, then the device (src/i18n/core.ts).
var copy = ${JSON.stringify(copy)}
function match(tag) {
  try {
    var locale = new Intl.Locale(tag), base = locale.language
    if (base === 'zh') return locale.maximize().script === 'Hans' ? 'zh-Hans' : undefined
    return copy[base] ? base : undefined
  } catch (e) { return undefined }
}
var saved
try { saved = localStorage.getItem('retwin.language') } catch (e) {}
var tags = [new URLSearchParams(location.search).get('lang'), saved].concat(navigator.languages || [navigator.language])
var lang = 'en'
for (var i = 0; i < tags.length; i++) if (tags[i] && match(tags[i])) { lang = match(tags[i]); break }
var text = copy[lang]
document.documentElement.lang = lang
document.getElementById('kicker').textContent = text[0]
document.getElementById('title').textContent = safari ? text[1] : text[3]
document.getElementById('body').textContent = safari ? text[2] : text[4]
if (!safari) {
  var button = document.getElementById('copy'), note = document.getElementById('status')
  document.getElementById('copy-label').textContent = text[5]
  button.hidden = false
  button.addEventListener('click', function () {
    var link = location.href
    function fallback() {
      var field = document.createElement('textarea')
      field.value = link
      field.setAttribute('readonly', '')
      field.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
      document.body.appendChild(field)
      field.setSelectionRange(0, link.length)
      var done = false
      try { done = document.execCommand('copy') } catch (e) {}
      field.remove()
      note.textContent = done ? text[6] : text[7]
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(link).then(function () { note.textContent = text[6] }, fallback)
    else fallback()
  })
}
// Safari's camera button opens this page with the camera mark. When Safari comes
// back from the App Clip, return to the step that opened it.
if (safari && new URLSearchParams(location.search).has('camera') && history.length > 1) {
  var away = false
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') away = true
    else if (away) history.back()
  })
}
</script>
</body>
</html>
`
}

function swSource(version: string, list: string[]) {
  return `// Generated at build (vite.config.ts). App shell precache: the app opens with no network.
const CACHE = 'retwin-${version}'
const SHELL = ${JSON.stringify(list)}
const DOCUMENTS = ${JSON.stringify([...Object.values(publicFiles), ...legalPages])}
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('retwin-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})
self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return
  // Only public document paths can serve a cached page, including offline.
  const target = new URL(req.url)
  const scope = new URL(self.registration.scope).pathname
  if (req.mode === 'navigate' && target.pathname.startsWith(scope)) {
    const page = target.pathname.slice(scope.length) || 'index.html'
    if (!DOCUMENTS.includes(page)) return
    e.respondWith(caches.open(CACHE).then((c) => c.match('./' + page)).then((r) => r || fetch(req)))
    return
  }
  // Only the precached shell may be replayed. Leave project files, private
  // downloads and any future dynamic routes to the network.
  if (!req.url.startsWith(self.registration.scope)) return
  const name = './' + req.url.slice(self.registration.scope.length)
  if (!SHELL.includes(name)) return
  e.respondWith(caches.open(CACHE).then(c => c.match(new Request(req.url))).then(hit => hit || fetch(req)))
})
`
}

/** For the iPhone app's Debug build (native/clip/README.md): `npm run dev:phone`
 * serves HTTPS on the network. Plain http on a network address is not a secure
 * context, and the phone link needs Web Crypto. Only the Debug app trusts this
 * certificate. It stays in node_modules/.cache. */
function phoneCertificate() {
  const dir = 'node_modules/.cache/retwin-phone-cert', key = dir + '/key.pem', cert = dir + '/cert.pem'
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(dir, { recursive: true })
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825',
      '-subj', '/CN=retwin development', '-keyout', key, '-out', cert], { stdio: 'ignore' })
  }
  return { key: readFileSync(key), cert: readFileSync(cert) }
}

// Relative base so the same build works on a GitHub Pages project site
// (user.github.io/retwin/) or a custom domain without changes.
export default defineConfig({
  plugins: [labelReader(), react(), publicPages(), shell(), appClip()],
  appType: 'mpa',
  base: './',
  server: { host: true, https: process.env.RETWIN_PHONE ? phoneCertificate() : undefined },
  build: { chunkSizeWarningLimit: 1500 },
})
