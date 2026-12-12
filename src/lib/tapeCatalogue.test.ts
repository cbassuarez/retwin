import { describe, expect, it } from 'vitest'
import { newSession, parseSession, serializeSession, setStock } from './session'
import { measureRoll, measuredStock, stockById } from './tape'
import { catalogue, modelFor, modelOptions, nominalStock, selectModel, tapeModels, withTapeColor } from './tapeCatalogue'

describe('model, width and color selection', () => {
  it('retains the original stock IDs without collisions', () => {
    const ids = catalogue.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(expect.arrayContaining([
      'painters-blue-18', 'painters-blue-24', 'painters-blue-36', 'painters-blue-48',
      'painters-green-24', 'painters-green-48', 'masking-24', 'electrical-black-19',
      'gaffer-black-24', 'gaffer-black-48', 'gaffer-white-48', 'spike-yellow-12', 'spike-pink-12',
      'floor-yellow-1in', 'floor-yellow-2in', 'floor-yellow-3in', 'floor-white-2in',
      'chart-black-3.2', 'chart-black-6.4', 'chart-red-6.4',
    ]))
    expect(stockById('spike-yellow-12').colorName).toBe('Fluorescent Yellow')
    expect(stockById('spike-pink-12').colorName).toBe('Fluorescent Pink')
  })

  it('offers the full palette exactly once per model for every nominal width', () => {
    expect(new Set(tapeModels.map(m => m.id)).size).toBe(tapeModels.length)
    for (const model of tapeModels) {
      const names = model.colors.map(([name]) => name)
      expect(new Set(names).size).toBe(names.length)
      for (const width of model.widths) {
        const stock = selectModel(model, measuredStock(width))
        expect(stock.width).toBe(width / 1000)
        expect(stock.colorName).toBe(model.preferred)
        expect(modelOptions(stock).map(s => s.colorName)).toEqual(names)
      }
    }
  })

  it('uses separate colors for two cloth tapes with the same swatch name', () => {
    const gaff = stockById('gaffer-electric-blue-48')
    const spike = stockById('spike-electric-blue-12')
    expect(gaff.color).toEqual([1, 99, 212])
    expect(spike.color).toEqual([32, 109, 241])
    expect(modelOptions(gaff)).toHaveLength(21)
    expect(modelOptions(spike)).toHaveLength(19)
    expect(withTapeColor(gaff, spike)).toBe(gaff)
    expect(selectModel(modelFor(gaff)!, gaff, .024).id).toBe('gaffer-electric-blue-24')
    expect(selectModel(modelFor(gaff)!, spike).id).toBe('gaffer-black-24')
  })

  it('shows restricted inks without changing width to accommodate them', () => {
    const narrow = stockById('floor-yellow-1in')
    const clear = stockById('floor-transparent-2in')
    expect(modelOptions(narrow)).toContain(clear)
    expect(withTapeColor(narrow, clear)).toBe(narrow)
    expect(withTapeColor(stockById('floor-yellow-2in'), clear)).toBe(clear)
    expect(clear.uses).not.toContain('key')
    expect(selectModel(modelFor(clear)!, clear, narrow.width)).toBe(narrow)
  })

  it('preserves the caliper reading, material and selected ink through a plan round trip', () => {
    const black = stockById('gaffer-black-48')
    const blue = stockById('gaffer-electric-blue-48')
    const measured = measureRoll(black, .0473)
    const s = newSession('wall')
    setStock(s, measured)
    setStock(s, withTapeColor(measured, blue))
    const f = parseSession(serializeSession(s)).features
    const site = f.site.properties
    const roll = stockById(site.tapeStockId, site.customStock)
    expect(roll).toMatchObject({ id: 'measured', modelId: 'pro-gaff', width: .0473, widthSigma: .0001,
      thickness: black.thickness, finish: 'cloth', color: blue.color, colorName: blue.colorName })
    expect(nominalStock(roll)).toBe(blue)
    expect(modelOptions(roll)).toHaveLength(21)
    expect(f.key.properties.scene.shapes[0].color).toEqual(blue.color)
    expect(site.measuredTapeWidth).toBe(.0473)
  })

  it('leaves legacy measured rolls without model data intact', () => {
    const custom = measuredStock(39.4)
    expect(modelOptions(custom)).toEqual([])
    expect(withTapeColor(custom, stockById('gaffer-black-48'))).toBe(custom)
  })

  it('retains the duct tape scrim on a measured roll', () => {
    const silver = stockById('3939-silver-48')
    expect(modelOptions(silver)).toEqual([silver])
    const s = newSession('wall')
    setStock(s, measureRoll(silver, .0478))
    const saved = parseSession(serializeSession(s)).features.site.properties.customStock
    expect(saved).toMatchObject({ modelId: '3939', finish: 'scrim', width: .0478, colorName: 'Silver' })
  })
})
