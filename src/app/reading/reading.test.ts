import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogs } from '../../i18n'
import { launch, markets, translate, type Catalog } from '../../i18n/core'
import { render } from '../../prerender'
import { articles, blogIntro, blogTitle, posts, readingImages, readingMeta, topic } from './content'
import { readingFiles, type ReadingPage } from './paths'
import type { Line, Reading } from './types'

const template = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')
const pages = Object.keys(readingFiles) as ReadingPage[]
const messages: Catalog = Object.assign(Object.create(null), ...catalogs)
const commands = (s: string) => [...s.matchAll(/\[\[([^\[\]]+)\]\]/g)].map(match => match[1]).sort()
const lines = (article: Reading): Line[] => [
  article.title, article.description, article.intro, article.takeaway,
  ...article.sections.flatMap(s => [s.title, ...s.paragraphs]),
]

describe('Articles and instructions', () => {
  it('keeps every translation and uses the same commands as the app in each language', () => {
    const copy = [blogTitle, blogIntro, ...Object.values(topic), ...Object.values(articles).flatMap(lines)]
    for (const row of copy) {
      expect(row).toHaveLength(1 + launch.length)
      const expected = commands(row[0])
      for (const text of row) {
        expect(text.trim()).not.toBe('')
        expect(commands(text), text).toEqual(expected)
        expect(text.replace(/\[\[[^\[\]]+\]\]/g, '')).not.toMatch(/\[\[|\]\]/)
      }
      for (const label of expected) {
        expect(Object.hasOwn(messages, label), label).toBe(true)
        launch.forEach((language, i) => {
          const localized = translate(messages, markets[language][0], label)
          expect(localized, label).toBe(messages[label][i])
          expect(localized.trim()).not.toBe('')
          expect(localized).not.toMatch(/\{\w+\}/)
        })
      }
    }
  })

  it('keeps the physical check and stop instruction without promising camera accuracy', () => {
    const instructions = lines(articles.howTo).map(row => row[0]).join(' ')
    expect(instructions).toMatch(/tape measure/i)
    expect(instructions).toMatch(/\bstop\b/i)
    for (const article of Object.values(articles)) {
      const source = lines(article).map(row => row[0]).join(' ')
      expect(source).not.toMatch(/\b(?:camera|AR|retwin) (?:guarantees|ensures)\b|\b(?:guaranteed|survey[- ]grade|millimeter) accuracy\b|\baccurate (?:to|within) [\d±]/i)
    }
  })
})

// Test the actual server output. Metadata, script payloads and fallback links
// must not stand in for text and links in the visible document.
function body(html: string) {
  return html.split(/<body\b[^>]*>/i)[1].replace(/<(script|noscript|style)\b[^>]*>.*?<\/\1>/gis, '')
}

function plain(html: string) {
  return html.replace(/<[^>]*>/g, '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"').replace(/\s+/g, ' ').trim()
}

function links(html: string) {
  return [...body(html).matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)]
    .map(([,href]) => new URL(href, 'https://example.test/retwin/').pathname)
}

describe('Public pages before JavaScript', () => {
  it.each(pages)('renders a complete, independently addressable %s page', page => {
    const html = render(template, page)
    const document = body(html)
    const meta = readingMeta(page)
    const head = html.split('</head>')[0]
    const titles = [...head.matchAll(/<title\b[^>]*>(.*?)<\/title>/gis)]
    expect(titles.map(m => plain(m[1]))).toEqual([meta.title])
    const canonical = head.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []
    expect(canonical).toHaveLength(1)
    expect(canonical[0]).toContain('href="https://retwin.app/' + readingFiles[page] + '"')
    const data = JSON.parse(head.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1])
    for (const { url, width, height } of readingImages(page)) {
      expect(head).toContain('property="og:image" content="' + url + '"')
      const bytes = readFileSync(new URL('../../../public' + new URL(url).pathname, import.meta.url))
      expect(bytes.toString('ascii',1,4)).toBe('PNG')
      expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([width,height])
    }
    expect(data.url).toBe(meta.url)
    expect(data.description).toBe(meta.description)
    if (page === 'blog') {
      expect(data['@type']).toBe('Blog')
      expect(data.blogPost.map((item: {url:string}) => item.url)).toEqual(posts.map(post => readingMeta(post).url))
    } else if (page === 'howTo') {
      expect(data['@type']).toBe('HowTo')
      expect(data.step.map((item: {url:string}) => item.url)).toEqual(articles.howTo.sections.map(s => meta.url + '#' + s.id))
    } else {
      expect(data['@type']).toBe('BlogPosting')
      expect(data.headline).toBe(articles[page].title[0])
      expect(head).toContain('property="og:type" content="article"')
      expect(document).toContain('href="./' + readingFiles.howTo + (page === 'walkthrough' ? '#example' : '#file') + '"')
    }
    const headings = [...document.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/gis)]
    expect(headings).toHaveLength(1)
    expect(plain(headings[0][1])).toContain(page === 'blog' ? blogTitle[0] : articles[page].title[0])
    const text = plain(document)
    expect(text).not.toMatch(/\[\[|\]\]/)
    if (page === 'blog') {
      for (const post of posts) expect(text).toContain(articles[post].title[0])
      return
    }
    const article = articles[page]
    const ids = [...document.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
    expect(new Set(article.sections.map(section => section.id)).size).toBe(article.sections.length)
    for (const section of article.sections) {
      expect(ids.filter(id => id === section.id), section.id).toHaveLength(1)
      expect(section.paragraphs.length).toBeGreaterThan(0)
      for (const paragraph of section.paragraphs) {
        expect(text).toContain(paragraph[0].replaceAll('[[', '').replaceAll(']]', ''))
      }
    }
  })

  it('links from home to the guide and blog, through all articles and back to the guide', () => {
    const path = (page: ReadingPage) => '/retwin/' + readingFiles[page]
    const home = links(render(template, 'home'))
    expect(home).toContain(path('howTo'))
    expect(home).toContain(path('blog'))
    const blog = links(render(template, 'blog'))
    for (const post of posts) {
      expect(blog).toContain(path(post))
      expect(links(render(template, post))).toContain(path('howTo'))
    }
  })
})
