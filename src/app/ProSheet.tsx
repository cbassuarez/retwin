import { useEffect, useState } from 'react'
import { locale, t } from '../i18n'
import { slotTakenUntil } from '../lib/freeSlot'
import { buy, manage, restore, storePlans, type StorePlan } from '../lib/nativeStore'
import { refreshPro, usePro, type ProReason } from '../lib/pro'
import { Checkmark, Close } from './icons'
import { Dialog } from './ui'
import '../styles/pro.css'

// Only the iPhone app opens this sheet (pro.ts). Prices, periods and the purchase
// come from the App Store. App Review 3.1.2 asks for the price and period, the
// automatic renewal, and links to the terms and the privacy policy before purchase.

function day(ms: number) {
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(ms)
}

export function planLabel(plan: StorePlan) {
  return plan.period === 'month' ? t('{price} a month', { price: plan.price }) : t('{price} a year', { price: plan.price })
}

export default function ProSheet({ reason, onClose }: { reason: ProReason; onClose: () => void }) {
  const pro = usePro()
  const [plans, setPlans] = useState<StorePlan[]>()
  const [chosen, setChosen] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const until = slotTakenUntil()

  useEffect(() => {
    let live = true
    storePlans().then(list => {
      if (!live) return
      setPlans(list)
      // Preselect the yearly plan only when the person has not chosen yet.
      setChosen(current => current ?? list.find(p => p.period === 'year')?.id ?? list[0]?.id)
    }).catch(() => { if (live) setPlans([]) })
    return () => { live = false }
  }, [])

  async function run(task: () => Promise<string | void>) {
    setBusy(true)
    setMessage('')
    try {
      const note = await task()
      if (note) setMessage(note)
    } catch { setMessage(t('The purchase did not finish. Try again.')) } finally { setBusy(false) }
  }

  const subscribe = () => run(async () => {
    if (!chosen) return
    const result = await buy(chosen)
    if (result === 'purchased') {
      await refreshPro()
      return
    }
    if (result === 'pending') return t('The purchase waits for approval.')
    if (result === 'failed') return t('The purchase did not finish. Try again.')
  })
  const recover = () => run(async () => {
    await restore()
    const next = await refreshPro()
    if (!next.pro) return t('This Apple Account has no Pro subscription.')
  })

  const status = pro.status
  return <Dialog labelledBy="pro-title" className="pro-sheet" onClose={onClose}>
    <div className="pro-heading">
      <img src="./icon-180.png" width="56" height="56" alt="" />
      <h2 id="pro-title">{t('retwin Pro')}</h2>
      <button type="button" aria-label={t('Close')} data-autofocus onClick={onClose}><Close size={23} /></button>
    </div>
    <div className="pro-body">
      {!pro.pro && reason === 'scan' && until !== undefined &&
        <p className="pro-reason">{t('Your free scan is in use until {date}.', { date: day(until) })}</p>}
      {!pro.pro && reason === 'tools' && <p className="pro-reason">{t('Floor plan tools need Pro.')}</p>}
      <h3>{t('With Pro')}</h3>
      <ul>
        <li><Checkmark size={20} />{t('Open a new scan at any time. Without Pro, you can open one scan each 30 days.')}</li>
        <li><Checkmark size={20} />{t('Floor plan tools: the floor plan, the field sheet, manual placement and floor tags.')}</li>
      </ul>
      <p className="pro-free">{t('Checks, warnings, reports and exports stay free.')}</p>

      {pro.pro ? <div className="pro-active" role="status">
        <p><strong>{t('Pro is active.')}</strong>{' '}
          {status?.expires !== undefined && (status.willRenew === false
            ? t('Ends on {date}.', { date: day(status.expires) }) : t('Renews on {date}.', { date: day(status.expires) }))}</p>
        <button type="button" className="pro-secondary" disabled={busy} onClick={() => run(() => manage())}>
          {t('Manage subscription')}</button>
      </div> : <>
        {plans === undefined ? <p role="status">{t('Loading…')}</p> : !plans.length ?
          <p role="alert">{t('Prices are not available. Check your connection and try again.')}</p> :
          <fieldset className="pro-plans" disabled={busy}>
            <legend className="sr-only">{t('retwin Pro')}</legend>
            {plans.map(plan => <label key={plan.id} className="pro-plan">
              <input type="radio" name="pro-plan" value={plan.id} checked={chosen === plan.id} onChange={() => setChosen(plan.id)} />
              <span>{plan.period === 'month' ? t('Monthly') : t('Yearly')}</span>
              <span className="pro-price">{planLabel(plan)}</span>
            </label>)}
          </fieldset>}
        <button type="button" className="pro-primary" disabled={busy || !chosen || !plans?.length} onClick={subscribe}>
          {busy ? t('Loading…') : t('Subscribe')}</button>
        <button type="button" className="pro-secondary" disabled={busy} onClick={recover}>{t('Restore purchases')}</button>
      </>}
      <div role="status" className="pro-message">{message}</div>
      <p className="pro-legal">{t('The subscription renews automatically at the same price until you cancel it. Cancel at least 24 hours before the end of the period. Payment goes to your Apple Account. Manage or cancel the subscription in your Apple Account settings.')}</p>
      <p className="pro-links">
        <a href="./terms.html#pro" target="_blank" rel="noopener noreferrer">{t('Terms of use')}</a>
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer">{t('Privacy policy')}</a>
      </p>
    </div>
  </Dialog>
}
