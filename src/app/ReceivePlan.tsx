import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { t } from '../i18n'
import { cameraMark, inShell } from '../lib/appClip'
import type { SessionThing } from '../lib/session'
import { Mitre } from './Mitre'
import { sourceNotice } from './sourceNotice'
import { Dialog } from './ui'
import '../styles/phoneCode.css'

// Remove the bearer fragment before drawing the dialog or waiting for storage.
// Run ahead of followPages so its last URL never includes a transfer.
export function useIncomingPlan() {
  const [incoming, setIncoming] = useState({ hash: '', camera: false })
  useLayoutEffect(() => {
    // Development only: the App Clip's Xcode run has no plan from Safari. Make the
    // example room's link and open it like one (native/clip/README.md).
    if (import.meta.env.DEV && new URLSearchParams(location.search).get(cameraMark) === 'example') {
      void import('../lib/exampleCamera').then(m => m.exampleCameraLink(location.href)).then(url => location.replace(url))
      return
    }
    function receive() {
      const fragment = location.hash
      if (!fragment.startsWith('#receive=')) return setIncoming({ hash: '', camera: false })
      const clean = new URL(location.href)
      // The camera mark comes from Safari on this phone. Only the app and App Clip act on it.
      const marked = clean.searchParams.has(cameraMark)
      if (marked) clean.searchParams.delete(cameraMark)
      clean.hash = ''
      history.replaceState(history.state, '', clean)
      setIncoming({ hash: fragment, camera: marked && inShell() })
    }
    if (location.hash.startsWith('#receive=')) receive()
    window.addEventListener('hashchange', receive)
    return () => window.removeEventListener('hashchange', receive)
  }, [])
  return { ...incoming, close: () => setIncoming({ hash: '', camera: false }) }
}

type Props = {
  hash: string
  ready: boolean
  /** A camera handoff from Safari on this phone. Open it without the phone code check. */
  direct?: boolean
  onImport: (plan: SessionThing) => Promise<void>
  onClose: () => void
}

export function ReceivePlan({ hash, ready, direct = false, onImport, onClose }: Props) {
  const [result, setResult] = useState<{ plan: SessionThing; code: string } | null>()
  const [save, setSave] = useState<'idle' | 'opening' | 'failed'>('idle')
  // In the app and App Clip a plan opens in the camera.
  const [camera] = useState(inShell)
  useEffect(() => {
    let active = true
    void import('../lib/phoneLink').then(async ({ readPhoneLink, phoneLinkCode }) => {
      const [plan, code] = await Promise.all([readPhoneLink(hash), phoneLinkCode(hash)])
      if (active) setResult({ plan, code })
    }).catch(() => { if (active) setResult(null) })
    return () => { active = false }
  }, [hash])

  const busy = save === 'opening'
  const warning = result && sourceNotice(result.plan)
  async function open() {
    if (!result || !ready || busy) return
    setSave('opening')
    try {
      await onImport(result.plan)
      onClose()
    } catch {
      setSave('failed')
    }
  }
  const started = useRef(false)
  useEffect(() => {
    if (!direct || !result || !ready || started.current) return
    started.current = true
    void open()
  }, [direct, result, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // An unreadable link or a failed save shows the full card with its message.
  if (direct && result !== null && save !== 'failed') return <Dialog className="phone-card" labelledBy="receive-title" onClose={() => { if (!busy) onClose() }}>
    <header>
      <h2 id="receive-title" tabIndex={-1} data-autofocus className="[overflow-wrap:anywhere]">
        <bdi>{result ? result.plan.attributes.name || t('Untitled layout') : t('Open camera')}</bdi>
      </h2>
    </header>
    <p role="status">{t('Opening camera…')}</p>
  </Dialog>

  return <Dialog className="phone-card" labelledBy="receive-title" onClose={() => { if (!busy) onClose() }}>
    <header>
      <h2 id="receive-title" tabIndex={-1} data-autofocus className="[overflow-wrap:anywhere]">
        <bdi>{result ? result.plan.attributes.name || t('Untitled layout') : t('Open layout')}</bdi>
      </h2>
      <button type="button" disabled={busy} aria-label={t('Close')} onClick={onClose}><X /></button>
    </header>
    {result === undefined ? <p role="status">{t('Loading…')}</p> :
      result === null ? <p role="alert">{t('This QR code could not be read. Scan it again or open the plan file.')}</p> :
        <>
          <p>{t('Match this code with the one on your computer.')}</p>
          <p className="phone-ref" dir="ltr"><img src="./icon.svg" alt="" width="20" height="20" />{result.code}</p>
          {warning && <p className="phone-warning">{warning}</p>}
          {save === 'failed' && <p role="alert">{t('Could not save this layout. Check your browser storage and try again.')}</p>}
          <div className="phone-actions">
            <Mitre disabled={!ready || busy} onClick={() => void open()}>
              {camera ? busy ? t('Opening camera…') : t('Open camera') : busy ? t('Opening your layout…') : t('Open layout')}
            </Mitre>
          </div>
        </>}
  </Dialog>
}
