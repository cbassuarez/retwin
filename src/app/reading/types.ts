// One source line and its translations in the same order as i18n/core.launch.
export type Line = readonly [en: string, de: string, fr: string, ja: string, es: string, pt: string, it: string, zh: string, ko: string]
export type Reading = {
  title: Line
  description: Line
  intro: Line
  sections: readonly { id: string; title: Line; paragraphs: readonly Line[] }[]
  takeaway: Line
}
