// UI messages only. Never pass file contents, notes, names or serialized enums through a dictionary.
export const launch = ['de', 'fr', 'ja', 'es', 'pt', 'it', 'zh-Hans', 'ko'] as const
export type Catalog = Record<string, readonly [de: string, fr: string, ja: string, es: string, pt: string, it: string, zh: string, ko: string]>
export type Values = Record<string, string | number>

// Script is significant for Chinese. A planned locale is never offered as a finished translation.
export const markets = {
  en: ['en-US','en-GB','en-AU','en-CA','en-NZ','en-IE'],
  de: ['de-DE','de-AT','de-CH'], fr: ['fr-FR','fr-CA','fr-BE','fr-CH'],
  ja: ['ja-JP'], es: ['es-ES','es-MX','es-US','es-419'], pt: ['pt-BR'],
  it: ['it-IT','it-CH'], 'zh-Hans': ['zh-Hans-CN','zh-Hans-SG'], ko: ['ko-KR'],
  nl: ['nl-NL','nl-BE'], pl: ['pl-PL'], 'zh-Hant': ['zh-Hant-TW','zh-Hant-HK'],
} as const
export const available = (['en', ...launch] as const).flatMap(code => [...markets[code]] as string[])

// Keep a failed match distinct from an explicit choice of US English.
export function matchLocale(tag: string | null | undefined): string | undefined {
  if (!tag) return
  try {
    const locale = new Intl.Locale(tag)
    const { language, region, baseName } = locale
    if (available.includes(baseName)) return baseName
    // Devices report zh-TW or zh-HK, not the script. Never give Simplified to a Traditional reader.
    const base = language === 'zh' ? language + '-' + locale.maximize().script : language
    // A device can report a script as well as a region, e.g. fr-Latn-CA.
    if (region && available.includes(base + '-' + region)) return base + '-' + region
    return available.find(code => code.startsWith(base + '-'))
  } catch { return undefined }
}

export function resolveLocale(tags: readonly string[]): string {
  for (const tag of tags) {
    const match = matchLocale(tag)
    if (match) return match
  }
  return 'en-US'
}

// Only the fixed message template can change. Substitute values afterwards, exactly once.
const spelling: Record<string, string> = {
  center:'centre', centers:'centres', centered:'centred', centering:'centring', centerline:'centreline',
  color:'colour', colors:'colours', colored:'coloured', gray:'grey', canceled:'cancelled',
  meters:'metres', meter:'metre', millimeter:'millimetre', millimeters:'millimetres',
  analyzing:'analysing', analyze:'analyse', toward:'towards',
}
export function translate(messages: Catalog, tag: string, english: string, values?: Values) {
  const index = launch.findIndex(lang => tag.startsWith(lang + '-'))
  let template = index >= 0 && Object.hasOwn(messages, english) ? messages[english][index] : english
  if (/^en-(GB|AU|NZ|IE)$/.test(tag)) {
    template = template.replace(/\{\w+\}|\b[A-Za-z]+\b/g, word => {
      const lower = word.toLowerCase()
      const local = Object.hasOwn(spelling, lower) ? spelling[lower] : undefined
      if (!local) return word
      return word === lower ? local : local[0].toUpperCase() + local.slice(1)
    })
  }
  if (!values) return template
  return template.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token)
}
