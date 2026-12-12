import { useState } from 'react'
import { t } from '../i18n'
import { useInstall, type InstallMode } from './install'
import { Checkmark, Close } from './icons'
import { Dialog } from './ui'

type Manual = Exclude<InstallMode, 'native' | 'hidden'>

function Symbol({ name }: { name: 'add' | 'share' | 'menu' | 'dock' }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    {name === 'add' && <path d="M3 5 5 3H21V19L19 21H3ZM12 7V17M7 12H17" />}
    {name === 'share' && <path d="M8 9H4V22H20V9H16M12 15V2M7.5 6.5 12 2l4.5 4.5" />}
    {name === 'menu' && <path d="M12 5V5.1M12 12V12.1M12 19V19.1" strokeWidth="3" strokeLinecap="round" />}
    {name === 'dock' && <path d="M3 3H21V20H3ZM3 8H21M7 17H17" />}
  </svg>
}

function Guide({ platform, hasPlans, close }: { platform: Manual; hasPlans: boolean; close: () => void }) {
  const apple = platform !== 'android'
  const mac = platform === 'mac'
  return <Dialog labelledBy="install-title" className="install-sheet" onClose={close}>
    <div>
      <div className="install-heading">
        <img src="./icon-180.png" width="64" height="64" alt="" />
        <h2 id="install-title">{mac ? t('Add to Dock') : t('Add to Home Screen')}</h2>
        <button type="button" aria-label={t('Close')} data-autofocus onClick={close}><Close size={23} /></button>
      </div>
      <ol>
        {platform === 'ios' ? <>
          <li><Symbol name="share" />{t('In Safari, tap Share. It may be in the page menu.')}</li>
          <li><Symbol name="add" />{t('Choose Add to Home Screen. If it’s missing, check Edit Actions.')}</li>
          <li><Checkmark size={24} />{t('Turn on Open as Web App if available, then tap Add.')}</li>
        </> : mac ? <>
          <li><Symbol name="dock" />{t('In Safari on macOS 14 or later, choose File, then Add to Dock.')}</li>
          <li><Checkmark size={24} />{t('Choose Add to keep retwin in your Dock.')}</li>
        </> : <>
          <li><Symbol name="menu" />{t('In your browser, open the menu next to the address bar.')}</li>
          <li><Symbol name="add" />{t('Choose Install or Add to Home screen, then confirm.')}</li>
        </>}
      </ol>
      <div className="install-note">
        {apple && hasPlans && <p>{t('Safari keeps app data separate. Export any plans you need before switching.')}</p>}
        <p>{t('Open the app once while online before using it offline.')}</p>
      </div>
    </div>
  </Dialog>
}

export function InstallAction({ hasPlans }: { hasPlans: boolean }) {
  const { mode, install } = useInstall()
  const [guide, setGuide] = useState<Manual>()
  const [failed, setFailed] = useState(false)
  const native = mode === 'native'
  const label = native ? t('Install retwin') : mode === 'mac' ? t('Add to Dock') : t('Add to Home Screen')
  return <>
    {mode !== 'hidden' && <button type="button" className="install-action" aria-haspopup="dialog"
      onClick={async () => {
        setFailed(false)
        if (native) setFailed(await install() === 'failed')
        else setGuide(mode)
      }}>
      <Symbol name={mode === 'mac' ? 'dock' : 'add'} />{label}
    </button>}
    {failed && <p role="status" className="install-error">{t('Your browser couldn’t start installation. Try its install menu instead.')}</p>}
    {guide && mode !== 'hidden' && <Guide platform={guide} hasPlans={hasPlans} close={() => setGuide(undefined)} />}
  </>
}
