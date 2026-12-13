import { useId, type ReactNode } from 'react'
import { ArrowLeft, BadgeCheck, ChevronRight, FolderOpen, PencilRuler, Ruler, Scan, UserRound } from 'lucide-react'
import { t } from '../i18n'
import { Segmented } from './ui'
import { Brand } from './Welcome'
import { GuideIcon } from './GuideIcon'
import { LanguageMenu } from './LanguageMenu'
import { Mitre } from './Mitre'
import { setFloorPlanTools, useFloorPlanTools } from '../lib/proFeatures'
import { openPro, usePro } from '../lib/pro'
import type { AppCtx } from './ctx'
import '../styles/setup.css'
import '../styles/settings.css'

type Destination = 'floor' | 'placement' | 'key' | 'save'
type Props = {
  children: ReactNode
  ctx: AppCtx
  canPlace: boolean
  blocked: boolean
  onOpen: (destination:Destination)=>void
  onClose: ()=>void
  onAccount?: ()=>void
}

export function SettingsPage({children,ctx,canPlace,blocked,onOpen,onClose,onAccount}:Props) {
  const id = useId()
  const {session,units,patch} = ctx
  const tools = useFloorPlanTools()
  const pro = usePro()
  return <div className="welcome settings-page">
    <header>
      <Brand />
      <nav aria-label={t('Main')}><a href="#home"><GuideIcon name="home" />{t('Home')}</a></nav>
      <LanguageMenu />
    </header>
    <main className="setup">
      <div className="setup-track sp-file"><span><bdi>{session.attributes.name || t('Untitled layout')}</bdi></span></div>
      <div className="setup-body">
        <div className="setup-copy settings-body">
          <h1 tabIndex={-1} data-autofocus>{t('Settings')}</h1>
          <div className="settings-row">
            <Ruler aria-hidden/><span>{t('Units')}</span>
            <Segmented value={units} ariaLabel={t('Units')} options={[
              {value:'in',label:'in',title:t('Inches')},
              {value:'mm',label:'mm',title:t('Millimeters')},
            ]} onChange={u=>{ if(u!==units) patch(s=>{s.attributes.units=u}) }}/>
          </div>
          <button type="button" className="settings-row" data-destination="save" onClick={()=>onOpen('save')}>
            <FolderOpen aria-hidden/><span>{t('Session files')}</span><ChevronRight aria-hidden/>
          </button>
          {onAccount && <button type="button" className="settings-row" data-destination="account" onClick={onAccount}>
            <UserRound aria-hidden/><span>{t('Account')}</span><ChevronRight aria-hidden/>
          </button>}
          {pro.gated && <button type="button" className="settings-row" data-destination="pro" aria-haspopup="dialog" onClick={()=>openPro('settings')}>
            <BadgeCheck aria-hidden/><span>{t('retwin Pro')}{pro.pro && <small>{t('Pro is active.')}</small>}</span><ChevronRight aria-hidden/>
          </button>}
          <h2>{t('Advanced')}</h2>
          <div className="settings-tools">
            <label className="settings-row settings-pro">
              <PencilRuler aria-hidden/>
              <span>{t('Floor plan tools')} <small className="settings-badge">{t('Pro')}</small>
                <small id={id + '-pro'}>{pro.gated ? t('Refine the room that the camera saw.') : t('Refine the room that the camera saw. Free in the preview.')}</small></span>
              <input type="checkbox" role="switch" checked={tools} aria-describedby={id + '-pro'}
                onChange={e => setFloorPlanTools(e.currentTarget.checked)}/>
            </label>
            {tools && <>
              <button type="button" className="settings-row" data-destination="floor" onClick={()=>onOpen('floor')}>
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M2 2h16v16H2zM9 2v7H2m11 9v-6h5"/>
                </svg>
                <span>{t('Floor plan')}</span><ChevronRight aria-hidden/>
              </button>
              {canPlace && <button type="button" className="settings-row" data-preload="room" disabled={blocked} data-destination="placement" onClick={()=>onOpen('placement')}>
                <Scan aria-hidden/><span>{t('Placement tools')}</span><ChevronRight aria-hidden/>
              </button>}
            </>}
            <button type="button" className="settings-row" data-destination="key" onClick={()=>onOpen('key')}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
                <circle cx="10" cy="10" r="6.5"/><path d="M10 0v6m0 8v6M0 10h6m8 0h6"/>
              </svg>
              <span>{t('Alignment and camera')}</span><ChevronRight aria-hidden/>
            </button>
          </div>
        </div>
        <div className="sp-scene">{children}</div>
      </div>
      <div className="setup-bottom">
        <Mitre secondary onClick={onClose}><ArrowLeft aria-hidden /> {t('Back')}</Mitre>
      </div>
    </main>
  </div>
}
