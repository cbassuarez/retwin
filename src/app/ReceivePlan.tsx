import { useEffect, useLayoutEffect, useState } from 'react'
import { X } from 'lucide-react'
import { t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { Mitre } from './Mitre'
import { sourceNotice } from './sourceNotice'
import { Dialog } from './ui'
import '../styles/phoneCode.css'

// Remove the bearer fragment before drawing the dialog or waiting for storage.
// Run ahead of followPages so its last URL never includes a transfer.
export function useIncomingPlan() {
  const [hash, setHash] = useState('')
  useLayoutEffect(() => {
    function receive() {
      const fragment = location.hash
      if (!fragment.startsWith('#receive=')) return setHash('')
      const clean = new URL(location.href)
      clean.hash = ''
      history.replaceState(history.state, '', clean)
      setHash(fragment)
    }
    if (location.hash.startsWith('#receive=')) receive()
    window.addEventListener('hashchange', receive)
    return () => window.removeEventListener('hashchange', receive)
  }, [])
  return { hash, close: () => setHash('') }
}

type Props = {
  hash: string
  ready: boolean
  onImport: (plan: SessionThing) => Promise<void>
  onClose: () => void
}

export function ReceivePlan({ hash, ready, onImport, onClose }: Props) {
  const [result, setResult] = useState<{ plan: SessionThing; code: string } | null>()
  const [save, setSave] = useState<'idle' | 'opening' | 'failed'>('idle')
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
              {busy ? t('Opening your layout…') : t('Open layout')}
            </Mitre>
          </div>
        </>}
  </Dialog>
}
