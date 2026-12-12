// Tape stock, key-style advice, and lane geometry (the band of tape you lay down, not a centreline).
import { catalogue, nominalStock } from './tapeCatalogue'
import { v3, type Vec3 } from './linalg'
import type { EdgeRef, KeyStyle } from './scene'
import { formatTape, measure, regionalUnits, totalLength, unitValue, type Units } from './units'

const MM = 0.001

export type TapeFinish = 'crepe' | 'cloth' | 'scrim' | 'vinyl' | 'film'
export type TapeUse = 'key' | 'layout' | 'floor' | 'detail'

export interface TapeStock {
  id: string
  modelId?: string
  /** Nominal variant used for a calipered roll. */
  basedOn?: string
  /** Short display name, sentence case. */
  name: string
  family: 'Painter’s' | 'Masking' | 'Gaffer' | 'Duct' | 'Spike' | 'Electrical' | 'Floor marking' | 'Chart' | 'Measured'
  /** Typical products (descriptive, not an endorsement). */
  examples: string
  /** Width as labelled (m). Rolls are slit to this nominal. */
  width: number
  /** What the label says. */
  label: string
  /**
   * 1-sigma of the real width about the label (m): slitting tolerance plus roll-to-roll spread.
   * Engineering estimates; caliper your roll and use a measured stock to beat them.
   */
  widthSigma: number
  /** RMS edge raggedness (m). */
  edgeRag: number
  thickness: number
  color: [number, number, number]
  colorName: string
  finish: TapeFinish
  /** Core inner diameter and full-roll outer diameter (m), for the 3D roll. */
  coreId: number
  rollOd: number
  uses: TapeUse[]
  note?: string
}

export const TAPE_STOCKS = catalogue

export function stockById(id: string | undefined, custom?: TapeStock): TapeStock {
  if (custom && (id === custom.id || id === 'measured')) return custom
  return TAPE_STOCKS.find((s) => s.id === id) ?? TAPE_STOCKS.find((s) => s.id === 'painters-blue-48')!
}

/** Keep the manufacturer's shade in saved stock IDs and measured rolls. */
export function tapeColorName(stock: TapeStock) {
  const base = nominalStock(stock)
  if (base?.colorName === stock.colorName && (base.modelId === 'pro-gaff' || base.modelId === 'pro-spike'))
    return stock.colorName.replace(/\bGrey$/, 'Gray')
  return stock.colorName
}

/** Catalogue names include nominal dimensions. Display the selected unit only. */
export function tapeName(stock: TapeStock, units: Units) {
  return `${tapeColorName(stock)} ${stock.family.toLowerCase()} tape, ${formatTape(stock.width, units)}`
}

export function centringError(units: Units) {
  return `${unitValue(0.001, units, 2)}–${measure(0.002, units, 2)}`
}

/** A stock from a calipered roll: the width is known to the caliper, not the label. */
export function measuredStock(widthMm: number, opts: { sigmaMm?: number; color?: [number, number, number]; finish?: TapeFinish; name?: string } = {}): TapeStock {
  return {
    id: 'measured',
    name: opts.name ?? `Measured ${widthMm.toFixed(1)} mm`,
    family: 'Measured',
    examples: 'Your roll, measured with a caliper',
    width: widthMm * MM,
    label: `${widthMm.toFixed(2)} mm measured`,
    widthSigma: (opts.sigmaMm ?? 0.1) * MM,
    edgeRag: 0.15 * MM,
    thickness: 0.14 * MM,
    color: opts.color ?? stockById(undefined).color,
    colorName: 'Custom',
    finish: opts.finish ?? 'crepe',
    coreId: 76.2 * MM,
    rollOd: 0.11,
    uses: ['key', 'layout', 'floor', 'detail'],
    note: 'Measure the width of the roll at three places with a caliper. Enter the mean. Do not measure stretched tape.',
  }
}

/** A caliper reading changes the width and uncertainty of this roll only. */
export function measureRoll(base: TapeStock, width: number): TapeStock {
  const nominal = nominalStock(base)
  const measured = measuredStock(width * 1000)
  return {
    ...base,
    id: measured.id, family: measured.family, basedOn: nominal?.id,
    name: base.examples + ' · ' + base.colorName + ', measured',
    width, widthSigma: measured.widthSigma, label: measured.label,
  }
}

// ---------------------------------------------------------------------------
// Deciding how to key
// ---------------------------------------------------------------------------

export interface KeySituation {
  units?: Units
  /** A rigid feature exists identically in the twin and in this space (fabricated ring, frame, corner). */
  sharedFeature: boolean
  /** That feature shows a clear edge to the camera (contrast or a shadow line). */
  featureVisible?: boolean
  /** You may cover the feature with tape. */
  featureCoverable?: boolean
  /** Side of the mark that must stay clear of tape (projection area, glass, finished surface). */
  keepClear?: 'inside' | 'outside' | 'none'
  /** The mark is a measured layout (pencil, laser, chalk) rather than a physical feature. */
  layoutFromMarks?: boolean
  /** Farthest distance (m) you will key from, and the camera's focal length in pixels. */
  viewDistance?: number
  focalPx?: number
  stock?: TapeStock
  /** Surface the tape goes on. */
  surface?: 'light' | 'dark' | 'glossy'
}

export interface KeyRecommendation {
  style: KeyStyle
  /** Which tape edge goes on the mark (taped keys). */
  edge: EdgeRef | null
  headline: string
  reasons: string[]
  warnings: string[]
  /** Hand-placement sigma (m) to model for this method. */
  handSigma: number
}

/**
 * Plain rules a layout lead would give. Exact feature beats tape; tape beside a feature you cannot
 * cover; on free layout, tape to the side of the line you measured from; never centre by eye.
 */
export function recommendKey(s: KeySituation, wording?: {
  t: (message: string, values?: Record<string, string>) => string
  displayMeasure: (value: string) => string
  color: (stock: TapeStock) => string
  family: (stock: TapeStock) => string
}): KeyRecommendation {
  // Wording affects only the explanation. Keep the decision and the numerical model language-independent.
  const t = wording?.t ?? ((text, values) => text.replace(/\{(\w+)\}/g, (token, name) => values?.[name] ?? token))
  const show = wording?.displayMeasure ?? ((text: string) => text)
  const units = s.units ?? regionalUnits()
  const reasons: string[] = []
  const warnings: string[] = []
  let style: KeyStyle = 'taped'
  let edge: EdgeRef | null = 'outer'
  let headline = ''
  let handSigma = 0.0006
  if (s.sharedFeature && s.featureVisible !== false) {
    style = 'exact'
    edge = null
    handSigma = 0.0005
    headline = t('Align on the feature, with no tape')
    reasons.push(t('The same edge is in the twin and in this room, so there is no tape error.'))
    reasons.push(t('The app compares its size with the scan in each frame. It shows a warning if they do not agree.'))
    reasons.push(t('Put printed tags near it. They give the scale and a fast first alignment.'))
  } else if (s.sharedFeature) {
    // A shared feature the camera cannot see well: trace it with tape.
    const clearInside = s.keepClear !== 'outside'
    edge = s.featureCoverable ? 'inner' : clearInside ? 'inner' : 'outer'
    headline = t(clearInside ? 'Tape outside the feature, inner edge against it' : 'Tape inside the feature, outer edge against it')
    reasons.push(t('The camera cannot see a clear edge on the feature. The tape gives it a clear edge.'))
    reasons.push(t('Put the tape against the feature. A physical edge gives a much more accurate position than a line by eye.'))
    handSigma = 0.0004
  } else if (s.keepClear && s.keepClear !== 'none') {
    edge = s.keepClear === 'inside' ? 'inner' : 'outer'
    headline = t(s.keepClear === 'inside' ? 'Tape outside the mark, inner edge on it' : 'Tape inside the mark, outer edge on it')
    reasons.push(t(s.keepClear === 'inside' ? 'The inside must have no tape, so the tape is on the other side of the mark.' : 'The outside must have no tape, so the tape is on the other side of the mark.'))
    reasons.push(t('Only the edge on the mark is exact. The app calculates the other edge from the tape width.'))
  } else {
    edge = 'inner'
    headline = t('Tape on one side, with the measured edge on the mark')
    reasons.push(t('Put the tape edge on the mark that you measured to. Then set the side that the tape is on.'))
    reasons.push(t('Centering tape by eye adds about {error} of position error on each side.', { error: show(centringError(units)) }))
  }
  if (s.layoutFromMarks) {
    handSigma = Math.max(handSigma, 0.0008)
    reasons.push(t('Pencil and chalk marks are approximately {width} wide. Put the tape on the same side of each mark.', { width: show(measure(0.001, units, 2)) }))
  }
  const st = s.stock
  if (style === 'taped' && st) {
    if (s.viewDistance && s.focalPx) {
      const px = (st.width * s.focalPx) / s.viewDistance
      const distance = totalLength(s.viewDistance, units)
      const view = t('At {distance}, this {width} tape appears only {px} px wide.', {
        distance: show(distance), width: show(formatTape(st.width, units)), px: show(px.toFixed(1)),
      })
      if (px < 3) warnings.push(view + ' ' + t('Use tape at least {width} wide for a key.', { width: show(formatTape(0.024, units)) }))
      else if (px < 6) warnings.push(view + ' ' + t('Wider tape gives a better alignment.'))
    }
    if (!st.uses.includes('key')) warnings.push(t('{color} {family} tape is better for layout lines than for the key.', {
      color: wording?.color(st) ?? tapeColorName(st), family: wording?.family(st) ?? st.family.toLowerCase(),
    }))
    if (st.finish === 'vinyl' && s.surface === 'glossy') warnings.push(t('Glossy tape on a glossy surface causes glare. Matte gaffer tape gives a more reliable alignment.'))
    if (s.surface === 'dark' && (st.colorName === 'Black' || st.colorName === 'Blue')) warnings.push(t('Dark tape on a dark surface has low contrast. Use white or yellow tape. Then set the contrast to Lighter.'))
    if (st.family !== 'Measured') warnings.push(t('The label width is ±{width} (95%). Measure the roll with a caliper, or let the app find the width from the far edge.', { width: show(measure(2 * st.widthSigma, units)) }))
  }
  return { style, edge, headline, reasons, warnings, handSigma }
}

/** Plain words for the three taping choices. */
export const EDGE_CHOICES: { value: EdgeRef; label: string; detail: string }[] = [
  { value: 'inner', label: 'Tape outside', detail: 'The inner edge of the tape is on the mark. The tape is outside the mark.' },
  { value: 'center', label: 'Centered', detail: 'The tape is centered on the mark. This is difficult by eye. Do not use it for keys.' },
  { value: 'outer', label: 'Tape inside', detail: 'The outer edge of the tape is on the mark. The tape is inside the mark.' },
]

// ---------------------------------------------------------------------------
// Lanes: the band of tape to lay down along a layout line
// ---------------------------------------------------------------------------

export type LaneSide = 'left' | 'right' | 'center' | 'inside' | 'outside'

export interface LaneGeometry {
  closed: boolean
  /** +1: tape on the left of the line direction (seen from the room side of the plane), -1 right, 0 centred. */
  sign: -1 | 0 | 1
  /** The edge that goes on the line (null for centred tape, where no edge is on it). */
  refEdge: Vec3[] | null
  /** The other edge(s): estimated from the tape width. */
  farEdges: Vec3[][]
  /** The two band boundaries, for filling. */
  band: [Vec3[], Vec3[]]
}

export function planeNormal(plane: 'wall' | 'floor'): Vec3 {
  return plane === 'wall' ? [0, 0, 1] : [0, 1, 0]
}

/** Signed area of a closed polyline in its plane, positive when counter-clockwise seen from +n. */
export function signedArea(pts: Vec3[], n: Vec3): number {
  let a: Vec3 = [0, 0, 0]
  for (let i = 0; i < pts.length; i++) a = v3.add(a, v3.cross(pts[i], pts[(i + 1) % pts.length]))
  return v3.dot(a, n) / 2
}

/** Offset a polyline within its plane by d (positive = left of travel, seen from +n). Mitred joins. */
export function offsetPolyline(pts: Vec3[], n: Vec3, d: number, closed = false): Vec3[] {
  const m = pts.length
  if (m < 2 || d === 0) return pts.map((p) => [...p] as Vec3)
  const segN: Vec3[] = []
  const last = closed ? m : m - 1
  for (let i = 0; i < last; i++) {
    const a = pts[i], b = pts[(i + 1) % m]
    const t = v3.normalize(v3.sub(b, a))
    segN.push(v3.normalize(v3.cross(n, t)))
  }
  return pts.map((p, i) => {
    let prev: Vec3 | null, next: Vec3 | null
    if (closed) {
      prev = segN[(i - 1 + segN.length) % segN.length]
      next = segN[i % segN.length]
    } else {
      prev = i > 0 ? segN[i - 1] : null
      next = i < segN.length ? segN[i] : null
    }
    const a = prev ?? next!, b = next ?? prev!
    const bis = v3.normalize(v3.add(a, b))
    const c = v3.dot(bis, a)
    const len = d / Math.max(0.25, c) // clamp very sharp mitres at 4x
    return v3.add(p, v3.scale(bis, len))
  })
}

/**
 * Lane for a layout line: the reference edge is the line itself; the band lies on the chosen side.
 * 'inside'/'outside' need a closed line (or a `towards` point that is inside); 'left'/'right' are
 * relative to the line's direction seen from the room side of the plane.
 */
export function laneGeometry(pts: Vec3[], plane: 'wall' | 'floor', side: LaneSide, width: number, towards?: Vec3): LaneGeometry {
  const n = planeNormal(plane)
  const closed = pts.length > 3 && v3.norm(v3.sub(pts[0], pts[pts.length - 1])) < 0.001
  const P = closed ? pts.slice(0, -1) : pts
  let sign: -1 | 0 | 1
  if (side === 'center') sign = 0
  else if (side === 'left') sign = 1
  else if (side === 'right') sign = -1
  else {
    let insideSign: 1 | -1 = 1
    if (closed) insideSign = signedArea(P, n) >= 0 ? 1 : -1
    else if (towards) {
      const mid = Math.floor(P.length / 2)
      const a = P[Math.max(0, mid - 1)], b = P[Math.min(P.length - 1, mid)]
      const t = v3.normalize(v3.sub(b, a))
      insideSign = v3.dot(v3.sub(towards, a), v3.cross(n, t)) >= 0 ? 1 : -1
    }
    sign = (side === 'inside' ? insideSign : -insideSign) as 1 | -1
  }
  const close = (q: Vec3[]) => (closed ? [...q, q[0]] : q)
  if (sign === 0) {
    const l = close(offsetPolyline(P, n, width / 2, closed)), r = close(offsetPolyline(P, n, -width / 2, closed))
    return { closed, sign, refEdge: null, farEdges: [l, r], band: [l, r] }
  }
  const far = close(offsetPolyline(P, n, sign * width, closed))
  const ref = close(P.map((p) => [...p] as Vec3))
  return { closed, sign, refEdge: ref, farEdges: [far], band: [ref, far] }
}

export function laneSideWords(side: LaneSide): string {
  return side === 'center' ? 'centered' : side === 'inside' ? 'inside the line' : side === 'outside' ? 'outside the line' : side === 'left' ? 'left of the line' : 'right of the line'
}
