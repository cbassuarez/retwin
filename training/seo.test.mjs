// Validate the actual Pages artifact after npm run build, not just the renderer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, 'dist')
const origin = 'https://retwin.app'
const read = file => readFile(resolve(dist, file), 'utf8')
const sitemap = await read('sitemap.xml')
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
const documents = new Map(await Promise.all(urls.map(async url => {
  const pathname = new URL(url).pathname
  return [url, await read(pathname === '/' ? 'index.html' : '.' + pathname)]
})))
const policyURLs = new Set([origin + '/privacy.html', origin + '/terms.html'])
const contentDocuments = new Map([...documents].filter(([url]) => !policyURLs.has(url)))
const head = html => html.split('</head>')[0]
const body = html => html.split(/<body\b[^>]*>/i)[1]?.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '') || ''
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]))
const tags = (html, tag) => [...html.matchAll(new RegExp('<' + tag + '\\b[^>]*>', 'gi'))].map(match => attrs(match[0]))
const singleton = (items, label) => { assert.equal(items.length, 1, label); return items[0] }
const meta = (html, key) => singleton(tags(head(html), 'meta').filter(tag => tag.name === key || tag.property === key), key).content

test('sitemap contains nine clean public canonicals including both policies and robots advertises it', async () => {
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
  assert.ok(sitemap.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'))
  assert.equal(urls.length, 9)
  for (const url of policyURLs) assert.ok(documents.has(url), url + ' policy is crawlable')
  assert.equal(contentDocuments.size, 7)
  assert.equal(new Set(urls).size, urls.length)
  for (const url of urls) {
    const parsed = new URL(url)
    assert.equal(parsed.origin, origin)
    assert.equal(parsed.search + parsed.hash, '')
    assert.ok(!/404|checkout|session|license/.test(parsed.pathname))
  }
  const robots = await read('robots.txt')
  assert.ok(robots.includes('User-agent: *\nAllow: /'))
  assert.ok(robots.includes('Sitemap: ' + origin + '/sitemap.xml'))
})

test('every sitemap page ships real content, links and unique aligned metadata', () => {
  const titles = new Set(), descriptions = new Set()
  for (const [url, html] of documents) {
    const title = singleton([...head(html).matchAll(/<title>([^]*?)<\/title>/g)], url + ' title')[1]
    assert.ok(title.trim())
    assert.equal(titles.has(title), false, url + ' distinctive title'); titles.add(title)
    const description = meta(html, 'description')
    assert.ok(description.length > 40)
    assert.equal(descriptions.has(description), false, url + ' distinctive description'); descriptions.add(description)
    assert.equal(singleton(tags(head(html), 'link').filter(tag => tag.rel === 'canonical'), url + ' canonical').href, url)
    if (!policyURLs.has(url)) {
      assert.equal(meta(html, 'og:url'), url)
      assert.equal(meta(html, 'og:title'), title)
      assert.equal(meta(html, 'twitter:title'), title)
      assert.equal(meta(html, 'og:description'), description)
    }
    assert.equal(meta(html, 'robots'), 'index,follow,max-image-preview:large')
    assert.ok(!/<meta[^>]+(?:noindex|nofollow)/i.test(head(html)))
    assert.equal([...body(html).matchAll(/<h1\b/g)].length, 1, url + ' one primary heading')
    assert.ok(text(body(html)).length > 250, url + ' meaningful initial text')
    assert.ok(tags(body(html), 'a').some(tag => tag.href && !tag.href.startsWith('#')), url + ' crawlable links')
    assert.ok(!/<!--retwin-|@vite\/client|src="[^\"]*(?:localhost|127\.0\.0\.1)/.test(html), url + ' no build fixture')
  }
})

test('preview images and search icons are real correctly sized artifact files', async () => {
  for (const [url, html] of contentDocuments) {
    const previews = tags(head(html), 'meta').filter(tag => tag.property === 'og:image')
    assert.equal(previews.length, 2, url + ' landscape and square preview')
    for (const preview of previews) {
      const image = new URL(preview.content)
      assert.equal(image.origin, origin)
      const bytes = await readFile(resolve(dist, '.' + image.pathname))
      assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
      assert.ok([[1200,630],[1080,1080]].some(([w,h]) => bytes.readUInt32BE(16) === w && bytes.readUInt32BE(20) === h))
    }
    assert.equal(meta(html, 'twitter:image'), previews[0].content)
    assert.ok(tags(head(html), 'link').some(tag => tag.rel === 'icon' && tag.sizes === '192x192'))
  }
  const icon = await readFile(resolve(dist, 'icon-192.png'))
  assert.equal(icon.readUInt32BE(16), 192)
  assert.equal(icon.readUInt32BE(20), 192)
})

test('structured data is valid and agrees with each canonical document', () => {
  for (const [url, html] of contentDocuments) {
    const blocks = [...head(html).matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([^]*?)<\/script>/g)].map(match => JSON.parse(match[1]))
    assert.ok(blocks.length, url + ' structured identity or reading content')
    const entities = blocks.flatMap(block => block['@graph'] || [block])
    assert.ok(entities.some(entity => entity.url === url), url + ' page URL agrees')
    for (const block of blocks) assert.equal(block['@context'], 'https://schema.org')
    assert.ok(!entities.some(entity => entity.aggregateRating || entity.review || entity.offers), url + ' no invented commercial claims')
  }
})

test('missing pages have a nonindexable recovery page without a homepage canonical', async () => {
  const html = await read('404.html')
  assert.equal(meta(html, 'robots'), 'noindex,follow')
  assert.equal(tags(head(html), 'link').filter(tag => tag.rel === 'canonical').length, 0)
  assert.ok(!html.includes('src="') && !html.includes('<script'), '404 never boots the planner')
  assert.ok(tags(body(html), 'a').some(tag => tag.href === origin + '/'))
})
