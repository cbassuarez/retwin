// One model per row in the picker. A project still records a specific stock
// ID, including the colour and width, so existing files open at their old scale.
import type { TapeStock, TapeFinish, TapeUse } from './tape'
import { proGaff, proSpike, p665, vinyl471, toughStripe, mightyLine, chartpak, type Palette } from './tapeInks'

export interface TapeModel {
  id: string
  brand: string
  name: string
  family: TapeStock['family']
  finish: TapeFinish
  widths: number[] // mm
  colors: Palette
  preferred: string
  // Dimensions in mm. OD and cut tolerances are estimates for a full roll.
  thickness: number
  core: number
  diameter: number
  sigma: number
  rag: number
  uses: TapeUse[]
  note?: string
}

const paper = {
  family: 'Painter’s', finish: 'crepe', thickness: .14, core: 76.2, diameter: 112,
  sigma: .5, rag: .15, uses: ['key', 'layout', 'floor'],
  note: 'Avoid stretching the paper around curves.',
} satisfies Partial<TapeModel>
const cloth = {
  family: 'Gaffer', finish: 'cloth', thickness: .28, core: 76.2, diameter: 125,
  sigma: .7, rag: .25, uses: ['key', 'layout', 'floor'],
  note: 'Matte cloth controls glare. Cut the ends cleanly for a precise edge.',
} satisfies Partial<TapeModel>
const floor = {
  family: 'Floor marking', finish: 'vinyl', thickness: .14, core: 76.2, diameter: 110,
  sigma: .3, rag: .05, uses: ['floor', 'layout', 'key'], preferred: 'Yellow',
  note: 'The surface is glossy, so lights can cause glare.',
} satisfies Partial<TapeModel>

export const tapeModels: TapeModel[] = [
  { ...paper, id: 'scotchblue', brand: '3M', name: 'ScotchBlue Original 2090', widths: [18, 24, 36, 48, 72],
    thickness: .1245, colors: [['Blue', 0x4e8dd0]], preferred: 'Blue' },
  { ...paper, id: 'frogtape', brand: 'FrogTape', name: 'Multi-Surface', widths: [24, 36, 48],
    colors: [['Green', 0x79bd44]], preferred: 'Green' },
  { ...cloth, id: 'pro-gaff', brand: 'Pro Tapes', name: 'Pro Gaff', widths: [24, 48], colors: proGaff, preferred: 'Black' },
  { ...cloth, id: 'p665', brand: 'Shurtape', name: 'P-665', widths: [48, 72], thickness: .292, colors: p665, preferred: 'Gray' },
  { ...cloth, id: '3939', brand: '3M', name: 'Heavy Duty Duct Tape 3939', family: 'Duct', finish: 'scrim',
    widths: [24, 48, 72, 96], thickness: .22, diameter: 149, colors: [['Silver', 0xa8aab0]], preferred: 'Silver',
    note: 'The film over the cloth can catch glare. Check the contrast from the camera position.' },
  { ...cloth, id: 'pro-spike', brand: 'Pro Tapes', name: 'Pro Spike', family: 'Spike', widths: [12],
    sigma: .4, rag: .2, diameter: 70, core: 25.4, uses: ['detail', 'floor'], colors: proSpike, preferred: 'Fluorescent Yellow' },
  { ...floor, id: '471', brand: '3M', name: 'Vinyl 471', widths: [25.4, 50.8, 76.2], colors: vinyl471 },
  { ...floor, id: 'b514', brand: 'Brady', name: 'ToughStripe B-514', finish: 'film', thickness: .20, diameter: 120,
    widths: [50.8, 76.2, 101.6], colors: toughStripe },
  { ...floor, id: 'mighty', brand: 'Mighty Line', name: 'Solid Color', thickness: 1.27, diameter: 237,
    widths: [50.8, 76.2, 101.6], colors: mightyLine },
  { id: '33plus', brand: '3M', name: 'Scotch Super 33+', family: 'Electrical', finish: 'vinyl', widths: [19],
    colors: [['Black', 0x242223]], preferred: 'Black', sigma: .4, rag: .05, thickness: .18, core: 31.75, diameter: 75,
    uses: ['layout', 'detail'], note: 'Lay it without tension. Vinyl narrows when stretched.' },
  { id: 'chartpak', brand: 'Chartpak', name: 'Graphic Art Tape', family: 'Chart', finish: 'film', widths: [3.2, 6.4],
    colors: chartpak, preferred: 'Black', sigma: .1, rag: .03, thickness: .1, core: 25.4, diameter: 50, uses: ['detail'] },
  { ...paper, id: 'masking', brand: 'Unbranded', name: 'General purpose', family: 'Masking', widths: [24],
    colors: [['Tan', 0xd6c496]], preferred: 'Tan', sigma: .7, rag: .2, uses: ['layout'],
    note: 'Low contrast on light walls. Use for marks only.' },
]

function stockId(model: string, mm: number, name: string) {
  const ink = name.toLowerCase().replace(/ /g, '-')
  switch (model) {
    case 'scotchblue': return 'painters-blue-' + mm
    case 'frogtape': return 'painters-green-' + mm
    case 'masking': return 'masking-' + mm
    case 'pro-gaff': return 'gaffer-' + ink + '-' + mm
    case 'pro-spike':
      // These short IDs were used for the fluorescent rolls in the first catalogue.
      if (ink === 'fluorescent-yellow' || ink === 'fluorescent-pink') return 'spike-' + ink.replace('fluorescent-', '') + '-' + mm
      return 'spike-' + (ink === 'yellow' || ink === 'pink' ? 'solid-' : '') + ink + '-' + mm
    case '471': return 'floor-' + ink + '-' + Math.round(mm / 25.4) + 'in'
    case '33plus': return 'electrical-black-' + mm
    case 'chartpak': return 'chart-' + ink + '-' + mm
    default: return model + '-' + ink + '-' + mm
  }
}

export const catalogue = tapeModels.flatMap(model =>
  model.widths.flatMap(mm => model.colors.filter(([name]) =>
    model.id !== '471' || mm === 50.8 || !['Transparent', 'Purple', 'Brown'].includes(name)
  ).map(([name, rgb]): TapeStock => ({
    id: stockId(model.id, mm, name), modelId: model.id,
    name: model.brand + ' ' + model.name + ' · ' + name + ' · ' + mm + ' mm',
    family: model.family, examples: model.brand + ' ' + model.name, finish: model.finish,
    colorName: name, color: [rgb >> 16, (rgb >> 8) & 255, rgb & 255],
    width: mm / 1000, label: mm + ' mm', widthSigma: model.sigma / 1000, edgeRag: model.rag / 1000,
    thickness: model.thickness / 1000, coreId: model.core / 1000, rollOd: model.diameter / 1000,
    uses: name === 'Transparent' ? ['layout'] : mm < 24 && model.family === 'Painter’s' ? ['layout', 'detail'] : model.uses,
    note: model.note,
  }))),
)

export function modelFor(stock: TapeStock) {
  return tapeModels.find(model => model.id === stock.modelId)
}

export function nominalStock(stock: TapeStock) {
  if (stock.id === 'measured') return catalogue.find(item => item.id === stock.basedOn)
  return stock
}

export function modelOptions(stock: TapeStock) {
  const base = nominalStock(stock)
  if (!base) return []
  const variants = catalogue.filter(item => item.modelId === base.modelId)
  // Show the whole range. A swatch restricted to another width stays visible
  // with its required size, so choosing ink can never silently change scale.
  return modelFor(base)?.colors.map(([name]) => {
    const matches = variants.filter(item => item.colorName === name)
    return matches.find(item => item.width === base.width) ?? matches[0]
  }) ?? []
}

// Preserve the closest width when changing model. Within a model, preserve the selected ink.
export function selectModel(model: TapeModel, current: TapeStock, width = current.width) {
  const base = nominalStock(current)
  const mm = model.widths.reduce((a, b) => Math.abs(width - a / 1000) <= Math.abs(width - b / 1000) ? a : b)
  const choices = catalogue.filter(s => s.modelId === model.id && s.width === mm / 1000)
  const preferred = choices.find(s => s.colorName === model.preferred) ?? choices[0]
  return model.id === base?.modelId ? choices.find(s => s.colorName === current.colorName) ?? preferred : preferred
}

// A measured roll retains its caliper value, material and tolerances when recoloured.
export function withTapeColor(stock: TapeStock, ink: TapeStock): TapeStock {
  const base = nominalStock(stock)
  if (!base || base.modelId !== ink.modelId || base.width !== ink.width) return stock
  if (stock.id !== 'measured') return ink
  return { ...stock, basedOn: ink.id, color: ink.color, colorName: ink.colorName, uses: ink.uses, name: ink.examples + ' · ' + ink.colorName + ', measured' }
}
