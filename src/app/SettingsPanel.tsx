import { createPortal } from 'react-dom'
import { useId } from 'react'
import { ChevronDown, ChevronRight, FolderOpen, Ruler, Scan, SlidersHorizontal, UserRound, X } from 'lucide-react'
import { t } from '../i18n'
import { Dialog, Segmented } from './ui'
import type { AppCtx } from './ctx'
import '../styles/settings.css'

type Destination = 'floor' | 'placement' | 'key' | 'save'
type Props = {
  ctx: AppCtx
  canPlace: boolean
  blocked: boolean
  onOpen: (destination:Destination)=>void
  onClose: ()=>void
  onAccount?: ()=>void
}

export function SettingsPanel({ctx,canPlace,blocked,onOpen,onClose,onAccount}:Props) {
  const id = useId()
  const {session,units,patch} = ctx
  return createPortal(<Dialog className="settings-panel" labelledBy={id} onClose={onClose}>
    <div className="settings-body">
      <header>
        <div>
          <h2 id={id} tabIndex={-1} data-autofocus>{t('Settings')}</h2>
          <p><bdi>{session.attributes.name || t('Untitled layout')}</bdi></p>
        </div>
        <button type="button" aria-label={t('Close')} onClick={onClose}><X/></button>
      </header>
      <div className="settings-row">
        <Ruler aria-hidden/><span>{t('Units')}</span>
        <Segmented value={units} ariaLabel={t('Units')} options={[
          {value:'in',label:'in',title:t('Inches')},
          {value:'mm',label:'mm',title:t('Millimeters')},
        ]} onChange={u=>{ if(u!==units) patch(s=>{s.attributes.units=u}) }}/>
      </div>
      <button type="button" className="settings-row" onClick={()=>onOpen('save')}>
        <FolderOpen aria-hidden/><span>{t('Session files')}</span><ChevronRight aria-hidden/>
      </button>
      {onAccount && <button type="button" className="settings-row" aria-haspopup="dialog" onClick={() => { onClose(); onAccount() }}>
        <UserRound aria-hidden/><span>{t('Account')}</span><ChevronRight aria-hidden/>
      </button>}
      <details className="settings-advanced">
        <summary className="settings-row">
          <SlidersHorizontal aria-hidden/><span>{t('Advanced')}</span><ChevronDown aria-hidden/>
        </summary>
        <div className="settings-tools">
          <button type="button" className="settings-row" onClick={()=>onOpen('floor')}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M2 2h16v16H2zM9 2v7H2m11 9v-6h5"/>
            </svg>
            <span>{t('Floor plan')}</span><ChevronRight aria-hidden/>
          </button>
          {canPlace && <button type="button" className="settings-row" data-preload="room" disabled={blocked} onClick={()=>onOpen('placement')}>
            <Scan aria-hidden/><span>{t('Placement tools')}</span><ChevronRight aria-hidden/>
          </button>}
          <button type="button" className="settings-row" onClick={()=>onOpen('key')}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
              <circle cx="10" cy="10" r="6.5"/><path d="M10 0v6m0 8v6M0 10h6m8 0h6"/>
            </svg>
            <span>{t('Alignment and camera')}</span><ChevronRight aria-hidden/>
          </button>
        </div>
      </details>
    </div>
  </Dialog>,document.body)
}
