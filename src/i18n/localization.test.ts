import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { profilesFor } from '../lib/profiles'
import { unsignedDistance } from '../lib/tagCenter'
import { available, launch, matchLocale, resolveLocale, translate, type Catalog } from './core'
import { catalogs } from './index'

const messages: Catalog = Object.assign(Object.create(null), ...catalogs)
const placeholders = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join()
const targets = ['de-DE','fr-FR','ja-JP','es-MX','pt-BR']

describe('Retwin language choices', () => {
  it('keeps every supported regional choice, including all non-English options', () => {
    expect([...available].sort()).toEqual([
      'en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IE', 'en-NZ',
      'de-DE', 'de-AT', 'de-CH', 'fr-FR', 'fr-CA', 'fr-BE', 'fr-CH',
      'es-ES', 'es-US', 'es-MX', 'es-419', 'pt-BR', 'ja-JP',
    ].sort())
    for (const tag of available) expect(resolveLocale([tag])).toBe(tag)
    expect(resolveLocale(['not a locale', 'it-IT', 'fr-CA'])).toBe('fr-CA')
    expect(resolveLocale(['zh-Hant'])).toBe('en-US')
  })

  it('resolves device preferences in order and keeps the primary language and region when possible', () => {
    expect(resolveLocale(['fr-Latn-CA', 'en-US'])).toBe('fr-CA')
    expect(resolveLocale(['en-Latn-GB-u-nu-latn', 'de-AT'])).toBe('en-GB')
    expect(resolveLocale(['es-419', 'fr-CA'])).toBe('es-419')
    expect(resolveLocale(['ko-KR', 'pt-PT', 'en-US'])).toBe('pt-BR')
    expect(resolveLocale([])).toBe('en-US')
    expect(matchLocale('it-IT')).toBeUndefined()
    expect(matchLocale('bad locale')).toBeUndefined()
  })

  it.each([
    { saved:null, search:'', languages:['ja-JP','en-US'], lang:'ja-JP', source:'device' },
    { saved:'invalid tag', search:'?lang=it-IT', languages:['it-IT','de-CH'], lang:'de-CH', source:'device' },
    { saved:'fr-BE', search:'?lang=invalid', languages:['es-MX'], lang:'fr-BE', source:'saved' },
    { saved:'fr-CH', search:'?lang=ja', languages:['es-MX'], lang:'ja-JP', source:'link' },
    { saved:null, search:'', languages:undefined, lang:'fr-CA', source:'device' },
  ])('chooses $lang from $source on startup', async ({saved, search, languages, lang, source}) => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('location', new URL('https://retwin.test/' + search))
    vi.stubGlobal('navigator', { languages, language:'fr-CA' })
    vi.stubGlobal('localStorage', { getItem:() => saved })
    try {
      vi.resetModules()
      const { languagePreference, languageQuery } = await import('./index')
      expect(languagePreference()).toEqual({tag:lang, source})
      expect(languageQuery()).toBe(source === 'link' ? '?lang=' + lang : '')
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('keeps spelling changes away from imported names, placeholder names and numbers', () => {
    const name = 'Gray Center {id} 0.25 in'
    const line = 'Center the gray tape at {center}'
    expect(translate(messages, 'en-US', line, { center:name })).toBe('Center the gray tape at ' + name)
    expect(translate(messages, 'en-GB', line, { center:name })).toBe('Centre the grey tape at ' + name)
    for (const tag of targets) expect(translate(messages, tag, 'Use {name}', { name })).toContain(name)
  })

  it('has one translation per key with the same arguments in every language', () => {
    const problems: string[] = []
    const seen = new Set<string>()
    for (const catalog of catalogs) for (const [key, row] of Object.entries(catalog)) {
      if (seen.has(key)) problems.push('duplicate ' + key)
      seen.add(key)
      if (row.length !== launch.length) problems.push('incomplete ' + key)
      row.forEach((text, i) => {
        if (!text.trim() || placeholders(text) !== placeholders(key)) problems.push(launch[i] + ' ' + key)
      })
    }
    expect(problems).toEqual([])
  })

  it('covers literal lookups in app controls, the camera and planning code', () => {
    const missing = new Set<string>()
    const files = ts.sys.readDirectory('src', ['.ts', '.tsx'], ['**/*.test.ts', '**/vendor/**'], ['app/**/*','lib/**/*'])
    expect(files).toContain('src/app/LanguageMenu.tsx')
    for (const file of files) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['msg','t','tr'].includes(node.expression.text)) {
          const key = node.arguments[0]
          if (key && ts.isStringLiteralLike(key) && !Object.hasOwn(messages, key.text)) missing.add(file + ' ' + key.text)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect([...missing]).toEqual([])
  })

  it('distinguishes the measuring tool, material, guide, tag and registration reference', () => {
    const tools = [/Maßband/i, /mètre ruban/i, /巻尺/, /cinta métrica/i, /trena/i]
    const adhesive = [/Klebeband/i, /ruban adhésif/i, /テープ/, /cinta adhesiva/i, /fita adesiva/i]
    for (const [key, row] of Object.entries(messages)) {
      if (/tape measure\b|tape readings|spacing with a tape\./i.test(key)) {
        row.forEach((text, i) => expect(text, key).toMatch(tools[i]))
      }
    }
    targets.forEach((tag, i) => {
      const read = (key: string) => translate(messages, tag, key)
      expect(read('Tape')).toMatch(adhesive[i])
      expect(read('Tape width')).not.toMatch(tools[i])
      expect(read('Guide')).not.toBe(read('Guide line'))
      expect(read('Tag')).not.toBe(read('Key'))
      expect(read('Camera view')).not.toBe(read('Field of view'))
      expect(read('Tape your 3D files\nin physical space\nusing').split('\n')).toHaveLength(3)
    })
  })

  it('preserves field dimensions, rejects mixed input and translates every profile step', async () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('location', new URL('https://retwin.test/?lang=de-DE'))
    try {
      vi.resetModules()
      const { decimalInput, displayMeasure, formatNumber } = await import('./index')
      const { guideText, warningText } = await import('./guidance')
      expect(displayMeasure('2015.00 mm')).toBe('2015,00 mm')
      expect(formatNumber(2015.5)).toBe('2015,5')
      expect(unsignedDistance(decimalInput('0,25'))).toBe(0.25)
      for (const text of ['0.25', '1.234,56', '1,2,3', '1 200', '-1', '', '2 mm']) {
        expect(unsignedDistance(decimalInput(text))).toBeNaN()
      }
      for (const unit of ['in','mm'] as const) for (const profile of profilesFor(unit)) {
        for (const line of [profile.blurb, ...profile.steps]) {
          const localized = guideText(line)
          expect(localized, line).not.toBe(displayMeasure(line))
          expect(localized).not.toMatch(/\{\w+\}/)
          for (const n of line.match(/\d+(?:\.\d+)? (?:mm|in)\b/g) ?? []) expect(localized).toContain(displayMeasure(n))
        }
      }
      const warning = warningText('', {
        template: '{name} differs from the twin. Check the key size and the print scale of the tags.',
        values: { name: 'Center {id}' },
      }, { measured: 0.0254, declared: 0.05 }, 'mm')
      expect(warning).toContain('Center {id}')
      expect(warning).toContain('25,4 mm')
      expect(warning).toContain('50 mm')
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })
})
