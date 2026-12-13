import { readdirSync, readFileSync } from 'node:fs'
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
  // The App Clip's invocation page and Apple's site association. Both exist only
  // when the build has the App Store IDs (repository variable RETWIN_APP_CLIP).
  // Bundle IDs match native/clip/project.yml.
  const clip = process.env.VITE_APP_CLIP, team = process.env.APPLE_TEAM_ID ?? '', store = process.env.APP_STORE_ID ?? ''
  return {
    name: 'retwin-app-clip',
    apply: 'build',
    generateBundle() {
      if (!clip) return
      if (clip !== 'app.retwin.Clip' || !/^[A-Z0-9]{10}$/.test(team) || !/^\d+$/.test(store))
        throw Error('The App Clip needs bundle ID app.retwin.Clip, APPLE_TEAM_ID and APP_STORE_ID.')
      this.emitFile({ type: 'asset', fileName: '.well-known/apple-app-site-association', source: JSON.stringify({
        // With the app installed, the camera link opens the app instead of the App Clip.
        applinks: { details: [{ appIDs: [`${team}.app.retwin`], components: [{ '/': '/c/*' }] }] },
        appclips: { apps: [`${team}.${clip}`] },
      }) })
      this.emitFile({ type: 'asset', fileName: 'c/index.html', source: clipPage(store, clip) })
    },
  }
}

/** iPhone shows the App Clip card here. Every other device continues to the site with the plan. */
function clipPage(store: string, clip: string) {
  const copy = {
    en: ['Open the camera', 'Choose Open on the App Clip card to place the layout in the room.', 'Continue in the browser'],
    de: ['Kamera öffnen', 'Wählen Sie auf der App-Clip-Karte „Öffnen“, um den Plan im Raum zu platzieren.', 'Im Browser fortfahren'],
    fr: ['Ouvrir la caméra', 'Choisissez Ouvrir sur la fiche App Clip pour placer le plan dans la pièce.', 'Continuer dans le navigateur'],
    ja: ['カメラを開く', 'App Clip カードで「開く」を選ぶと、図面を部屋に配置できます。', 'ブラウザで続ける'],
    es: ['Abrir la cámara', 'Elige Abrir en la tarjeta del App Clip para colocar el plano en la habitación.', 'Continuar en el navegador'],
    'pt-BR': ['Abrir a câmera', 'Escolha Abrir no cartão do App Clip para posicionar a planta no ambiente.', 'Continuar no navegador'],
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="apple-itunes-app" content="app-id=${store}, app-clip-bundle-id=${clip}, app-clip-display=card">
<title>retwin</title>
<link rel="icon" href="../icon.svg">
<link rel="stylesheet" href="../legal.css">
<script>
// The plan stays in the fragment, so it never reaches a server.
var touch = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
if (!touch) location.replace('../' + location.hash)
</script>
</head>
<body>
<main class="wrap">
<h1 id="title">${copy.en[0]}</h1>
<p id="body">${copy.en[1]}</p>
<p><a id="web" href="../">${copy.en[2]}</a></p>
</main>
<script>
var copy = ${JSON.stringify(copy)}
var lang = (navigator.languages || [navigator.language]).map(function (l) { return l === 'pt-BR' || /^pt/i.test(l) ? 'pt-BR' : l.slice(0, 2) }).find(function (l) { return copy[l] }) || 'en'
document.documentElement.lang = lang
document.getElementById('title').textContent = copy[lang][0]
document.getElementById('body').textContent = copy[lang][1]
var web = document.getElementById('web')
web.textContent = copy[lang][2]
web.href = '../' + location.hash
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

// Relative base so the same build works on a GitHub Pages project site
// (user.github.io/retwin/) or a custom domain without changes.
export default defineConfig({
  plugins: [labelReader(), react(), publicPages(), shell(), appClip()],
  appType: 'mpa',
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1500 },
})
