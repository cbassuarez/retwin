import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render } from '../prerender'
import { pages, type DocumentId } from './reading/paths'

const template = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const origin = 'https://retwin.app/'
type Entity = Record<string, unknown>

function entities(value: unknown): Entity[] {
  if (!value || typeof value !== 'object') return []
  return [value as Entity, ...Object.values(value).flatMap(entities)]
}

function document(page: DocumentId) {
  const html = render(template, page)
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
  expect(blocks).toHaveLength(1)
  const data = JSON.parse(blocks[0][1])
  const canonical = html.match(/rel="canonical" href="([^"]+)"/)![1]
  return { data, canonical, all:entities(data) }
}

describe('Public search identity', () => {
  it('names the visible site and connects Home and About to the same publisher', () => {
    for (const page of ['home', 'about'] as const) {
      const { canonical, all } = document(page)
      const website = all.find(entity => entity['@type'] === 'WebSite')!
      expect(website).toMatchObject({ '@id':origin + '#website', name:'retwin', url:origin })
      const publisher = all.find(entity => entity['@type'] === 'Organization')!
      expect(publisher).toMatchObject({ '@id':origin + '#publisher', name:'retwin', url:origin })
      const webPage = all.find(entity => entity['@type'] === (page === 'about' ? 'AboutPage' : 'WebPage'))!
      expect(webPage.url).toBe(canonical)
      expect(webPage.isPartOf).toEqual({ '@id':website['@id'] })
      expect(webPage.publisher).toEqual({ '@id':publisher['@id'] })
      expect(webPage.primaryImageOfPage).toMatchObject({ '@type':'ImageObject' })
    }
  })

  it('uses that identity across every public document without fabricating rich-result claims', () => {
    for (const page of pages) {
      const { data, canonical, all } = document(page)
      expect(data['@context']).toBe('https://schema.org')
      expect(all.some(entity => entity['@type'] === 'WebSite'
        && entity['@id'] === origin + '#website' && entity.name === 'retwin')).toBe(true)
      expect(all.some(entity => entity['@type'] === 'Organization'
        && entity['@id'] === origin + '#publisher' && entity.name === 'retwin')).toBe(true)
      expect(all.some(entity => entity.url === canonical && entity.name)).toBe(true)
      // No public byline, review, software offer or publication date has been
      // established. Add such claims only alongside their visible evidence.
      for (const entity of all) {
        for (const claim of ['author', 'aggregateRating', 'review', 'offers', 'datePublished', 'dateModified']) {
          expect(entity).not.toHaveProperty(claim)
        }
        expect(['WebApplication', 'SoftwareApplication']).not.toContain(entity['@type'])
      }
    }
  })
})
