import { AR } from '../vendor/aruco/aruco.js'
import { measure } from './units'

export const TAG_DICTIONARY = 'ARUCO_MIP_36h12'
/** Cells across the full marker, including the one-cell black border. */
export const TAG_CELLS = 8

/** Defaults for the optional print sheet. Registration infers the actual IDs. */
export const floorPrintIds = (count: number) => Array.from({ length: count }, (_, i) => 10 + i)

let dict: ReturnType<typeof makeDict> | null = null
function makeDict() {
  return new AR.Dictionary(TAG_DICTIONARY)
}

/** 6x6 inner bits for a tag id, row-major from the top-left, 1 = white. */
export function tagBits(id: number): number[][] {
  dict ??= makeDict()
  const code = dict.codeList[id]
  if (code == null) throw new Error(`no tag ${id}`)
  const bin = typeof code === 'number' ? code.toString(2).padStart(36, '0') : String(code)
  const bits: number[][] = []
  for (let i = 0; i < 6; i++) bits.push(Array.from({ length: 6 }, (_, j) => (bin[i * 6 + j] === '1' ? 1 : 0)))
  return bits
}

/** Is the tag cell at local (u, v) in [0,1]^2 (u right, v down from the top-left) white? Includes the black border. */
export function tagCellWhite(bits: number[][], u: number, v: number): boolean {
  const j = Math.floor(u * TAG_CELLS), i = Math.floor(v * TAG_CELLS)
  if (i <= 0 || j <= 0 || i >= TAG_CELLS - 1 || j >= TAG_CELLS - 1) return false
  return bits[i - 1][j - 1] === 1
}

/** SVG of one printable tag at exact physical size, with a quiet zone and a check bar. */
export function tagSvg(id: number, sizeMm: number, opts: { label?: string; checkLabel?: (length: string) => string; units?: 'in' | 'mm' } = {}): string {
  const bits = tagBits(id)
  const cell = sizeMm / TAG_CELLS
  // A4 gives 190 mm of width and Letter gives 259.4 mm of height at
  // 10 mm margins. Count the white paper outside the SVG as quiet space.
  // Very large tags need white backing beyond the sides of the paper.
  const margin = cell + 1
  const w = 188
  const left = (w - sizeMm) / 2
  const barMm = 100
  const h = sizeMm + margin * 2 + 24
  let rects = `<rect x="${left}" y="${margin}" width="${sizeMm}" height="${sizeMm}" fill="#000"/>`
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    if (bits[i][j]) rects += `<rect x="${left + (j + 1) * cell}" y="${margin + (i + 1) * cell}" width="${cell + 0.01}" height="${cell + 0.01}" fill="#fff"/>`
  }
  // Only the captions change. The viewBox and print dimensions always use millimetres.
  const units = opts.units ?? 'mm'
  const label = opts.label ?? `retwin tag ${id} · ${measure(sizeMm / 1000, units)} · top ↑`
  const bar = measure(barMm / 1000, units)
  const caption = opts.checkLabel?.(bar) ?? `Check bar · ${bar}. Measure the black square before use.`
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="#fff"/>
${rects}
<text x="12" y="${margin + sizeMm + 7}" font-family="IBM Plex Mono, monospace" font-size="3.6" fill="#333">${escape(label)}</text>
<g transform="translate(12,${margin + sizeMm + 11})">
<rect width="${barMm}" height="2" fill="#000"/>
<text y="7" font-family="IBM Plex Mono, monospace" font-size="3" fill="#555">${escape(caption)}</text>
</g>
</svg>`
}
