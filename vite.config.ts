import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer, defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { screenAssets } from './src/app/screenAssets'

// Both pages share one HTML template and the same relative assets. Use
// Vite's module loader so the renderer can import the actual TSX and CSS.
function publicPages(): Plugin {
  return {
    name: 'retwin-public-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.split('?')[0] === '/about.html') req.url = '/index.html'
        next()
      })
    },
    transformIndexHtml: {
      order: 'post',
      async handler(template, ctx) {
        if (!ctx.server || ctx.path !== '/index.html') return
        const { render } = await ctx.server.ssrLoadModule('/src/prerender.tsx')
        const about = ctx.originalUrl?.split('?')[0] === '/about.html'
        return render(template, about ? 'about' : 'home')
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
          this.emitFile({ type: 'asset', fileName: 'about.html', source: render(template, 'about') })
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
        const files = Object.keys(bundle).filter((f) => /\.(js|css|webp)$/.test(f) || /-latin-\d+-normal-[^/]*\.woff2$/.test(f))
        const pub = readdirSync('public').filter(f => /\.(svg|png|webmanifest|glb)$/.test(f))
        const pages = ['index.html', 'about.html']
        const list = [...pages, ...pub, ...files.sort()].map(f => `./${f}`)
        // HTML and public files do not have content hashes in their names.
        const hash = createHash('sha256').update(list.join('\n'))
        for (const name of pages) {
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

function swSource(version: string, list: string[]) {
  return `// Generated at build (vite.config.ts). App shell precache: the app opens with no network.
const CACHE = 'retwin-${version}'
const SHELL = ${JSON.stringify(list)}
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
    if (page !== 'index.html' && page !== 'about.html') return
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
  plugins: [react(), publicPages(), shell()],
  appType: 'mpa',
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1500 },
})
