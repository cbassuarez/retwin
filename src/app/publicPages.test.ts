import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render } from '../prerender'
import { publicPages } from './publicPages'

const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
const template = read('index.html')
const home = render(template, 'home')
const about = render(template, 'about')

describe('public HTML without a browser or session', () => {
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

  it('links the visible guide and home outside script fallbacks', () => {
    const content = (html: string) => html.replace(/<noscript>.*?<\/noscript>/gs, '')
    expect(content(home)).toMatch(/<nav[^>]*>.*?href="\.\/about\.html"/)
    expect(content(home)).toContain('full-scale tape plan')
    expect(content(home)).toMatch(/<footer>.*?href="\.\/about\.html#scan".*?href="\.\/about\.html#files"/)
    expect(content(home)).toContain('How it works')
    expect(content(home)).toContain('Local storage')
    expect(home).toContain('Enable JavaScript')
    expect(content(about)).toContain('href="./"')
    expect(content(about)).toContain('GLB')
    for (const id of ['scan', 'field', 'checks', 'files']) {
      expect(content(about)).toContain(`<section id="${id}"><h2>`)
    }
  })

  it('advertises exactly the public canonical URLs', () => {
    const robots = read('public/robots.txt')
    expect(robots).toContain('Sitemap: https://retwin.app/sitemap.xml')
    expect(robots).toContain('User-agent: *\nAllow: /')
    const urls = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
    expect(urls).toEqual(['https://retwin.app/', 'https://retwin.app/about.html'])
    expect(urls).toEqual(Object.values(publicPages).map(page => page.url))
  })
})
