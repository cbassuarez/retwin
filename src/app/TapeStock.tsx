import { t, displayMeasure, formatNumber, locale } from '../i18n'
import { Ruler } from 'lucide-react'
import { RollLabel } from './RollLabel'
import { useSelectionStrip } from './selectionStrip'
import { TapeSample } from './TapeSample'
// Tape stock picker, lane side picker, key advice and edge verdict, and a 3D product shot of the
// chosen roll. Neutral structure; colour appears only for status and for the tape itself.
import { lazy, Suspense, useId, useState } from 'react'
import { formatTape, measure, metres, regionalUnits, unitValue, type Units } from '../lib/units'
import type { BandReport } from '../lib/keying'
import type { EdgeRef } from '../lib/scene'
import {
  EDGE_CHOICES,
  measureRoll,
  tapeColorName,
  type KeyRecommendation,
  type LaneSide,
  type TapeStock,
} from '../lib/tape'
import { Checkmark, ChevronDown, Close } from './icons'
import { modelFor, modelOptions, nominalStock, selectModel, tapeModels, withTapeColor } from '../lib/tapeCatalogue'
import { Badge, Button, Dialog, Field, Segmented } from './ui'
import '../styles/tape.css'

// ---------------------------------------------------------------------------
// Stock picker
// ---------------------------------------------------------------------------

const Roll = lazy(() => import('./TapeRoll3D'))

export function TapePreview({ stock, hero = false, units = regionalUnits() }: { stock: TapeStock; hero?: boolean; units?: Units }) {
  const width = hero ? 560 : 92,
    height = hero ? 358 : 64
  return (
    <Suspense fallback={<span style={{ width, maxWidth: '100%', aspectRatio: '1.5' }} aria-hidden />}>
      <Roll {...{ stock, width, height, units }} interactive={hero} />
    </Suspense>
  )
}

type Choice = { stock: TapeStock; units: Units; onChange: (s: TapeStock) => void }

export const finishName = { crepe: 'Crepe paper', cloth: 'Woven cloth', scrim: 'Film over cloth', vinyl: 'Vinyl', film: 'Film' }

function ModelPicker({ stock, units, onChange }: Choice) {
  const [open, show] = useState(false)
  const model = modelFor(stock)
  const label = useId()
  return <>
    <button type="button" className="model-open" aria-haspopup="dialog" aria-expanded={open} onClick={() => show(true)}>
      <span className="model-info">
        <strong>{model ? model.id === 'masking' ? t('Unbranded General purpose') : model.brand + ' ' + model.name : t('Measured roll')}</strong>
        <span>{t('{family} tape', {family: t(model?.family ?? finishName[stock.finish])})}</span>
      </span>
      <span className="model-change">{t('Change')} <ChevronDown size={18} /></span>
    </button>
    {open && <Dialog className="roll-library" labelledBy={label} onClose={() => show(false)}>
      <header>
        <h2 id={label}>{t('Choose a tape model')}</h2>
        <button type="button" aria-label={t('Close')} onClick={() => show(false)}><Close /></button>
      </header>
      <div className="tape-list">
        {tapeModels.map(row => {
          const selected = row.id === model?.id
          const sample = selectModel(row, stock)
          const count = row.colors.length
          return <button type="button" key={row.id} className="tape-row" aria-pressed={selected}
            title={sample.note && t(sample.note)} data-autofocus={selected || undefined}
            onClick={() => { show(false); if (!selected) onChange(sample) }}>
            <span aria-hidden="true"><TapePreview stock={sample} units={units} /></span>
            <span className="model-info">
              <strong>{row.id === 'masking' ? t('Unbranded') + ' ' + t('General purpose') : row.brand + ' ' + row.name}</strong>
              <span>{t('{family} tape', {family: t(row.family)})} · {row.widths.length} {t(row.widths.length === 1 ? 'width' : 'widths')}</span>
            </span>
            <span className="model-count">{count} {t(count === 1 ? 'color' : 'colors')}</span>
            {selected && <Checkmark size={20} />}
          </button>
        })}
      </div>
    </Dialog>}
  </>
}

// Model and width determine the physical roll. Caliper readings are kept
// separately so comparing colours can never change the measured dimension.
export function TapeControls({ stock, custom, units, onChange, scan }: Choice & { custom?: TapeStock; scan?: boolean }) {
  const model = modelFor(stock)
  const [editing, edit] = useState(false)
  const measured = stock.family === 'Measured'
  const strip = useSelectionStrip(measured ? 'measured' : stock.width)
  const remembered = measured ? stock : custom?.modelId === stock.modelId ? custom : undefined
  const choose = (s: TapeStock) => { edit(false); onChange(s) }
  const alternate = units === 'mm' ? 'in' : 'mm'
  // Keep a common scale across everyday rolls. Fit extra-wide floor tape
  // and enlarge fine chart tape as a set so each cut remains legible.
  const scaleMm = Math.max(model?.family === 'Chart' ? 0 : 72, ...(model?.widths ?? []))
  return <div className="tape-stock-picker">
    <div className="stock-heading">
      <span className="tape-label">{t('Tape model')}</span>
      {scan && <RollLabel select={choose} />}
    </div>
    <ModelPicker stock={stock} units={units} onChange={choose} />
    <div className="stock-heading width-label">
      <span className="tape-label">{t('Width')} · {units}</span>
      <button type="button" aria-expanded={editing} onClick={() => edit(!editing)}>
        {editing ? <Close size={18} /> : <Ruler size={18} aria-hidden />}
        {editing ? t('Cancel') : measured ? t('Edit measurement') : t('Enter measured width')}
      </button>
    </div>
    <div className="width-picks" role="group" data-count={model?.widths.length}
      aria-label={t(units === 'mm' ? 'Tape width in millimeters' : 'Tape width in inches')}
      style={{gridTemplateColumns: 'repeat(' + (model?.widths.length || 1) + ', minmax(0, 1fr))'}}>
      {model?.widths.map(mm => {
        const option = selectModel(model, stock, mm / 1000)
        const other = displayMeasure(formatTape(option.width, alternate))
        const selected = !measured && stock.width === option.width
        return <button type="button" className="width-sample num" key={mm}
          aria-label={displayMeasure(formatTape(option.width, units)) + ', ' + other}
          aria-pressed={selected} onClick={() => choose(option)}>
          <TapeSample stock={option} fraction={mm / scaleMm} />
          <strong>{formatNumber(unitValue(option.width, units))}</strong>
          <small>{other}</small>
          {selected && strip}
        </button>
      })}
      {remembered && <button type="button" className="width-saved" aria-pressed={measured}
        onClick={() => choose(remembered)}>
        <span>{t('Measured')}</span>
        <span className="num">{displayMeasure(formatTape(remembered.width, units))}</span>
        {measured && <Checkmark size={18} />}
        {measured && strip}
      </button>}
    </div>
    {editing && <MeasuredTapeInput key={stock.width + units} base={stock} units={units} onUse={choose} />}
  </div>
}

// Custom swatch text belongs to the author, even if it matches a translated term.
export function rollColor(stock: TapeStock) {
  const name = tapeColorName(stock)
  return nominalStock(stock)?.colorName === stock.colorName && stock.modelId ? t(name) : name
}

function darkInk([r, g, b]: TapeStock['color']) {
  const linear = (c: number) => c < 11 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4
  return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b) > .179
}

// Pointer movement auditions a colour locally. Only a radio change commits
// it to the plan. Native radio navigation also handles arrow keys and touch.
export function TapeDisplay({ stock, units, onChange }: Choice) {
  const [hover, preview] = useState<TapeStock>()
  const id = useId()
  const colors = modelOptions(stock)
  const active = nominalStock(stock) ?? stock
  const otherWidth = colors.find(c => c.width !== active.width)
  const shown = hover && colors.includes(hover) ? withTapeColor(stock, hover) : stock
  const chip = (color: TapeStock) => ({
    backgroundColor: 'rgb(' + color.color.join(',') + ')',
    color: darkInk(color.color) ? '#101214' : '#fff',
  })
  return <>
    <TapePreview stock={shown} units={units} hero />
    <figcaption>
      <strong>{rollColor(shown)}</strong>
      <span className="num">{displayMeasure(formatTape(stock.width, units))}</span>
    </figcaption>
    <p className="roll-spec">
      {t(finishName[stock.finish])} · {t('{depth} thick', {depth: displayMeasure(measure(stock.thickness, units, units === 'in' ? 4 : 2))})}
      <span>{t('Drag to rotate')}</span>
    </p>
    {colors.length > 1 ?
      <div className="tape-inks" role="radiogroup" aria-label={t('Tape color')} data-count={colors.length}
        onPointerLeave={() => preview(undefined)} onKeyDown={() => preview(undefined)}>
        {colors.map(color => {
          const available = color.width === active.width
          const name = rollColor(color) + (available ? '' : ' · ' + t('{width} only', {width: displayMeasure(formatTape(color.width, units))}))
          return <label key={color.id} title={name} onPointerEnter={e => {
            if (e.pointerType === 'mouse') preview(available ? color : undefined)
          }}>
            <input type="radio" name={id} disabled={!available} checked={color.id === active.id} aria-label={name}
              onChange={() => { preview(undefined); onChange(withTapeColor(stock, color)) }} />
            <span style={chip(color)} className={color.colorName === 'Transparent' ? 'clear-tape' : ''}>
              {active.id === color.id && <Checkmark size={20} />}
            </span>
          </label>
        })}
        {otherWidth && <small>{t('Slashed colors come in {width} only.', {width: displayMeasure(formatTape(otherWidth.width, units))})}</small>}
      </div> :
      <div className="tape-single"><span style={chip(stock)} />{colors.length === 1 ? t('Only color for this model') : t('Measured roll')}</div>}
  </>
}

/**
 * Calipered width of the actual roll. Labels are nominal (a "48 mm" roll is often 47.0–47.6 mm);
 * one caliper reading beats any amount of inference.
 */
function MeasuredTapeInput({ base, units, onUse }: { base: TapeStock; units: 'in' | 'mm'; onUse: (s: TapeStock) => void }) {
  const [draft, setDraft] = useState<string>()
  const w = draft === undefined ? base.width : metres(Number(draft), units)
  return (
    <div className="tape-measured">
      <Field label={t('Measured width')} unit={units} hint={t('Measure a strip of tape at three places with a caliper. Enter the mean.')}>
        <input
          className="field-input num" type="number" inputMode="decimal"
          value={draft ?? unitValue(base.width, units)}
          step={units === 'mm' ? 0.1 : 0.005}
          min={0}
          aria-label={t('Measured tape width')}
          onChange={e => setDraft(e.currentTarget.value)}
        />
      </Field>
      <Button
        size="sm"
        onClick={() => onUse(measureRoll(base, w))}
        disabled={!(w > 0.001 && w < 0.3)}
      >
        {t('Use measured width')}
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lane side and key edge choices
// ---------------------------------------------------------------------------

export function LaneSidePicker({
  value,
  onChange,
  closed,
  hasTowards,
}: {
  value: LaneSide
  onChange: (s: LaneSide) => void
  closed: boolean
  hasTowards?: boolean
}) {
  const options: { value: LaneSide; label: string; title: string }[] =
    closed || hasTowards
      ? [
          { value: 'outside', label: t('Outside'), title: t('Tape edge on the line, tape outside it') },
          { value: 'center', label: t('Centered'), title: t('Tape centered on the line (by eye, least accurate)') },
          { value: 'inside', label: t('Inside'), title: t('Tape edge on the line, tape inside it') },
        ]
      : [
          { value: 'left', label: t('Left'), title: t('Tape edge on the line, tape to its left') },
          { value: 'center', label: t('Centered'), title: t('Tape centered on the line (by eye, least accurate)') },
          { value: 'right', label: t('Right'), title: t('Tape edge on the line, tape to its right') },
        ]
  return <Segmented options={options} value={value} onChange={onChange} block ariaLabel={t('Tape side')} />
}

export function KeyEdgePicker({ value, onChange }: { value: EdgeRef; onChange: (e: EdgeRef) => void }) {
  return (
    <Segmented
      options={EDGE_CHOICES.map((c) => ({ value: c.value, label: t(c.label), title: t(c.detail) }))}
      value={value}
      onChange={onChange}
      block
      ariaLabel={t('Which tape edge is on the mark')}
    />
  )
}

/** The recommendation for how to key, in words. */
export function KeyAdvice({ rec, onApply, applied }: { rec: KeyRecommendation; onApply?: () => void; applied?: boolean }) {
  return (
    <div className="tape-advice">
      <div className="tape-advice-head">
        <Badge tone="info">{rec.style === 'exact' ? t('Exact key') : t('Taped key')}</Badge>
        <span className="tape-advice-title">{rec.headline}</span>
      </div>
      {rec.reasons.length > 0 && (
        <ul className="tape-advice-list">
          {rec.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {rec.warnings.length > 0 && (
        <ul className="tape-advice-list tape-advice-warn">
          {rec.warnings.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {onApply && (
        <Button size="sm" variant={applied ? 'default' : 'primary'} onClick={onApply} disabled={applied}>
          {applied ? t('Applied') : t('Use this')}
        </Button>
      )}
    </div>
  )
}


/**
 * What the engine sees on the key: which tape edge is on the mark (declared vs measured), how wide
 * the tape really is, and, on a mismatch, the one-tap fix.
 */
export function EdgeVerdict({ band, units, onFix }: { band: BandReport; units: 'in' | 'mm'; onFix?: (e: EdgeRef) => void }) {
  const EDGE_LABEL: Record<EdgeRef, string> = { inner: t('Tape outside'), center: t('Centered'), outer: t('Tape inside') }
  const describe = (edge: EdgeRef) => locale().startsWith('en-') ? EDGE_LABEL[edge].toLowerCase() : EDGE_LABEL[edge]
  const fmtW = (m: number) => units === 'mm' ? formatNumber(m * 1000, 1) : formatNumber(m / 0.0254, 3)
  if (band.style === 'exact') {
    const tone = band.sizeCheck === 'ok' ? 'ok' : band.sizeCheck === 'no-scale' || !band.sizeCheck ? 'neutral' : 'bad'
    return (
      <div className="tape-verdict">
        <div className="tape-verdict-row">
          <span className="lbl">{t('Exact key size')}</span>
          <Badge tone={tone}>
            {band.sizeCheck === 'ok'
              ? t('Agrees')
              : band.sizeCheck === 'off-twin'
                ? t('Not the twin size')
                : band.sizeCheck === 'off-nominal'
                  ? t('Not the design size')
                  : t('No scale')}
          </Badge>
        </div>
        <div className="tape-verdict-row">
          <span className="lbl">{t('Measured')}</span>
          <span className="num">
            {fmtW(band.measuredSize ?? NaN)} {units}
          </span>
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
        <span className="lbl">{t('Edge on the mark')}</span>
        <Badge tone={tone}>
          {!settled ? t('In progress') : band.mismatch ? t('Does not agree') : band.best === band.declared ? t('As set') : t('Not certain')}
        </Badge>
      </div>
      <div className="tape-verdict-grid">
        <span className="lbl">{t('Setting')}</span>
        <span>{EDGE_LABEL[band.declared]}</span>
        <span className="lbl">{t('Camera sees')}</span>
        <span>
          {EDGE_LABEL[band.best]} <span className="num tape-dim">{Number.isFinite(conf) ? `${Math.round(conf * 100)}%` : ''}</span>
        </span>
        <span className="lbl">{t('Tape width')}</span>
        <span className="num">
          {fmtW(band.widthEst)}{' '}
          <span className="tape-dim">
            ± {fmtW(2 * band.widthEstSigma)} {units}
          </span>
        </span>
        <span className="lbl">{t('Contrast')}</span>
        <span>
          {band.contrastSeen === 'unknown' ? '—' : band.contrastSeen === 'darker' ? t('Tape darker than wall') : t('Tape lighter than wall')}
        </span>
      </div>
      {band.mismatch && (
        <div className="tape-verdict-fix">
          <p className="hint">
            {t('The camera sees {seen} the mark, not {set}. Until you correct this, the alignment can be incorrect by up to one tape width.',
              { seen: describe(band.best), set: describe(band.declared) })}
          </p>
          {onFix && (
            <Button size="sm" variant="primary" onClick={() => onFix(band.best)}>
              {t('Change to {side}', {side: describe(band.best)})}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
