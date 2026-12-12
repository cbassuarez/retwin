/** Display units only. Scans, sessions and geometry always use metres. */
export type Units = 'in' | 'mm'

// Prefer the device's measurement preference, then its regional settings.
// Site visits can be offline and don't require a geolocation permission.
export function regionalUnits(locale = globalThis.navigator?.language || Intl.NumberFormat().resolvedOptions().locale): Units {
  try {
    const tag = new Intl.Locale(locale)
    const preference = tag.toString().match(/-ms-(metric|ussystem|uksystem)\b/i)?.[1]
    if (preference) return preference === 'ussystem' ? 'in' : 'mm'
    const region = tag.toString().match(/-rg-([a-z]{2})zzzz\b/i)?.[1].toUpperCase() ?? tag.region ?? tag.maximize().region
    return region && ['US', 'AS', 'GU', 'MP', 'PR', 'VI', 'LR', 'MM'].includes(region) ? 'in' : 'mm'
  } catch {
    return 'mm'
  }
}

export const metres = (value: number, units: Units) => units === 'in' ? value * 0.0254 : value / 1000
export const fromMetres = (m: number, units: Units) => units === 'in' ? m / 0.0254 : m * 1000

export function unitValue(m: number, units: Units, digits = units === 'in' ? 3 : 2) {
  return Number(fromMetres(m, units).toFixed(digits))
}

export function measure(m: number, units: Units, digits?: number) {
  return Number.isFinite(m) ? `${unitValue(m, units, digits)} ${units}` : '—'
}

export function formatTape(width: number, units: Units) {
  return measure(width, units, units === 'in' ? 3 : 2)
}

export function totalLength(m: number, units: Units) {
  return units === 'in' ? (m / .3048).toFixed(1) + ' ft' : m.toFixed(2) + ' m'
}
