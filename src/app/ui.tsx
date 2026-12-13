import { displayMeasure, t as tr } from '../i18n'
// UI primitives. Design intent (ISA-101 high-performance HMI): neutral structure, colour only for
// status, sentence case, mono only for measured values. See src/styles/index.css.
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import * as m from 'framer-motion/m'
import { paperContact } from './Mitre'
import { useSelectionStrip } from './selectionStrip'
import { timings, useReducedMotion } from './motion'
import { CheckmarkFilled, ChevronDown, ChevronRight, CircleDash, ErrorFilled, Incomplete, WarningAltFilled } from './icons'

/**
 * Modal dialog on the native <dialog> element (WAI-ARIA APG modal dialog pattern). showModal()
 * puts it in the top layer and makes everything else inert, so Tab stays inside and nested
 * dialogs stack. Escape closes the top dialog only. Focus goes to [data-autofocus] (else the
 * browser's choice) on open and back to the control that opened it on close.
 */
export function Dialog({
  labelledBy,
  className,
  onClose,
  closeOnBackdrop = true,
  children,
}: {
  labelledBy: string
  className?: string
  onClose: () => void
  closeOnBackdrop?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const still = useReducedMotion()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useLayoutEffect(() => {
    const d = ref.current!
    const opener = document.activeElement as HTMLElement | null
    let closing = false
    if (!d.open) d.showModal()
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onCancel = (e: Event) => { e.preventDefault(); onCloseRef.current() }
    // A browser can close the dialog without a cancellable event (repeated Escape); keep the state in
    // step. The close event is queued, so one from an earlier close() can arrive after a new
    // showModal() (React StrictMode mounts twice): ignore it while the dialog is open.
    const onNativeClose = () => { if (!closing && !d.open) onCloseRef.current() }
    d.addEventListener('cancel', onCancel)
    d.addEventListener('close', onNativeClose)
    return () => {
      closing = true
      d.removeEventListener('cancel', onCancel)
      d.removeEventListener('close', onNativeClose)
      if (d.open) d.close()
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  return (
    <m.dialog
      initial={still ? false : { opacity: 0, ...timings.dialogFrom }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: still ? 0 : timings.dialog, ease: timings.ease }}
      ref={ref}
      className={`dlg ${className ?? ''}`}
      aria-labelledby={labelledBy}
      onClick={(e) => { if (closeOnBackdrop && e.target === e.currentTarget) onClose() }}
    >
      {children}
    </m.dialog>
  )
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="sec">
      <div className="sec-head">
        <h2 className="sec-title">{title}</h2>
        {aside && <div className="sec-aside">{aside}</div>}
      </div>
      {children}
    </section>
  )
}

export function Button({
  id,
  type = 'button',
  'data-preload': preload,
  children,
  onClick,
  disabled,
  pressed,
  variant = 'default',
  size = 'md',
  block,
  title,
  ariaLabel,
}: {
  id?: string
  type?: 'button' | 'submit'
  'data-preload'?: string
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  pressed?: boolean
  variant?: 'default' | 'primary' | 'ghost'
  size?: 'sm' | 'md'
  block?: boolean
  title?: string
  ariaLabel?: string
}) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, size === 'sm' && 'btn-sm', block && 'btn-block'].filter(Boolean).join(' ')
  return (
    <button id={id} type={type} className={cls} {...(variant !== 'ghost' && paperContact)} data-preload={preload} onClick={onClick} disabled={disabled} aria-pressed={pressed} title={title} aria-label={ariaLabel}>
      {children}
    </button>
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  block,
  ariaLabel,
}: {
  options: { value: T; label: ReactNode; title?: string }[]
  value: T
  onChange: (v: T) => void
  block?: boolean
  ariaLabel?: string
}) {
  const strip = useSelectionStrip(value)
  return (
    <div className={`seg${block ? ' seg-block' : ''}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} onClick={() => onChange(o.value)}
          tabIndex={o.value === value ? 0 : -1} onKeyDown={e=>{
            const step = e.key==='ArrowRight'||e.key==='ArrowDown' ? 1 : e.key==='ArrowLeft'||e.key==='ArrowUp' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const next = (i + step + options.length) % options.length
            e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
            onChange(options[next].value)
          }}>
          {o.label}{value === o.value && strip}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, unit, children, hint }: { label: string; unit?: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="lbl">{label}</span>
      <span className="mt-1 flex items-center gap-2">
        {children}
        {unit && <span className="field-unit">{unit}</span>}
      </span>
      {hint && <span className="hint mt-1 block">{hint}</span>}
    </label>
  )
}

/** Display precision follows what can be measured: 1/16 in needs 4 decimals at most, so show 3 and trim zeros. */
export function NumberInput({ value, onChange, step = 0.01, min, ariaLabel, digits = 3 }: { value: number; onChange: (v: number) => void; step?: number; min?: number; ariaLabel?: string; digits?: number }) {
  return (
    <input
      aria-label={ariaLabel}
      className="field-input num"
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      value={Number.isFinite(value) ? Number(value.toFixed(digits)) : ''}
      onChange={(e) => {
        const v = parseFloat(e.currentTarget.value)
        if (Number.isFinite(v)) onChange(v)
      }}
    />
  )
}

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral'

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export type LampState = 'off' | 'ok' | 'warn' | 'bad' | 'info'

/** Status glyphs differ in shape as well as colour, so state never depends on colour alone (ISA-101, WCAG 1.4.1). */
const LAMP_GLYPH = { ok: CheckmarkFilled, warn: WarningAltFilled, bad: ErrorFilled, info: Incomplete, off: CircleDash } as const

export function Lamp({ state, label }: { state: LampState; label?: string }) {
  const Glyph = LAMP_GLYPH[state]
  return (
    <span className="lamp" data-state={state} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <Glyph size={12} />
    </span>
  )
}

export function Readout({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) {
  return (
    <div className="min-w-0">
      <div className="lbl">{label}</div>
      <div className="num truncate text-[15px] font-medium leading-6">
        {value}
        {unit && <span className="ml-1 font-sans text-[12px] font-normal text-[var(--text-3)]">{unit}</span>}
      </div>
    </div>
  )
}

export type LockState = 'idle' | 'searching' | 'settling' | 'holding' | 'locked' | 'room' | 'lost'

const LOCK_LAMP: Record<LockState, LampState> = { idle: 'off', searching: 'warn', settling: 'info', holding: 'warn', locked: 'info', room: 'info', lost: 'bad' }

/** Stage status plate: lock state first, then the few numbers that matter. */
export function StatusCard({
  state,
  title,
  aside,
  hint,
  action,
  rows,
  details,
  expanded,
  onToggle,
}: {
  state: LockState
  title: string
  aside?: ReactNode
  hint?: string | null
  /** One button for the next step, e.g. "Open Twin". */
  action?: ReactNode
  rows: [string, ReactNode][]
  /** Level-3 diagnostics, shown when expanded. */
  details?: ReactNode
  expanded?: boolean
  onToggle?: () => void
}) {
  return (
    <div className="plate status-card px-3 py-2.5" data-state={state}>
      <div className="status-head" role="status" aria-live="polite">
        <Lamp state={LOCK_LAMP[state]} />
        <span className="text-[14px] font-semibold">{title}</span>
        {aside && <span className="ml-auto text-[12px] text-[var(--stage-text-2)]">{aside}</span>}
        {onToggle && (
          <button type="button" className="status-toggle" aria-expanded={!!expanded} aria-controls="status-details" onClick={onToggle}>
            {expanded ? tr("Less") : tr("Details")}
            <ChevronDown size={14} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
          </button>
        )}
      </div>
      {(hint || action) && (
        <div className="status-hint">
          {hint && <span>{hint}</span>}
          {action}
        </div>
      )}
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {expanded && details && <div id="status-details" className="status-details">{details}</div>}
    </div>
  )
}

/** Progressive disclosure for settings most people never touch. */
export function Disclosure({ title, aside, children, defaultOpen }: { title: string; aside?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="disclosure" open={defaultOpen}>
      <summary>
        <ChevronRight size={14} className="disclosure-chev" />
        <span className="sec-title">{title}</span>
        {aside && <span className="sec-aside">{aside}</span>}
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  )
}

/** Inches/mm formatting for display; geometry stays in metres internally. */
export function fmtLen(m: number, units: 'in' | 'mm', digits?: number) {
  if (!Number.isFinite(m)) return '—'
  return displayMeasure(units === 'mm' ? (m * 1000).toFixed(digits ?? 1) : (m / 0.0254).toFixed(digits ?? 2))
}
