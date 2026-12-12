import { t as tr } from '../i18n'
// Tape lanes: the band of real tape the user lays down, drawn at its true width on the chosen side
// of the layout line. The reference edge (the one that sits on the line, and the one the user
// aligns to) is solid and heat-coloured by its 95% error; the far edge is dashed and neutral,
// because where it lands depends on the roll's real width, not on the key.
import { project, type Intrinsics } from '../lib/camera'
import { gradeSticky, heat, pointAlong, resample, type Grade } from '../lib/layout'
import { v3, type Vec2, type Vec3 } from '../lib/linalg'
import { combine95, surfaceUncertainty, type IntrinsicSigmas, type Solution } from '../lib/pose'
import type { Tolerance } from '../lib/profiles'
import type { LayoutLine } from '../lib/session'
import { laneGeometry, laneSideWords, planeNormal, type LaneSide, type TapeStock } from '../lib/tape'
import type { LineStat } from './FieldStage'
import { fmtLen } from './ui'

const SANS = '"IBM Plex Sans", system-ui, sans-serif'
const MONO = '"IBM Plex Mono", ui-monospace, monospace'
const PLATE_FILL = 'rgba(16,18,20,0.82)'
const PLATE_LINE = 'rgba(255,255,255,0.14)'
const TEXT_1 = '#e6e8ea'
const TEXT_2 = 'rgba(230,232,234,0.72)'
const FAR_EDGE = 'rgba(230,232,234,0.6)'

/** Per-line grade memory, so an edge hovering on a threshold does not flicker solid/dashed. */
export type LaneMemo = Map<string, Grade[]>

export interface TapeLaneOptions {
  stock: TapeStock
  /** Which side of the line the tape goes: the line is the reference edge, except 'center'. */
  side: LaneSide
  /** Open lines: a point on the 'inside' side. */
  towards?: Vec3
  /** Overrides the stock width (m), e.g. a calipered roll. */
  width?: number
  tolerance: Tolerance
  focalSigma: number
  /** Principal point and k1 uncertainty, as the engine models them. */
  intrinsics?: IntrinsicSigmas
  keySigma: number
  trust: number
  units: 'in' | 'mm'
  /** Drawing units per CSS pixel (FieldStage: px * dpr). */
  cssPx: number
  /** Sample spacing along the line (m). Default 20 mm. */
  spacing?: number
  /** Overall opacity (e.g. 0.45 while holding through a dropout). */
  alpha?: number
  /**
   * The phone is turning faster than GRADE_MAX_RATE: rolling shutter and frame latency move the
   * overlay by more than the error model covers. Draw the lane neutral and ungraded until still.
   */
  moving?: boolean
  /** An ungraded frame can still support a diagnostic reading while stationary. */
  preview?: boolean
  /** Keep diagnostic guides and check targets, hide only the full-width tape. */
  alignmentPreview?: boolean
  /** Draw the label plate. Default true. */
  label?: boolean
  checkable?: boolean
  /** Hysteresis memory across frames (keep one per stage). */
  memo?: LaneMemo
}


const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const heatA = (r95: number, tol: Tolerance, a: number) => heat(r95, tol).replace('rgb(', 'rgba(').replace(')', `,${a})`)

/** Resample two matching polylines (same vertex count) segment by segment, keeping them paired. */
function resamplePair(a: Vec3[], b: Vec3[], spacing: number): [Vec3[], Vec3[]] {
  const A: Vec3[] = [a[0]], B: Vec3[] = [b[0]]
  for (let i = 0; i + 1 < a.length; i++) {
    const L = Math.max(v3.norm(v3.sub(a[i + 1], a[i])), v3.norm(v3.sub(b[i + 1], b[i])))
    const n = Math.max(1, Math.ceil(L / spacing))
    for (let k = 1; k <= n; k++) {
      A.push(v3.lerp(a[i], a[i + 1], k / n))
      B.push(v3.lerp(b[i], b[i + 1], k / n))
    }
  }
  return [A, B]
}

function inImage(u: Vec2 | null, K: Intrinsics, m = 0): u is Vec2 {
  return !!u && u[0] >= -0.5 - m && u[1] >= -0.5 - m && u[0] < K.width - 0.5 + m && u[1] < K.height - 0.5 + m
}

/**
 * Draw one layout line as a tape lane. The context's transform must map image pixels (K) to the
 * canvas, as FieldStage sets it. Pass the settled (or held) pose: nothing here depends on time,
 * and grades carry hysteresis through `memo`, so a still pose draws a still lane.
 */
export function drawTapeLane(ctx: CanvasRenderingContext2D, K: Intrinsics, sol: Solution, line: LayoutLine, opts: TapeLaneOptions): LineStat {
  const css = opts.cssPx
  const tol = opts.tolerance
  const spacing = opts.spacing ?? 0.02
  const width = opts.width ?? opts.stock.width
  const n = planeNormal(line.plane)
  const geo = laneGeometry(line.pts, line.plane, opts.side, width, opts.towards)
  const pose = sol.pose
  const baseAlpha = opts.alpha ?? 1

  // The line the user aligns to: the reference edge, or the centreline for a centred lane.
  const guide = geo.refEdge ?? (geo.closed ? [...line.pts] : line.pts)
  const pts = resample(guide, spacing)
  const pix: (Vec2 | null)[] = []
  const r95: number[] = []
  for (const X of pts) {
    const u = surfaceUncertainty(K, sol, X, n, opts.focalSigma, opts.intrinsics)
    r95.push(combine95(u.sigmaMajor, opts.keySigma) * opts.trust)
    pix.push(u.pixel)
  }
  const prevGrades = opts.memo?.get(line.id)
  const grades = r95.map((r, i) => gradeSticky(r, tol, prevGrades && prevGrades.length === r95.length ? prevGrades[i] : undefined))
  const moving = !!opts.moving || !!opts.preview
  // Grades carry over a movement unchanged: they describe the still pose.
  if (!moving) opts.memo?.set(line.id, grades)
  const vis = r95.filter((_, i) => inImage(pix[i], K))
  const stat: LineStat = { max: moving || !vis.length ? NaN : vis.reduce((a, b) => Math.max(a, b)), visible: vis.length > 0 }
  if (!stat.visible) return stat

  ctx.save()
  ctx.globalAlpha = baseAlpha
  ctx.lineJoin = 'round'

  // 1. The band, in the stock's colour, more transparent where the key is less sure.
  const [bandA, bandB] = resamplePair(geo.band[0], geo.band[1], spacing)
  const pa = bandA.map((X) => project(K, pose, X))
  const pb = bandB.map((X) => project(K, pose, X))
  // Grade for band segment i: nearest guide sample by arc fraction.
  const gradeAt = (i: number, N: number) => grades[Math.min(grades.length - 1, Math.round((i / Math.max(1, N - 1)) * (grades.length - 1)))]
  if (!opts.alignmentPreview) for (const [g, a] of [['ok', 0.34], ['warn', 0.26], ['bad', 0.14]] as const) {
    ctx.beginPath()
    let any = false
    for (let i = 0; i + 1 < bandA.length; i++) {
      if (gradeAt(i, bandA.length) !== g) continue
      const q = [pa[i], pa[i + 1], pb[i + 1], pb[i]]
      if (q.some((u) => !u) || !q.some((u) => inImage(u, K, 40))) continue
      ctx.moveTo(q[0]![0], q[0]![1])
      for (let k = 1; k < 4; k++) ctx.lineTo(q[k]![0], q[k]![1])
      ctx.closePath()
      any = true
    }
    if (any) {
      ctx.fillStyle = moving ? 'rgba(180,192,204,.26)' : rgba(opts.stock.color, a)
      ctx.fill('nonzero')
    }
  }

  // 2. Error corridor around the guide: its half-width is the 95% radius.
  ctx.lineCap = 'butt'
  for (let i = 0; i + 1 < pts.length && !moving; i++) {
    const a = pix[i], b = pix[i + 1]
    if (!inImage(a, K, 40) || !inImage(b, K, 40)) continue
    const mpp = v3.norm(v3.sub(pts[i + 1], pts[i])) / Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]))
    const half = Math.min(80 * css, r95[i] / mpp)
    ctx.strokeStyle = heatA(r95[i], tol, 0.16)
    ctx.lineWidth = Math.max(css, half * 2)
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke()
  }

  // 3. Far edge(s): neutral, dashed. For a centred lane these are both edges.
  ctx.setLineDash([5 * css, 4 * css])
  ctx.lineWidth = 1.25 * css
  ctx.strokeStyle = FAR_EDGE
  if (!opts.alignmentPreview) for (const far of geo.farEdges) {
    const fp = resample(far, spacing).map((X) => project(K, pose, X))
    ctx.beginPath()
    let pen = false
    for (const u of fp) {
      if (!inImage(u, K, 40)) { pen = false; continue }
      if (pen) ctx.lineTo(u[0], u[1])
      else ctx.moveTo(u[0], u[1])
      pen = true
    }
    ctx.stroke()
  }

  // 4. The guide: solid and heat-coloured where it is good enough to tape to, dashed where not.
  //    A centred lane's guide is a thin centreline: the tape's edges are what the eye lines up.
  const guideW = (geo.refEdge ? 2 : 1) * css
  ctx.lineWidth = guideW
  ctx.lineCap = 'round'
  let dashPos = 0
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pix[i], b = pix[i + 1]
    if (!inImage(a, K, 40) || !inImage(b, K, 40)) continue
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
    const bad = grades[i] === 'bad' && !moving
    ctx.setLineDash(bad ? [6 * css, 5 * css] : [])
    ctx.lineDashOffset = bad ? -dashPos : 0
    ctx.lineCap = bad ? 'butt' : 'round'
    ctx.strokeStyle = moving ? FAR_EDGE : heat(r95[i], tol)
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke()
    dashPos += segLen
  }
  ctx.setLineDash([])

  // 5. End ticks across the band (open lines): where the tape starts and stops.
  if (!geo.closed && !opts.alignmentPreview) {
    ctx.strokeStyle = TEXT_1
    ctx.lineWidth = 1.5 * css
    ctx.lineCap = 'butt'
    for (const k of [0, bandA.length - 1]) {
      const a = pa[k], b = pb[k]
      if (!inImage(a, K, 40) || !inImage(b, K, 40)) continue
      const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]) || 1
      const ext = 4 * css
      ctx.beginPath()
      ctx.moveTo(a[0] - (d[0] / L) * ext, a[1] - (d[1] / L) * ext)
      ctx.lineTo(b[0] + (d[0] / L) * ext, b[1] + (d[1] / L) * ext)
      ctx.stroke()
    }
  }

  // 6. Label plate on the far side of the guide from the band.
  // Choose the station nearest the centre of the frame. The cross, label
  // and saved check all refer to this exact surface point, even on a bend.
  const target = [0.5, 0.3, 0.7, 0.1, 0.9].flatMap((fraction) => {
    const X = pointAlong(guide, fraction)
    const pixel = project(K, pose, X)
    return inImage(pixel, K) ? [{ X, fraction, pixel, dist: Math.hypot(pixel[0] - (K.width - 1) / 2, pixel[1] - (K.height - 1) / 2) }] : []
  }).sort((a, b) => a.dist - b.dist)[0]
  if (opts.label !== false && target) {
    const { X, pixel: mid, fraction } = target
    const u = surfaceUncertainty(K, sol, X, n, opts.focalSigma, opts.intrinsics)
    const predicted = combine95(u.sigmaMajor, opts.keySigma)
    const displayed = predicted * opts.trust
    if (opts.checkable && !opts.moving && predicted > 0 && Number.isFinite(displayed)) {
      stat.mark = { X, predicted, displayed, fraction, pixel: mid }
      stat.max = Math.max(stat.max, displayed)
      ctx.beginPath()
      ctx.arc(mid[0], mid[1], 5 * css, 0, 2 * Math.PI)
      ctx.strokeStyle = '#101214'
      ctx.lineWidth = 4 * css
      ctx.stroke()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 2 * css
      ctx.stroke()
    }
    const j = Math.round(fraction * (bandB.length - 1))
    const into = pb[j]
    let dir: Vec2 = [0, -1]
    if (geo.refEdge && into) {
      const d = [into[0] - mid[0], into[1] - mid[1]], L = Math.hypot(d[0], d[1])
      if (L > 1e-3) dir = [-d[0] / L, -d[1] / L]
    }
    drawPlate(ctx, mid, dir, css, [
      moving
        ? [
            { text: line.label, font: `500 ${11.5 * css}px ${SANS}`, color: TEXT_1 },
            { text: opts.moving ? tr("  hold the phone still") : tr("  preview only"), font: `400 ${11.5 * css}px ${SANS}`, color: TEXT_2 },
          ]
        : [
            { text: line.label, font: `500 ${11.5 * css}px ${SANS}`, color: TEXT_1 },
            { text: `  ${Math.round(fraction * 100)}%  ±`, font: `500 ${11.5 * css}px ${SANS}`, color: TEXT_2 },
            { text: fmtLen(displayed, opts.units), font: `500 ${11.5 * css}px ${MONO}`, color: TEXT_1 },
            { text: ` ${opts.units}`, font: `500 ${11.5 * css}px ${SANS}`, color: TEXT_2 },
          ],
      [
        { text: `${capitalise(opts.side === 'center' ? tr("tape centered on the line") : tr('tape {side}', { side: tr(laneSideWords(opts.side)) }))} · `, font: `400 ${10.5 * css}px ${SANS}`, color: TEXT_2 },
        ...numberRuns(opts.stock.label, 10.5 * css, TEXT_2),
      ],
    ], moving ? FAR_EDGE : heat(displayed, tol))
  }
  ctx.restore()

  return stat
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

interface Run { text: string; font: string; color: string }

/** Split a label like "48 mm" or "1.88 in" into mono number runs and sans word runs. */
function numberRuns(s: string, size: number, color: string): Run[] {
  const out: Run[] = []
  for (const m of s.matchAll(/(\d+(?:[./]\d+)*)|([^\d]+)/g)) {
    out.push({ text: m[0], font: `${m[1] ? 500 : 400} ${size}px ${m[1] ? MONO : SANS}`, color })
  }
  return out
}

/** Dark translucent plate with a status dot; rows of mixed-font runs. */
function drawPlate(ctx: CanvasRenderingContext2D, anchor: Vec2, dir: Vec2, css: number, rows: Run[][], dot: string) {
  const padX = 8 * css, padY = 5 * css, dotW = 14 * css, rowH = [15 * css, 13.5 * css]
  const widths = rows.map((r) => r.reduce((w, run) => { ctx.font = run.font; return w + ctx.measureText(run.text).width }, 0))
  const w = Math.max(...widths) + padX * 2 + dotW
  const h = rows.reduce((s, _, i) => s + rowH[Math.min(i, rowH.length - 1)], 0) + padY * 2
  const gap = 12 * css
  const cx = anchor[0] + dir[0] * (gap + Math.abs(dir[0]) * (w / 2) + Math.abs(dir[1]) * (h / 2) * 0.6)
  const cy = anchor[1] + dir[1] * (gap + Math.abs(dir[1]) * (h / 2) + Math.abs(dir[0]) * (w / 2) * 0.15)
  const x0 = Math.min(ctx.canvas.width / ctx.getTransform().a - w, Math.max(0, cx - w / 2)), y0 = cy - h / 2
  ctx.globalAlpha = Math.max(ctx.globalAlpha, 0.9)
  ctx.fillStyle = PLATE_FILL
  ctx.strokeStyle = PLATE_LINE
  ctx.lineWidth = css
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.roundRect(x0, y0, w, h, 3 * css)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = dot
  ctx.beginPath()
  ctx.arc(x0 + padX + 3 * css, y0 + padY + rowH[0] / 2, 3 * css, 0, Math.PI * 2)
  ctx.fill()
  let y = y0 + padY
  rows.forEach((r, i) => {
    const rh = rowH[Math.min(i, rowH.length - 1)]
    let x = x0 + padX + dotW
    for (const run of r) {
      ctx.font = run.font
      ctx.fillStyle = run.color
      ctx.textBaseline = 'middle'
      ctx.fillText(run.text, x, y + rh / 2)
      x += ctx.measureText(run.text).width
    }
    y += rh
  })
  ctx.textBaseline = 'alphabetic'
}
