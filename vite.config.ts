import { readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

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
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && (/\.(js|css)$/.test(f) || /-latin-\d+-normal-[^/]*\.woff2$/.test(f)))
      const pub = readdirSync('public').filter((f) => !f.startsWith('.') && f !== 'sw.js')
      const list = ['./', './index.html', ...pub.map((f) => `./${f}`), ...files.sort().map((f) => `./${f}`)]
      const version = createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(version, list) })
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
  // Pages: the precached index.html of this version (a new deploy brings a new sw.js and cache).
  if (req.mode === 'navigate') {
    e.respondWith(caches.open(CACHE).then((c) => c.match('./index.html')).then((r) => r || fetch(req)))
    return
  }
  // Hashed assets never change: cache first, and keep what the network brings (other font subsets).
  e.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res })),
    ),
  )
})
`
}

// Relative base so the same build works on a GitHub Pages project site
// (user.github.io/retwin/) or a custom domain without changes.
export default defineConfig({
  plugins: [react(), shell()],
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1500 },
})
