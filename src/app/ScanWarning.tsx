import { useId, type ReactNode } from 'react'
import { Check, ScanLine } from 'lucide-react'
import { t } from '../i18n'
import '../styles/scanWarning.css'

type Props = {
  warning: boolean
  message: string
  spread?: string
  edges: number[]
  focus: number
  inspect: () => void
  children?: ReactNode
}

// The section is a key to the amber line in the viewer, not a sampled profile.
export function ScanWarning({ warning, message, spread, edges, focus, inspect, children }: Props) {
  const id = useId()
  const current = edges.indexOf(focus)
  const single = edges.length === 1
  const heading = !warning ? t('Scan comparison') : single ? t('Check the highlighted edge') :
    edges.length ? t('Check the highlighted edges') : t('Check the source floor')
  return <section className="scan-warning" aria-labelledby={id} data-warning={warning}>
    <div className="scan-summary">
      <svg viewBox="0 0 68 56" fill="none" aria-hidden="true">
        <path d="M5 45h58M15 5v46M5 25h58" stroke="#cdd4de" strokeDasharray="2 2"/>
        <path d="M12 7h13v26h34v10H12z" fill="#eff2f7"/>
        <path d="M12 13l6-6m-6 14L25 8M12 29l13-13M12 37l13-13M14 43l11-11m-3 11 10-10m-2 10 10-10m-2 10 10-10m-2 10 10-10m-2 10 5-5" stroke="#b7c1cd"/>
        <path d="M25 7v26h36" stroke="#1743ce" strokeWidth="2"/>
        {warning && <g stroke="#b64a00" strokeWidth="2">
          <path d="M31 10v16h30" strokeDasharray="4 2"/><circle cx="31" cy="26" r="3.5" fill="white"/>
        </g>}
      </svg>
      <div role="status"><h3 id={id}>{heading}</h3><p>{message}</p></div>
    </div>
    {spread && <details>
      <summary>{t('Floor variation')} <b className="num">{spread}</b></summary>
      <p>{t('Floor heights vary by {spread} across the middle 80% of nearby surfaces. Check the cut on the model.', {spread})}</p>
    </details>}
    {children}
    {!!edges.length && <button type="button" onClick={inspect}>
      {current >= 0 && single ? <><Check size={17}/>{t('Done')}</> :
        <><ScanLine size={17}/>{current >= 0 ? t('Next edge') : t('Inspect edge')}</>}
      {current >= 0 && !single && <span className="num">{current+1} / {edges.length}</span>}
    </button>}
  </section>
}
