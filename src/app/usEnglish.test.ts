import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'

// Check authored strings, including canvas text and accessibility labels.
// Never run replacements on a user's plan, imported names or field notes.
const uk = /\b(?:centre(?:s|d|lines?)?|centring|(?:milli|centi|kilo)?metres?|colour(?:s|ed|ing)?|grey(?:s|scale)?|practis(?:e[ds]?|ing)|analys(?:e[ds]?|ing)|cancelled|labell(?:ed|ing)|modell(?:ed|ing)|towards|licences?|behaviours?|favourites?|neighbours?|catalogues?)\b/i

it('keeps the shared English interface in US English', () => {
  const hits: string[] = []
  const check = (file: string, text: string) => {
    // Internal snap/share states and the original manufacturer palette.
    if (file === 'src/lib/drawing.ts' && text === 'centre') return
    if (file === 'src/lib/transfer.ts' && text === 'cancelled') return
    if (file === 'src/lib/tapeInks.ts' && ['Grey', 'Dark Grey'].includes(text)) return
    if (uk.test(text)) hits.push(file + ' — ' + text.trim())
  }

  const files = ts.sys.readDirectory('src', ['.ts', '.tsx'], ['**/*.test.ts', '**/test/**', '**/vendor/**', '**/i18n/**'])
  for (const file of [...files, 'native/shared/bridge.ts', 'fulfillment/checkout.ts']) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    function visit(node: ts.Node) {
      if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) check(file, node.text)
      ts.forEachChild(node, visit)
    }
    visit(source)
  }

  for (const dir of ['native/ios/Retwin', 'native/android/src/main']) {
    for (const file of ts.sys.readDirectory(dir, ['.java', '.swift'])) {
      for (const match of readFileSync(file, 'utf8').matchAll(/"((?:\\.|[^"\\\n])*)"/g)) check(file, match[1])
    }
  }
  expect(hits).toEqual([])
})
