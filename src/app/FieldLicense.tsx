import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { webSales } from '../lib/appClip'
import { fieldAccess, importFieldKey, operatorPolicy, type OperatorPolicy } from '../lib/fieldAccess'
import type { SessionThing } from '../lib/session'
import { installFieldCode, requestFieldRecovery, startFieldJob, type FieldConfig } from './FieldLicenseClient'
import '../styles/fieldLicense.css'

const changed = 'retwin-field-changed'
const unavailable = 'Allow storage for Retwin in this browser or try another device. Your code can be recovered by email.'

function useOperator(config: FieldConfig) {
  const [policy, setPolicy] = useState<OperatorPolicy | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let generation = 0
    async function refresh() {
      const request = ++generation
      try {
        const current = await operatorPolicy(config, localStorage)
        if (request === generation) {
          setError('')
          setPolicy(current)
        }
      } catch {
        if (request === generation) setError(unavailable)
      }
    }
    function storage(event: StorageEvent) {
      if (!event.key || event.key.startsWith('retwin.field.v1.')) void refresh()
    }
    void refresh()
    window.addEventListener('storage', storage)
    window.addEventListener(changed, refresh)
    return () => {
      generation++
      window.removeEventListener('storage', storage)
      window.removeEventListener(changed, refresh)
    }
  }, [config])
  return { policy, error }
}

/** Use on About and in Session, so operators can activate before leaving the office. */
export function FieldLicense({ config }: { config: FieldConfig }) {
  // Buy Pro, the price and code entry stay out of the app and the App Clip.
  return webSales() ? <LicensePanel config={config} /> : null
}

function LicensePanel({ config }: { config: FieldConfig }) {
  const { policy, error } = useOperator(config)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState('')
  const [form, setForm] = useState<'code' | 'email' | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const entry = useRef<HTMLInputElement>(null)
  const active = policy?.license && !policy.refunded
  const sandbox = config.environment === 'test'
  useEffect(() => {
    async function prepare() {
      try {
        await importFieldKey(config)
      } catch {
        setProblem('This browser cannot verify Field codes. Use an updated browser on a secure connection.')
        return
      }
      try {
        const test = 'retwin.field.probe.' + crypto.randomUUID()
        localStorage.setItem(test, '1')
        localStorage.removeItem(test)
        setReady(true)
      } catch { setProblem(unavailable) }
    }
    void prepare()
  }, [config])

  function choose(next: typeof form) {
    setMessage('')
    setForm(form === next ? null : next)
  }

  async function submit(value: string) {
    setBusy(true)
    setMessage('')
    try {
      if (form === 'email') {
        await requestFieldRecovery(config, value)
        setMessage(sandbox ? 'Test request accepted. The simulator has no inbox.' :
          'If a license matches that address, a private link will arrive by email. Check your spam folder too.')
      } else {
        const result = await installFieldCode(config, localStorage, value)
        if (result !== 'invalid') window.dispatchEvent(new Event(changed))
        if (result !== 'active') {
          setMessage(result === 'refunded' ? 'This license was refunded.' : 'Check the full code from your Field email or choose Recover code.')
          return
        }
        setMessage('Activated on this device. You can start Pro jobs offline.')
      }
      setForm(null)
    } catch {
      setMessage(form === 'email' ? 'Could not request recovery. Check your connection and try again.' : unavailable)
    } finally { setBusy(false) }
  }

  const supported = ready && !!policy && !error
  return (
    <div className="field-license" lang="en">
      <p><strong>retwin Pro v1</strong>{sandbox && <span className="badge badge-info">Sandbox · Test cards only</span>}</p>
      {sandbox && <p>Use delivered@resend.dev at checkout and for recovery. This simulator does not deliver to a real inbox.</p>}
      {active ? <p>Pro is active on this device. Keep your private code for your other devices.</p> : <>
        <p>{policy?.refunded ? (policy.activeJobId ? 'This license was refunded. You can finish the current job.' :
          'This license was refunded. Use another code to start a new job.') :
          policy?.firstJobId ? 'Reopen your first job for free. Start other jobs with Pro.' :
            'Start your first job free after alignment. Repeat visits to that plan are included.'}</p>
        <p>Pro adds live tape bands at actual width. Planning, alignment, checks and exports stay free.</p>
        <p><strong>US$99 once per named operator.</strong> Applicable taxes appear at checkout. Keep Pro v1 permanently for unlimited personal and commercial jobs. No subscription.</p>
        <p>Choose the operator by email after payment. Activate on each device before working offline. Request a full refund within 30 days of purchase.</p>
      </>}
      <p className="field-legal">
        Licensed by Sebastian Suarez-Solis{!sandbox && ', sold through Link'}.{' '}
        <a href="./terms.html" target="_blank" rel="noopener noreferrer">Terms of service</a>{' · '}
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a>{' · '}
        <a href="mailto:support@retwin.app">Support and refunds</a>
      </p>
      {(error || problem) && <p role="alert">{error || problem}</p>}
      <div className="field-license-actions">
        {supported && !active && <a className="btn btn-primary" target="_blank" rel="noopener noreferrer"
          href={sandbox ? config.checkout + '?prefilled_email=delivered%40resend.dev' : config.checkout}>Buy Pro</a>}
        {supported && <button className="btn" type="button" aria-expanded={form === 'code'} disabled={busy} onClick={() => choose('code')}>
          {active ? 'Replace code' : 'Enter code'}
        </button>}
        <button className="btn" type="button" aria-expanded={form === 'email'} disabled={busy} onClick={() => choose('email')}>Recover code</button>
      </div>
      {form && <form key={form} onSubmit={event => {
        event.preventDefault()
        if (!busy && entry.current?.value.trim()) void submit(entry.current.value)
      }}>
        <label>{form === 'email' ? 'Email used to buy or activate Field' : 'Paste your private activation code'}
          <input ref={entry} className="field-input" required type={form === 'email' ? 'email' : 'text'}
            defaultValue={sandbox && form === 'email' ? 'delivered@resend.dev' : undefined}
            maxLength={form === 'email' ? 254 : 2048} spellCheck={false} autoCapitalize="none"
            autoComplete={form === 'email' ? 'email' : 'off'} disabled={busy}/>
        </label>
        {form === 'code' && <p>Retwin verifies the code on this device. When online, it sends only the license ID to check for refunds.</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : form === 'email' ? 'Send recovery link' : 'Activate'}
        </button>
      </form>}
      <div role="status">{message}</div>
    </div>
  )
}

/** Render beside the ordinary check action. A check never starts or spends a job. */
export function FieldStart({ config, session, aligned, onStarted, onLicense }: {
  config: FieldConfig
  session: SessionThing
  aligned: () => boolean
  onStarted: () => void
  onLicense: () => void
}) {
  const { policy, error } = useOperator(config)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const live = useRef(aligned)
  useLayoutEffect(() => {
    live.current = aligned
    return () => { live.current = () => false }
  }, [aligned])
  if (!aligned()) return null
  const decision = policy && fieldAccess(session, policy, 'start').reason
  if (error || decision === 'license-required') return <button lang="en" className="btn btn-sm" type="button" onClick={onLicense}>Field access</button>
  if (!decision) return null
  const first = decision === 'confirm-first-job'
  async function start() {
    setBusy(true)
    setMessage('')
    try {
      const result = await startFieldJob({
        config, session, local: localStorage, locks: navigator.locks,
        aligned: () => live.current(), confirmFirst: first,
      })
      if (result === 'first-job' || result === 'licensed' || result === 'resume') onStarted()
      else if (result === 'unsupported') setMessage('Use a browser with Web Locks for your first free job.')
      else if (result !== 'align') window.dispatchEvent(new Event(changed))
    } catch { setMessage(unavailable) } finally { setBusy(false) }
  }
  return (
    <div lang="en" className="field-license-actions">
      <button className="btn btn-sm" type="button" disabled={busy} onClick={start}>
        {busy ? 'Starting…' : first ? 'Start first job' : decision === 'resume' ? 'Resume job' : 'Start Field job'}
      </button>
      <span role="status">{message || (first ? 'Free for this plan and repeat visits.' : '')}</span>
    </div>
  )
}
