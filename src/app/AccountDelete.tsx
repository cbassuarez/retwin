import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { t } from '../i18n'
import { manage, storeKit } from '../lib/nativeStore'
import { usePro } from '../lib/pro'
import { Button, Dialog } from './ui'

type Props = {
  request: (path: string, init?: RequestInit) => Promise<Response>
  onDeleted: () => void
  disabled?: boolean
}

/**
 * Account deletion in the app (App Review 5.1.1(v)). The Worker deletes the account at
 * once (worker.ts, removeAccount). Apple asks apps to warn that an App Store
 * subscription keeps billing, and to offer its cancellation first.
 */
export function AccountDelete({ request, onDeleted, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pro = usePro()
  const appStore = storeKit() && pro.pro

  async function remove() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await request('/account', { method: 'DELETE' })
      if (!response.ok) throw Error()
      setOpen(false)
      onDeleted()
    } catch {
      setError(t('The account could not be deleted. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return <section className="account-delete">
    <Button variant="ghost" disabled={disabled} onClick={() => { setError(''); setOpen(true) }}>
      <Trash2 aria-hidden />{t('Delete account')}
    </Button>
    {open && <Dialog labelledBy="account-delete-title" className="account-delete-sheet"
      onClose={() => { if (!busy) setOpen(false) }}>
      <h2 id="account-delete-title" tabIndex={-1} data-autofocus>{t('Delete your account?')}</h2>
      <p>{t('This deletes your account, its sign-in methods and the designs saved to it. You cannot undo this. Layouts on this device stay.')}</p>
      <p>{t('We keep the order and license records that the law requires.')}</p>
      {appStore ? <div className="account-delete-store">
        <p>{t('Your App Store subscription continues to bill until you cancel it. Cancel it first.')}</p>
        <Button disabled={busy} onClick={() => void manage().catch(() => {})}>{t('Manage subscription')}</Button>
      </div> : <p>{t('An App Store subscription continues to bill until you cancel it in your Apple Account settings.')}</p>}
      {error && <p role="alert" className="account-delete-error">{error}</p>}
      <div className="account-delete-actions">
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={busy} onClick={() => void remove()}>
          {busy ? t('Deleting…') : t('Delete account')}
        </Button>
      </div>
    </Dialog>}
  </section>
}
