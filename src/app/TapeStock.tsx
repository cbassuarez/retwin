// Tape stock picker, lane side picker, key advice and edge verdict, and a 3D product shot of the
// chosen roll. Neutral structure; colour appears only for status and for the tape itself.
import { useEffect, useMemo, useState } from 'react'
import type { BandReport } from '../lib/keying'
import type { EdgeRef } from '../lib/scene'
import { EDGE_CHOICES, TAPE_FAMILIES, TAPE_STOCKS, measuredStock, type KeyRecommendation, type LaneSide, type TapeStock } from '../lib/tape'
import { Badge, Button, Field, NumberInput, Segmented } from './ui'
import '../styles/tape.css'

// ---------------------------------------------------------------------------
// Stock picker
// ---------------------------------------------------------------------------

/** Swatch scale: 0.5 CSS px per mm, the same for every row, so widths compare at a glance. */
const SWATCH_PX_PER_M = 500

function css(c: [number, number, number]) {
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

export function TapeSwatch({ stock, length = 44 }: { stock: TapeStock; length?: number }) {
  const h = Math.max(1.5, stock.width * SWATCH_PX_PER_M)
  return (
    <span className="tape-swatch" aria-hidden>
      <span style={{ width: length, height: h, background: css(stock.color) }} />
    </span>
  )
}

/**
 * Stocks grouped by family, each with a to-scale swatch. `custom` is the user's measured stock,
 * listed under "Measured" when present.
 */
export function TapeStockPicker({ value, custom, onChange, filter }: { value: string; custom?: TapeStock; onChange: (s: TapeStock) => void; filter?: (s: TapeStock) => boolean }) {
  const all = useMemo(() => [...TAPE_STOCKS, ...(custom ? [custom] : [])].filter((s) => !filter || filter(s)), [custom, filter])
  return (
    <div className="tape-list" role="radiogroup" aria-label="Tape type">
      {TAPE_FAMILIES.map((fam) => {
        const rows = all.filter((s) => s.family === fam)
        if (!rows.length) return null
        return (
          <div key={fam} className="tape-family">
            <div className="lbl tape-family-name">{fam}</div>
            {rows.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={value === s.id} className="tape-row" onClick={() => onChange(s)} title={s.note}>
                <TapeSwatch stock={s} />
                <span className="tape-row-name">
                  {s.colorName} {s.family === 'Measured' ? 'measured' : s.family.toLowerCase()}
                  <span className="hint tape-row-examples">{s.examples}</span>
                </span>
                <span className="num tape-row-width">{s.label}</span>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Calipered width of the actual roll. Labels are nominal (a "48 mm" roll is often 47.0–47.6 mm);
 * one caliper reading beats any amount of inference.
 */
export function MeasuredTapeInput({ base, units, onUse }: { base: TapeStock; units: 'in' | 'mm'; onUse: (s: TapeStock) => void }) {
  const [w, setW] = useState(base.width)
  useEffect(() => setW(base.width), [base.width])
  const show = units === 'mm' ? w * 1000 : w / 0.0254
  return (
    <div className="tape-measured">
      <Field label="Measured width" unit={units} hint="Measure a strip of tape at three places with a caliper. Enter the mean.">
        <NumberInput value={show} digits={units === 'mm' ? 1 : 3} step={units === 'mm' ? 0.1 : 0.005} min={0} ariaLabel="Measured tape width" onChange={(v) => setW(units === 'mm' ? v / 1000 : v * 0.0254)} />
      </Field>
      <Button size="sm" onClick={() => onUse(measuredStock(w * 1000, { color: base.color, finish: base.finish, name: `${base.colorName} ${base.family.toLowerCase()}, measured` }))} disabled={!(w > 0.001)}>
        Use measured width
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lane side and key edge choices
// ---------------------------------------------------------------------------

export function LaneSidePicker({ value, onChange, closed, hasTowards }: { value: LaneSide; onChange: (s: LaneSide) => void; closed: boolean; hasTowards?: boolean }) {
  const options: { value: LaneSide; label: string; title: string }[] = closed || hasTowards
    ? [
        { value: 'outside', label: 'Outside', title: 'Tape edge on the line, tape outside it' },
        { value: 'center', label: 'Centred', title: 'Tape centred on the line (by eye, least accurate)' },
        { value: 'inside', label: 'Inside', title: 'Tape edge on the line, tape inside it' },
      ]
    : [
        { value: 'left', label: 'Left', title: 'Tape edge on the line, tape to its left' },
        { value: 'center', label: 'Centred', title: 'Tape centred on the line (by eye, least accurate)' },
        { value: 'right', label: 'Right', title: 'Tape edge on the line, tape to its right' },
      ]
  return <Segmented options={options} value={value} onChange={onChange} block ariaLabel="Tape side" />
}

export function KeyEdgePicker({ value, onChange }: { value: EdgeRef; onChange: (e: EdgeRef) => void }) {
  return <Segmented options={EDGE_CHOICES.map((c) => ({ value: c.value, label: c.label, title: c.detail }))} value={value} onChange={onChange} block ariaLabel="Which tape edge is on the mark" />
}

/** The recommendation for how to key, in words. */
export function KeyAdvice({ rec, onApply, applied }: { rec: KeyRecommendation; onApply?: () => void; applied?: boolean }) {
  return (
    <div className="tape-advice">
      <div className="tape-advice-head">
        <Badge tone="info">{rec.style === 'exact' ? 'Exact key' : 'Taped key'}</Badge>
        <span className="tape-advice-title">{rec.headline}</span>
      </div>
      {rec.reasons.length > 0 && (
        <ul className="tape-advice-list">
          {rec.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {rec.warnings.length > 0 && (
        <ul className="tape-advice-list tape-advice-warn">
          {rec.warnings.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {onApply && (
        <Button size="sm" variant={applied ? 'default' : 'primary'} onClick={onApply} disabled={applied}>
          {applied ? 'Applied' : 'Use this'}
        </Button>
      )}
    </div>
  )
}

const EDGE_LABEL: Record<EdgeRef, string> = { inner: 'Tape outside', center: 'Centred', outer: 'Tape inside' }

/**
 * What the engine sees on the key: which tape edge is on the mark (declared vs measured), how wide
 * the tape really is, and, on a mismatch, the one-tap fix.
 */
export function EdgeVerdict({ band, units, onFix }: { band: BandReport; units: 'in' | 'mm'; onFix?: (e: EdgeRef) => void }) {
  const fmtW = (m: number) => (!Number.isFinite(m) ? '—' : units === 'mm' ? (m * 1000).toFixed(1) : (m / 0.0254).toFixed(3))
  if (band.style === 'exact') {
    const tone = band.sizeCheck === 'ok' ? 'ok' : band.sizeCheck === 'no-scale' || !band.sizeCheck ? 'neutral' : 'bad'
    return (
      <div className="tape-verdict">
        <div className="tape-verdict-row">
          <span className="lbl">Exact key size</span>
          <Badge tone={tone}>{band.sizeCheck === 'ok' ? 'Agrees' : band.sizeCheck === 'off-twin' ? 'Not the twin size' : band.sizeCheck === 'off-nominal' ? 'Not the design size' : 'No scale'}</Badge>
        </div>
        <div className="tape-verdict-row">
          <span className="lbl">Measured</span>
          <span className="num">{fmtW(band.measuredSize ?? NaN)} {units}</span>
        </div>
      </div>
    )
  }
  const acc = band.accumulated
  const conf = acc[band.best]
  const settled = band.frames >= 5
  const tone = band.mismatch ? 'bad' : !settled ? 'neutral' : band.best === band.declared ? 'ok' : 'warn'
  return (
    <div className="tape-verdict" data-mismatch={band.mismatch || undefined}>
      <div className="tape-verdict-row">
        <span className="lbl">Edge on the mark</span>
        <Badge tone={tone}>{!settled ? 'In progress' : band.mismatch ? 'Does not agree' : band.best === band.declared ? 'As set' : 'Not certain'}</Badge>
      </div>
      <div className="tape-verdict-grid">
        <span className="lbl">Setting</span>
        <span>{EDGE_LABEL[band.declared]}</span>
        <span className="lbl">Camera sees</span>
        <span>
          {EDGE_LABEL[band.best]} <span className="num tape-dim">{Number.isFinite(conf) ? `${Math.round(conf * 100)}%` : ''}</span>
        </span>
        <span className="lbl">Tape width</span>
        <span className="num">
          {fmtW(band.widthEst)} <span className="tape-dim">± {fmtW(2 * band.widthEstSigma)} {units}</span>
        </span>
        <span className="lbl">Contrast</span>
        <span>{band.contrastSeen === 'unknown' ? '—' : band.contrastSeen === 'darker' ? 'Tape darker than wall' : 'Tape lighter than wall'}</span>
      </div>
      {band.mismatch && (
        <div className="tape-verdict-fix">
          <p className="hint">The camera sees {EDGE_LABEL[band.best].toLowerCase()} the mark, not {EDGE_LABEL[band.declared].toLowerCase()}. Until you correct this, the alignment can be incorrect by up to one tape width.</p>
          {onFix && (
            <Button size="sm" variant="primary" onClick={() => onFix(band.best)}>
              Change to {EDGE_LABEL[band.best].toLowerCase()}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
