import { t as tr } from '../i18n'
// Configuration lives in a stepped flow, not a persistent inspector. The stage (the live view) is
// the app; the flow opens on demand as a modal dialog over it, one step per page with Back and
// Next. The view stays live and visible behind the dialog, and the dialog closes when the work is done.
import * as m from 'framer-motion/m'
import { ChevronLeft, ChevronRight, Close } from './icons'
import { WorkflowIcon } from './WorkflowIcons'
import { useRailMotion, useStepMotion } from './motion'
import { useEffect, useRef, type ReactNode } from 'react'
import { Button, Dialog, Lamp, type LampState } from './ui'
import '../styles/sheetMotion.css'

export type StepId = 'key' | 'twin' | 'lines' | 'check' | 'save'

export const STEPS: { id: StepId; label: string; title: string; blurb: string }[] = [
  { id: 'key', label: 'Advanced', title: 'Advanced settings', blurb: 'Adjust the alignment shape, tape, camera and tag measurements.' },
  { id: 'twin', label: 'Twin', title: 'Align the twin', blurb: 'Load the scan in meters. Select the wall edge or the matching rim.' },
  { id: 'lines', label: 'Lines', title: 'Choose tape lines', blurb: 'Choose the lines to tape and the tolerance.' },
  { id: 'check', label: 'Check', title: 'Check the tape lines', blurb: 'Measure some tape lines to make sure that the 95% error is correct.' },
  { id: 'save', label: 'Save', title: 'Session', blurb: 'Give the session a name, export it, or open a different session.' },
]

/** The workflow in the header on desktop and the dock on a phone. */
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
    <nav className={variant === 'header' ? 'flow-stepper' : 'flow-dock'} aria-label={tr("Workflow steps")}>
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              className="flow-step"
              aria-current={current === s.id ? 'step' : undefined}
              aria-label={`${tr('Step')} ${i + 1}, ${tr(s.title)}${lamps[s.id] === 'ok' ? tr(", done") : lamps[s.id] === 'bad' ? tr(", needs attention") : lamps[s.id] === 'warn' ? tr(", in progress") : ''}`}
              title={tr(s.title)}
              onClick={() => onOpen(s.id)}
            >
              <span className="flow-step-num"><WorkflowIcon step={s.id} /></span>
              <span>{tr(s.label)}</span>
              {lamps[s.id] !== 'off' && <Lamp state={lamps[s.id]} />}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function StepDialog({
  practice,
  stage,
  step,
  lamps,
  onStep,
  onClose,
  children,
}: {
  practice: boolean
  stage: 'field' | 'plan'
  step: StepId
  lamps: Record<StepId, LampState>
  onStep: (s: StepId) => void
  onClose: () => void
  children: ReactNode
}) {
  const i = STEPS.findIndex((s) => s.id === step)
  const stepMotion = useStepMotion(i)
  const railMotion = useRailMotion(i)
  const meta = STEPS[i]
  const prev = STEPS[i - 1]
  const next = practice && step === 'key' ? STEPS[2] : STEPS[i + 1]
  const returnToView = step === 'lines' && stage === 'plan'
  const headRef = useRef<HTMLHeadingElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const first = useRef(true)

  // A new page: put focus on its title (so a screen reader reads where it is) and scroll to the top.
  useEffect(() => {
    if (first.current) { first.current = false; return }
    headRef.current?.focus()
    bodyRef.current?.scrollTo({ top: 0 })
  }, [step])

  return (
    <Dialog labelledBy="step-title" className={`step-dialog ${step === 'check' && stage === 'field' ? 'step-check' : ''}`} onClose={onClose}>
      <div className="step-head">
        <div className="min-w-0 flex-1">
          <p className="step-kicker" id="step-kicker">{tr('Step {i} of {total}', { i: i + 1, total: STEPS.length })}</p>
          <h2 id="step-title" ref={headRef} tabIndex={-1} data-autofocus className="step-title" aria-describedby="step-kicker">
            <span key={step}>{tr(meta.title)}</span>
          </h2>
        </div>
        <Button size="sm" variant="ghost" ariaLabel={tr("Close")} onClick={onClose}><Close /></Button>
      </div>
      <ol className="step-rail" aria-label={tr("Steps")}>
        {STEPS.map((s, j) => (
          <li key={s.id}>
            <button type="button" aria-current={s.id === step ? 'step' : undefined} onClick={() => onStep(s.id)} title={tr(s.title)}>
              <span className="step-rail-bar" data-state={lamps[s.id]} data-done={j < i || undefined}>
                {j === 0 && <m.span aria-hidden className="step-cursor" {...railMotion} />}
              </span>
              <span className="step-rail-label">{tr(s.label)}</span>
            </button>
          </li>
        ))}
      </ol>
      <p key={step} className="step-blurb">{tr(meta.blurb)}</p>
      <div className="step-body" ref={bodyRef}>
        {/* key: a new page per step, so a page's local state and scroll do not carry into the next. */}
        <m.div key={step} {...stepMotion}>{children}</m.div>
      </div>
      <div className="step-foot">
        {prev ? <Button size="sm" variant="ghost" onClick={() => onStep(prev.id)}><ChevronLeft /> {tr("Back")}</Button> : <span />}
        <span className="flex-1" />
        {returnToView ? (
          <Button size="sm" variant="primary" onClick={onClose}>{tr("Review plan")} <ChevronRight /></Button>
        ) : next ? (
          <>
            <Button size="sm" onClick={onClose}>{tr("Close")}</Button>
            <Button size="sm" variant="primary" onClick={() => onStep(next.id)}>{tr("Next:")} {tr(next.label)} <ChevronRight /></Button>
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={onClose}>{tr("Done")}</Button>
        )}
      </div>
    </Dialog>
  )
}
