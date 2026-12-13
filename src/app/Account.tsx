import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Link2, LogOut, Mail, ArrowLeft } from 'lucide-react'
import { t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { accountRequest, leaveForAuth } from './accountClient'
import { AccountDelete } from './AccountDelete'
import { AccountDesigns } from './AccountDesigns'
import { Button } from './ui'
import '../styles/account.css'

type Method = 'password' | 'google' | 'apple'
type Session = { paid: boolean; csrf?: string; email?: string; methods?: Method[] }
const linkLabels = { password: 'Link email and password', google: 'Link Google', apple: 'Link Apple' } as const
type Props = {
  status: string
  current?: SessionThing
  canLeave: () => boolean
  onOpen: (session: SessionThing) => Promise<void>
  onClose: () => void
}

function notice(status: string) {
  switch (status) {
    case 'verify': return t('Verify your email, then try again.')
    case 'unpaid': return t('No active license was found for this email. Check the operator address on your license.')
    case 'ended': return t('Pro is not active on this account. Saved designs are read-only.')
    case 'original': return t('Sign in with your original method, then link the other one here.')
    case 'mismatch': return t('The sign-ins did not match. Use the same verified email for both.')
    case 'canceled': return t('Sign-in canceled.')
    case 'error': return t('Could not sign in. Please try again.')
    case 'unavailable': return t('Accounts are unavailable right now. Local layouts still work.')
    case 'saving': return t('Finish saving before you leave the planner.')
    case 'changed': return t('Your session changed. Please sign in again.')
    default: return ''
  }
}

export default function Account({ status, current, canLeave, onOpen, onClose }: Props) {
  const id = useId()
  const [session, setSession] = useState<Session>()
  const [message, setMessage] = useState(status)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const navigation = useRef<AbortController>()
  const refresh = useCallback(() => {
    setSession(undefined)
    setAttempt(value => value + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function load() {
      try {
        const response = await accountRequest('/session', { signal })
        if (!response.ok) throw Error()
        const state: Session = await response.json()
        if (signal.aborted) return
        setSession(state)
        if (state.email && !state.paid) setMessage('ended')
        else if (!state.email && (status === 'signed-in' || status === 'linked')) setMessage('changed')
      } catch {
        if (!signal.aborted) setMessage('unavailable')
      }
    }
    void load()
    // A back/forward cache restore must never show the previous user's library.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) { setBusy(false); setMessage('open'); refresh() }
    }
    const hidden = () => setSession(undefined)
    window.addEventListener('pagehide', hidden)
    window.addEventListener('pageshow', restored)
    return () => {
      controller.abort()
      navigation.current?.abort()
      window.removeEventListener('pagehide', hidden)
      window.removeEventListener('pageshow', restored)
    }
  }, [attempt, refresh, status])

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const response = await accountRequest(path, init, session?.csrf)
    if ((response.status === 401 || response.status === 403) && !init?.signal?.aborted) {
      setMessage('changed')
      refresh()
    }
    return response
  }, [session?.csrf, refresh])

  async function go(action: Method | 'link' | 'logout', target?: Method) {
    if (busy) return
    if (!canLeave()) { setMessage('saving'); return }
    const params = new URLSearchParams({ view: current ? 'work' : 'home' })
    const login = action !== 'link' && action !== 'logout'
    if (login) params.set('method', action)
    if (action === 'link' && target) params.set('method', target)
    const path = (login ? '/login' : '/' + action) + '?' + params
    const controller = navigation.current = new AbortController()
    setBusy(true)
    setMessage('open')
    try {
      const response = await request(path, { method: 'POST', signal: controller.signal })
      if (response.status === 401 || response.status === 403) { setBusy(false); return }
      if (!response.ok) throw Error()
      const { url } = await response.json()
      if (controller.signal.aborted) return
      if (action === 'logout') setSession({ paid: false })
      leaveForAuth(url, current?.thingId)
    } catch {
      if (!controller.signal.aborted) { setBusy(false); setMessage('unavailable') }
    }
  }

  const methods = session?.methods ?? []
  const error = notice(message)
  return <main className="account-page" aria-labelledby={id}>
    <div className="account-body">
      <header>
        <div>
          <h2 id={id} tabIndex={-1} autoFocus>{t('Account')}</h2>
          {session?.email && <p><bdi>{session.email}</bdi></p>}
        </div>
        <button type="button" aria-label={t('Back')} onClick={onClose}><ArrowLeft aria-hidden /></button>
      </header>
      {error && <p className="account-notice" role="alert">{error}</p>}
      {message === 'deleted' && <p className="account-done" role="status">{t('Your account is deleted. Layouts on this device stay.')}</p>}
      {!session ? message === 'unavailable'
        ? <Button onClick={() => { setMessage('open'); refresh() }}>{t('Try again')}</Button>
        : <p role="status">{t('Loading…')}</p>
        : !session.email ? <section className="account-signin">
          <p>{t('Sign in to save layouts and open them on another device. Your scans stay here.')}</p>
          <div>
            <Button variant="primary" disabled={busy} onClick={() => void go('password')}>
              <Mail aria-hidden />{t('Continue with email')}
            </Button>
            <Button disabled={busy} onClick={() => void go('google')}>{t('Continue with Google')}</Button>
            <Button disabled={busy} onClick={() => void go('apple')}>{t('Continue with Apple')}</Button>
          </div>
          <p>{t('Use the email assigned to your paid Retwin license. You can create a password on the next screen.')}</p>
          <p>{t('With Apple, share your real email instead of hiding it, so it matches your license.')}</p>
        </section> : <>
          {session.csrf && <AccountDesigns key={session.csrf} current={current} request={request} readOnly={!session.paid}
            onOpen={async design => {
              if (!canLeave()) { setMessage('saving'); return }
              await onOpen(design)
            }} />}
          {session.paid && session.csrf && <>
            <details className="account-methods">
              <summary>{t('Sign-in methods')}<ChevronDown aria-hidden /></summary>
              <ul>{methods.map(method => <li key={method}><Check aria-hidden />
                {method === 'google' ? 'Google' : method === 'apple' ? 'Apple' : t('Email and password')}</li>)}</ul>
              {methods.length < 3 && <>
                <p>{t('Confirm your current sign-in first. Then use the same email for the second sign-in.')}</p>
                {(['password', 'google', 'apple'] as const).filter(method => !methods.includes(method)).map(method =>
                  <Button key={method} disabled={busy} onClick={() => void go('link', method)}><Link2 aria-hidden />
                    {t(linkLabels[method])}
                  </Button>)}
              </>}
            </details>
            {message === 'linked' && methods.length === 2 && <p role="status">{t('Both sign-in methods now open the same designs.')}</p>}
            {message === 'linked' && methods.length === 3 && <p role="status">{t('All three sign-in methods now open the same designs.')}</p>}
          </>}
          {session.csrf && <AccountDelete request={request} disabled={busy}
            onDeleted={() => { setSession({ paid: false }); setMessage('deleted') }} />}
        </>}
      <footer>
        <a href="./privacy.html#account" target="_blank" rel="noopener noreferrer">{t('Privacy policy')}</a>
        {session?.email && <Button variant="ghost" disabled={busy} onClick={() => void go('logout')}>
          <LogOut aria-hidden />{t('Sign out')}
        </Button>}
      </footer>
    </div>
  </main>
}
