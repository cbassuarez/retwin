import type { KeyWarning } from '../lib/keying'
import { measure, type Units } from '../lib/units'
import { displayMeasure, t } from './index'

// Only for author-supplied profile instructions. Keep the profile dimensions
// and units intact while allowing the translation to reorder each value.
export function guideText(instruction: string) {
  const dimensions: Record<string, string> = {}
  const template = instruction.replace(/\d+(?:\.\d+)? (?:mm|in)\b/g, value => {
    const name = ['size','second','third','fourth'][Object.keys(dimensions).length]
    dimensions[name] = displayMeasure(value)
    return '{' + name + '}'
  })
  return t(template, dimensions)
}

export function warningText(english: string, warning: KeyWarning | undefined, size: {measured: number; declared?: number} | undefined, units: Units) {
  let message: string
  if (warning) {
    const args = { ...warning.values }
    // Only these two fields are controlled phrases. Never look up an operator's label.
    for (const field of ['seen', 'declared']) if (typeof args[field] === 'string') args[field] = t(args[field])
    message = t(warning.template, args)
  } else message = t(english)
  if (!size) return message
  const measured = displayMeasure(measure(size.measured, units))
  return size.declared == null
    ? t('{message} Measured {measured}.', { message, measured })
    : t('{message} Measured {measured}, expected {expected}.', { message, measured, expected: displayMeasure(measure(size.declared, units)) })
}
