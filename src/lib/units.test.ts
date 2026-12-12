import { afterEach, describe, expect, it, vi } from 'vitest'
import { profileById } from './profiles'
import { newSession, parseSession, serializeSession } from './session'
import { TAPE_STOCKS, tapeName } from './tape'
import { formatTape, fromMetres, measure, metres, regionalUnits, totalLength } from './units'

describe('regional measurement defaults', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['en-US', 'in'], ['es-US', 'in'], ['en-GB', 'mm'], ['en-CA', 'mm'],
    ['es-MX', 'mm'], ['fr-CA', 'mm'], ['fr-FR', 'mm'], ['de-DE', 'mm'], ['pt-BR', 'mm'],
    ['en-AU', 'mm'], ['ja-JP', 'mm'], ['de', 'mm'], ['invalid_locale', 'mm'],
    ['en-US-u-ms-metric', 'mm'], ['en-GB-u-ms-ussystem', 'in'], ['en-US-u-rg-gbzzzz', 'mm'],
  ])('uses the measurement preference and region for %s', (locale, expected) => {
    expect(regionalUnits(locale)).toBe(expected)
  })

  it('uses the regional default only when starting a new project', () => {
    vi.stubGlobal('navigator', { language: 'en-GB' })
    const project = newSession('wall')
    expect(project.attributes.units).toBe('mm')
    vi.stubGlobal('navigator', { language: 'en-US' })
    expect(newSession('wall').attributes.units).toBe('in')
    const restored = parseSession(serializeSession(project))
    expect(restored.attributes.units).toBe('mm')
    expect(restored.features.key.properties.scene).toEqual(profileById('wall', 'in').scene)
    expect(profileById('wall', restored.attributes.units).steps.join(' ')).toContain('914.4 mm')
  })

  it('keeps tape widths, cuts and drawing dimensions in metres', () => {
    expect(metres(2, 'in')).toBeCloseTo(metres(50.8, 'mm'), 12)
    for (const unit of ['in', 'mm'] as const) {
      for (const stock of TAPE_STOCKS) {
        expect(metres(fromMetres(stock.width, unit), unit)).toBeCloseTo(stock.width, 12)
        expect(tapeName(stock, unit)).toMatch(unit === 'in' ? / in$/ : / mm$/)
        expect(tapeName(stock, unit)).not.toMatch(unit === 'mm' ? /\d in\b/ : /\d mm\b/)
      }
    }
    expect(formatTape(.048, 'in')).toBe('1.89 in')
    expect(formatTape(.048, 'mm')).toBe('48 mm')
    expect(measure(.00635, 'mm')).toBe('6.35 mm')
    expect(measure(.00635, 'in')).toBe('0.25 in')
    expect(totalLength(3.048, 'in')).toBe('10.0 ft')
    expect(totalLength(3.048, 'mm')).toBe('3.05 m')
  })
})
