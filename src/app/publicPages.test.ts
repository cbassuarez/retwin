import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render } from '../prerender'
import { exampleRoomObj } from '../lib/exampleRoom'
import { publicPages, shareImages } from './publicPages'
import { readingFiles } from './reading/paths'

const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
const template = read('index.html')
const home = render(template, 'home')
const about = render(template, 'about')

describe('public HTML without a browser or session', () => {
  it('declares US English for the website, link previews and installed app', () => {
    for (const html of [home, about]) {
      expect(html).toContain('<html lang="en-US">')
      expect(html).toContain('property="og:locale" content="en_US"')
    }
    expect(JSON.parse(read('public/manifest.webmanifest')).lang).toBe('en-US')
  })

  it('renders both documents with independent search metadata', () => {
    for (const [html, page] of [[home, publicPages.home], [about, publicPages.about]] as const) {
      expect(html.match(/<h1\b/g)).toHaveLength(1)
      expect(html.match(/<title>/g)).toHaveLength(1)
      expect(html).toContain(`<title>${page.title}</title>`)
      expect(html).toContain(`name="description" content="${page.description}"`)
      expect(html).toContain(`rel="canonical" href="${page.url}"`)
      expect(html).toContain(`property="og:url" content="${page.url}"`)
      expect(html).not.toMatch(/noindex|Resume session|Local projects|<!--retwin-/)
    }
    expect(publicPages.home.title).not.toBe(publicPages.about.title)
    expect(publicPages.home.description).not.toBe(publicPages.about.description)
  })

  it('shares a full card and a separately composed square for each public page', () => {
    const seen = new Set<string>()
    for (const [html, page] of [[home, 'home'], [about, 'about']] as const) {
      const images = shareImages(page)
      expect(html).toContain('name="twitter:card" content="summary_large_image"')
      expect(html).toContain(`name="twitter:image" content="${images[0].url}"`)
      expect(html).toContain(`name="twitter:image:alt" content="${images[0].alt}"`)
      const metadata = html.split('property="og:image"').slice(1)
      expect(metadata).toHaveLength(2)
      for (const [index, { url, width, height, alt }] of images.entries()) {
        expect(url).toMatch(/^https:\/\/retwin\.app\/share\//)
        const bytes = readFileSync(new URL('../../public' + new URL(url).pathname, import.meta.url))
        expect(bytes.toString('ascii', 1, 4)).toBe('PNG')
        expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([width, height])
        const tags = metadata[index]
        expect(tags).toContain(`content="${url}"`)
        expect(tags).toContain('property="og:image:type" content="image/png"')
        expect(tags).toContain(`property="og:image:width" content="${width}"`)
        expect(tags).toContain(`property="og:image:height" content="${height}"`)
        expect(tags).toContain(`property="og:image:alt" content="${alt}"`)
        seen.add(url)
      }
    }
    expect(seen.size).toBe(4)
  })

  it('links the visible guide and home outside script fallbacks', () => {
    const content = (html: string) => html.replace(/<noscript>.*?<\/noscript>/gs, '')
    expect(content(home)).toMatch(/<nav[^>]*>.*?Import session.*?href="\.\/about\.html#files"/)
    expect(content(home)).toContain('LiDAR-camera based AR allows you to take your digital twins and map them out in real life.')
    expect(content(home)).toMatch(/<footer>.*?href="\.\/about\.html#scan".*?href="\.\/about\.html#files"/)
    expect(content(home)).toMatch(/class="launch-actions"><a [^>]*href="#models"[^>]*>.*?Try retwin.*?<\/a><a [^>]*href="\.\/about\.html"[^>]*>.*?About<\/a>/)
    expect(content(home)).toContain('Local storage')
    expect(home).toContain('Enable JavaScript')
    expect(content(about)).toContain('href="./"')
    expect(content(about)).toContain('GLB')
    for (const id of ['scan', 'field', 'checks', 'files']) {
      const section = content(about).match(new RegExp(`<section id="${id}"[^>]*>(.*?)</section>`, 's'))
      expect(section?.[1], `Guide destination #${id}`).toMatch(/<h2>[^<]+<\/h2>/)
    }
  })

  it('delivers the room, comparisons and file in the About document before hydration', () => {
    expect(about).toContain('Walk the room')
    expect(about).toContain('Can I trust it for a job?')
    expect(about).toContain('Check scan dimensions')
    expect(about).toContain('href="#checks"')
    expect(about).toContain('download="Example room.obj"')
    expect(about).toContain(encodeURIComponent(exampleRoomObj()))
    expect(about).toContain('9.55 m')
    for (const id of ['drawn', 'shifted', 'stretched']) {
      expect(about).toContain('id="' + id + '"')
      expect(about).toContain('for="' + id + '"')
      expect(about).toContain('class="case-' + id + '"')
    }
    expect(about.replace(/\s/g, ' ')).toMatch(/100 mm.*48 mm/)
  })

  it('prints the six-question room key separately from the interactive tape diagram', () => {
    expect(about).toContain('href="#faq"')
    expect(about).toContain('id="faq-title">Frequently asked questions')
    const key = about.match(/<section id="faq".*?<\/section>/s)?.[0] ?? ''
    expect(key.match(/name="faq-topic"/g)).toHaveLength(6)
    expect(key).toMatch(/<input id="faq-scale"[^>]*checked/)
    for (const name of ['example', 'files', 'scale', 'tape', 'phone', 'offline']) {
      expect(key).toContain('for="faq-' + name + '"')
      expect(key).toContain('id="faq-' + name + '-answer"')
    }
    expect(key).toContain('Send to phone')
    expect(key).toContain('Open layout')
    expect(key).not.toContain('Show QR code')
    expect(key).not.toContain('Pick your tape')
    expect(key).not.toContain('about-drawing')
    const ids = [...about.matchAll(/\sid="([^"]+)"/g)].map(match => match[1])
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ['wall-mesh', 'room-grid', 'tape-edge', 'tape-core', 'tape-bore']) {
      expect(ids).toContain(id)
      expect(ids).toContain('faq-' + id)
      expect(key).toContain('url(#faq-' + id + ')')
    }
  })

  it('keeps the navigation drawings decorative and out of the tab order', () => {
    for (const html of [home, about]) {
      const drawings = html.match(/<svg class="guide-icon [^>]+>/g) ?? []
      expect(drawings).toHaveLength(html === home ? 4 : 2)
      for (const drawing of drawings) {
        expect(drawing).toContain('aria-hidden="true"')
        expect(drawing).toContain('focusable="false"')
        expect(drawing).not.toMatch(/tabindex=/i)
      }
    }
  })

  it.each(['privacy.html', 'terms.html'])('keeps %s readable before checkout and without scripts', path => {
    for (const page of [home, about]) expect(page).toContain('href="./' + path + '"')
    const html = read('public/' + path)
    expect(html).toContain('rel="canonical" href="https://retwin.app/' + path + '"')
    expect(html).toContain('Sebastian Suarez-Solis')
    expect(html).toContain('mailto:support@retwin.app')
    expect(html).not.toContain('<script')
  })

  it('advertises exactly the public canonical URLs', () => {
    const robots = read('public/robots.txt')
    expect(robots).toContain('Sitemap: https://retwin.app/sitemap.xml')
    expect(robots).toContain('User-agent: *\nAllow: /')
    const urls = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
    expect(urls).toEqual([...Object.values(publicPages).map(page => page.url),
      'https://retwin.app/privacy.html', 'https://retwin.app/terms.html',
      ...Object.values(readingFiles).map(path => publicPages.home.url + path)])
  })
})
