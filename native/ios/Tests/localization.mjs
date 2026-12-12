import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../Retwin/', import.meta.url))
// Accept a compiled .app too, so an unsigned build can check the packaged resources.
const resources = process.argv[2] || source
const languages = ['en', 'de', 'fr', 'ja', 'es', 'pt-BR']
const table = (language, name) => JSON.parse(execFileSync('plutil', [
  '-convert', 'json', '-o', '-', join(resources, language + '.lproj', name + '.strings'),
]))

// Check both arms of conditional formats. Swift accepts only static message keys.
const keys = new Set()
for (const name of readdirSync(source).filter(name => name.endsWith('.swift'))) {
  const swift = readFileSync(join(source, name), 'utf8')
  for (const [, first, second] of swift.matchAll(/\bfield(?:Text|Format)\(\s*(?:[^"?:\n]+\?\s*)?("(?:[^"\\]|\\.)*")(?:\s*:\s*("(?:[^"\\]|\\.)*"))?/g)) {
    keys.add(JSON.parse(first))
    if (second) keys.add(JSON.parse(second))
  }
}

// Missing, moved or mistyped printf arguments can silently put a measurement
// in the wrong place or crash the field workflow.
const formats = text => text.match(/%(?:\+?(?:\.\d+)?(?:ld|f|@)|.)/g) ?? []
const measure = 'Use a tape measure to mark A and B %.0f mm apart, left to right.'
const tools = ['tape measure', 'Maßband', 'mètre ruban', '巻尺', 'cinta métrica', 'trena']
for (const [index, language] of languages.entries()) {
  const messages = table(language, 'Localizable')
  assert.deepEqual(new Set(Object.keys(messages)), keys, language)
  for (const [key, message] of Object.entries(messages)) {
    assert.ok(message.trim(), language + ' ' + key)
    assert.deepEqual(formats(message), formats(key), language + ' ' + key)
    if (language === 'en') assert.equal(message, key)
  }
  assert.ok(messages[measure].includes(tools[index]), language)
  assert.ok(table(language, 'InfoPlist').NSCameraUsageDescription?.trim(), language)
}
console.log('PASS • ' + keys.size + ' iOS messages, format arguments, measuring tools and camera prompts in all six languages')
