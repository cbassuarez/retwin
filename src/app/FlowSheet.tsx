// Configuration lives in a stepped flow, not a persistent inspector. The stage (the live keyed
// view) is the app; the flow opens on demand as a sheet over it (right side on desktop, bottom on a
// phone), so the overlay stays visible while a setting changes, and closes when the step is done.
import { ChevronLeft, ChevronRight, Close } from './icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Lamp, type LampState } from './ui'

export type StepId = 'key' | 'twin' | 'lines' | 'check' | 'save'

export const STEPS: { id: StepId; label: string; title: string; blurb: string }[] = [
  { id: 'key', label: 'Key', title: 'Key setup', blurb: 'Set the key shape, the tape and the key position.' },
  { id: 'twin', label: 'Twin', title: 'Align the twin', blurb: 'Load the scan. Then choose the feature in the scan that is the same as the key.' },
  { id: 'lines', label: 'Lines', title: 'Choose tape lines', blurb: 'Choose the lines to tape and the tolerance.' },
  { id: 'check', label: 'Check', title: 'Check the tape lines', blurb: 'Measure some tape lines to make sure that the 95% error is correct.' },
  { id: 'save', label: 'Save', title: 'Session', blurb: 'Give the session a name, export it, or open a different session.' },
]

/** The workflow as numbered steps: in the header on desktop, as a dock on a phone. */
export function FlowStepper({
  current,
  lamps,
  onOpen,
  variant,
}: {
  current: StepId | null
  lamps: Record<StepId, LampState>
  onOpen: (s: StepId) => void
  variant: 'header' | 'dock'
}) {
  return (
    <nav className={variant === 'header' ? 'flow-stepper' : 'flow-dock'} aria-label="Workflow steps">
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              className="flow-step"
              aria-current={current === s.id ? 'step' : undefined}
              aria-label={`Step ${i + 1}, ${s.title}${lamps[s.id] === 'ok' ? ', done' : lamps[s.id] === 'bad' ? ', needs attention' : lamps[s.id] === 'warn' ? ', in progress' : ''}`}
              title={s.title}
              onClick={() => onOpen(s.id)}
            >
              <span className="flow-step-num num">{i + 1}</span>
              <span>{s.label}</span>
              {lamps[s.id] !== 'off' && <Lamp state={lamps[s.id]} />}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function FlowSheet({
  step,
  lamps,
  onStep,
  onClose,
  children,
}: {
  step: StepId
  lamps: Record<StepId, LampState>
  onStep: (s: StepId) => void
  onClose: () => void
  children: ReactNode
}) {
  const i = STEPS.findIndex((s) => s.id === step)
  const meta = STEPS[i]
  const prev = STEPS[i - 1]
  const next = STEPS[i + 1]
  const headRef = useRef<HTMLHeadingElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)
  // Phone only: drop the sheet low to watch the view while a setting takes effect.
  const [peek, setPeek] = useState(false)

  // Focus the step title on open and on each step change; give focus back on close.
  useEffect(() => {
    opener.current = document.activeElement
    return () => { (opener.current as HTMLElement | null)?.focus?.() }
  }, [])
  useEffect(() => {
    headRef.current?.focus()
    bodyRef.current?.scrollTo({ top: 0 })
  }, [step])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape closes the flow unless a dialog on top of it (picker, tag sheet) handles it first.
      if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside className="flow-sheet" role="dialog" aria-modal="false" aria-labelledby="flow-title" data-peek={peek || undefined}>
      <button type="button" className="flow-grab" aria-label={peek ? 'Raise the panel' : 'Lower the panel to see the view'} aria-pressed={peek} onClick={() => setPeek((v) => !v)} />
      <div className="flow-head">
        <div className="min-w-0 flex-1">
          <p className="flow-kicker">Step {i + 1} of {STEPS.length}</p>
          <h2 id="flow-title" ref={headRef} tabIndex={-1} className="flow-title">{meta.title}</h2>
        </div>
        <Button size="sm" variant="ghost" ariaLabel="Close the panel" onClick={onClose}><Close /></Button>
      </div>
      <ol className="flow-rail" aria-label="Steps">
        {STEPS.map((s, j) => (
          <li key={s.id}>
            <button type="button" aria-current={s.id === step ? 'step' : undefined} onClick={() => onStep(s.id)} title={s.title}>
              <span className="flow-rail-bar" data-state={lamps[s.id]} data-done={j < i || undefined} />
              <span className="flow-rail-label">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="flow-blurb">{meta.blurb}</p>
      <div className="flow-body" ref={bodyRef}>{children}</div>
      <div className="flow-foot">
        {prev ? <Button size="sm" variant="ghost" onClick={() => onStep(prev.id)}><ChevronLeft /> {prev.label}</Button> : <span />}
        <span className="flex-1" />
        <Button size="sm" onClick={onClose}>Back to view</Button>
        {next && <Button size="sm" variant="primary" onClick={() => onStep(next.id)}>Next: {next.label} <ChevronRight /></Button>}
      </div>
    </aside>
  )
}
