// Tape stock picker, lane side picker, key advice and edge verdict, and a 3D product shot of the
// chosen roll. Neutral structure; colour appears only for status and for the tape itself.
import { lazy, Suspense, useId, useState } from 'react'
import { formatTape, measure, metres, regionalUnits, unitValue, type Units } from '../lib/units'
import type { BandReport } from '../lib/keying'
import type { EdgeRef } from '../lib/scene'
import {
  EDGE_CHOICES,
  measureRoll,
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

const finishName = { crepe: 'Crepe paper', cloth: 'Woven cloth', scrim: 'Film over cloth', vinyl: 'Vinyl', film: 'Film' }

function ModelPicker({ stock, units, onChange }: Choice) {
  const [open, show] = useState(false)
  const model = modelFor(stock)
  const label = useId()
  return <>
    <button type="button" className="model-open" aria-haspopup="dialog" aria-expanded={open} onClick={() => show(true)}>
      <span className="model-info">
        <strong>{model ? model.brand + ' ' + model.name : 'Measured roll'}</strong>
        <span>{model?.family ?? finishName[stock.finish]} tape</span>
      </span>
      <span className="model-change">Change <ChevronDown size={18} /></span>
    </button>
    {open && <Dialog className="roll-library" labelledBy={label} onClose={() => show(false)}>
      <header>
        <h2 id={label}>Choose a tape model</h2>
        <button type="button" aria-label="Close" onClick={() => show(false)}><Close /></button>
      </header>
      <div className="tape-list">
        {tapeModels.map(row => {
          const selected = row.id === model?.id
          const sample = selectModel(row, stock)
          const count = row.colors.length
          return <button type="button" key={row.id} className="tape-row" aria-pressed={selected}
            title={sample.note} data-autofocus={selected || undefined}
            onClick={() => { show(false); if (!selected) onChange(sample) }}>
            <span aria-hidden="true"><TapePreview stock={sample} units={units} /></span>
            <span className="model-info">
              <strong>{row.brand} {row.name}</strong>
              <span>{row.family} tape · {row.widths.length} {row.widths.length === 1 ? 'width' : 'widths'}</span>
            </span>
            <span className="model-count">{count} {count === 1 ? 'color' : 'colors'}</span>
            {selected && <Checkmark size={20} />}
          </button>
        })}
      </div>
    </Dialog>}
  </>
}

// Model and width determine the physical roll. Caliper readings are kept
// separately so comparing colours can never change the measured dimension.
export function TapeControls({ stock, custom, units, onChange }: Choice & { custom?: TapeStock }) {
  const model = modelFor(stock)
  const [editing, edit] = useState(false)
  const measured = stock.family === 'Measured'
  const remembered = custom?.modelId === stock.modelId ? custom : undefined
  const choose = (s: TapeStock) => { edit(false); onChange(s) }
  return <div className="tape-controls">
    <span className="tape-label">Tape model</span>
    <ModelPicker stock={stock} units={units} onChange={choose} />
    <div className="width-label">
      <span className="tape-label">Width · {units}</span>
      <button type="button" aria-expanded={editing} onClick={() => edit(!editing)}>
        {editing ? 'Cancel' : measured ? 'Edit measurement' : 'Enter measured width'}
      </button>
    </div>
    <div className="width-picks" role="group" aria-label={'Tape width in ' + (units === 'mm' ? 'millimetres' : 'inches')}>
      {model?.widths.map(mm => <button type="button" className="num" key={mm}
        aria-pressed={!measured && stock.width === mm / 1000}
        onClick={() => choose(selectModel(model, stock, mm / 1000))}>{unitValue(mm / 1000, units)}</button>)}
      {remembered && <button type="button" className="num" aria-pressed={measured}
        onClick={() => choose(remembered)}>Measured · {unitValue(remembered.width, units)}</button>}
    </div>
    {editing && <MeasuredTapeInput key={stock.width + units} base={stock} units={units} onUse={choose} />}
  </div>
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
      <strong>{shown.colorName}</strong>
      <span className="num">{formatTape(stock.width, units)}</span>
    </figcaption>
    <p className="roll-spec">
      {finishName[stock.finish]} · {measure(stock.thickness, units, units === 'in' ? 4 : 2)} thick
      <span>Drag to rotate</span>
    </p>
    {colors.length > 1 ?
      <div className="tape-inks" role="radiogroup" aria-label="Tape color" data-count={colors.length}
        onPointerLeave={() => preview(undefined)} onKeyDown={() => preview(undefined)}>
        {colors.map(color => {
          const available = color.width === active.width
          const name = color.colorName + (available ? '' : ' · ' + formatTape(color.width, units) + ' only')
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
        {otherWidth && <small>Slashed colors come in {formatTape(otherWidth.width, units)} only.</small>}
      </div> :
      <div className="tape-single"><span style={chip(stock)} />{colors.length === 1 ? 'Only color for this model' : 'Measured roll'}</div>}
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
      <Field label="Measured width" unit={units} hint="Measure a strip of tape at three places with a caliper. Enter the mean.">
        <input
          className="field-input num" type="number" inputMode="decimal"
          value={draft ?? unitValue(base.width, units)}
          step={units === 'mm' ? 0.1 : 0.005}
          min={0}
          aria-label="Measured tape width"
          onChange={e => setDraft(e.currentTarget.value)}
        />
      </Field>
      <Button
        size="sm"
        onClick={() => onUse(measureRoll(base, w))}
        disabled={!(w > 0.001 && w < 0.3)}
      >
        Use measured width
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
  return (
    <Segmented
      options={EDGE_CHOICES.map((c) => ({ value: c.value, label: c.label, title: c.detail }))}
      value={value}
      onChange={onChange}
      block
      ariaLabel="Which tape edge is on the mark"
    />
  )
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
          <Badge tone={tone}>
            {band.sizeCheck === 'ok'
              ? 'Agrees'
              : band.sizeCheck === 'off-twin'
                ? 'Not the twin size'
                : band.sizeCheck === 'off-nominal'
                  ? 'Not the design size'
                  : 'No scale'}
          </Badge>
        </div>
        <div className="tape-verdict-row">
          <span className="lbl">Measured</span>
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
        <span className="lbl">Edge on the mark</span>
        <Badge tone={tone}>
          {!settled ? 'In progress' : band.mismatch ? 'Does not agree' : band.best === band.declared ? 'As set' : 'Not certain'}
        </Badge>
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
          {fmtW(band.widthEst)}{' '}
          <span className="tape-dim">
            ± {fmtW(2 * band.widthEstSigma)} {units}
          </span>
        </span>
        <span className="lbl">Contrast</span>
        <span>
          {band.contrastSeen === 'unknown' ? '—' : band.contrastSeen === 'darker' ? 'Tape darker than wall' : 'Tape lighter than wall'}
        </span>
      </div>
      {band.mismatch && (
        <div className="tape-verdict-fix">
          <p className="hint">
            The camera sees {EDGE_LABEL[band.best].toLowerCase()} the mark, not {EDGE_LABEL[band.declared].toLowerCase()}. Until you
            correct this, the alignment can be incorrect by up to one tape width.
          </p>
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
