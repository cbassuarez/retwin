import { useEffect, useId, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Download, X, Share2 } from 'lucide-react'
import { displayMeasure, t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { downloadFile, phonePlan, sharePlan, supportsPlanShare } from '../lib/transfer'
import type { makePhoneLink } from '../lib/phoneLink'
import { Dialog } from './ui'
import { phoneBase } from '../lib/appClip'
import { sourceNotice } from './sourceNotice'
import { AboutGrid } from './SectionDrawing'
import { HandoffGraphic } from './HandoffGraphic'
import { stockById } from '../lib/tape'
import { formatTape, regionalUnits } from '../lib/units'
import '../styles/phoneCode.css'
import '../styles/phoneHandoff.css'

type Link = NonNullable<Awaited<ReturnType<typeof makePhoneLink>>>

// Keep the registration corners outside four uninterrupted white modules.
// One path per symbol keeps even a dense plan cheap to render.
function SymbolGrid({ link }: {link: Link}) {
  const size = link.modules.length + 8
  const path = link.modules.map((row,y) => row.map((dark,x) =>
    dark ? 'M'+(x+4)+' '+(y+4)+'h1v1h-1z' : '').join('')).join('')
  // A fractional module width can make adjacent squares a pixel wider or
  // narrower. Round to a whole number of pixels per module when supported.
  const width = `round(down, min(100%, max(260px, 50dvh, ${2*size}px)), ${size}px)`
  return <figure className="phone-symbol" style={{width,'--handoff-modules':size+'px'} as CSSProperties}>
    <svg viewBox={'0 0 '+size+' '+size} role="img" aria-label={t('Scan with your phone')} shapeRendering="crispEdges">
      <rect fill="#fff" width={size} height={size}/>
      <path fill="#00346e" d={path}/>
    </svg>
    <figcaption className="phone-ref"><img src="./icon.svg" alt="" width="20" height="20"/>{link.code}</figcaption>
  </figure>
}

type Result = { file: File; link?: Link | null } | 'error'
export function PhoneCode({session, onClose}:{session:SessionThing;onClose:()=>void}) {
  const id = useId()
  const [result, setResult] = useState<Result>()
  const [message, setMessage] = useState('')
  const note = sourceNotice(session)
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId,site.customStock)
  const units = session.attributes.units ?? regionalUnits()
  useEffect(() => {
    let canceled = false
    async function create() {
      const file = phonePlan(session)
      try {
        const { makePhoneLink } = await import('../lib/phoneLink')
        const link = await makePhoneLink(file, phoneBase())
        if (!canceled) setResult({file, link})
      } catch { if (!canceled) setResult({file}) }
    }
    void create().catch(()=>{ if (!canceled) setResult('error') })
    return () => { canceled = true }
  }, [session])
  const data = result === 'error' ? undefined : result
  return createPortal(<Dialog className="phone-card phone-handoff" labelledBy={id} onClose={onClose} closeOnBackdrop={false}>
    <AboutGrid />
    <header className="handoff-header">
      <img className="handoff-brand" src="./retwin.svg" alt="retwin" width="116" height="27"/>
      <span className="dimension" aria-hidden="true"/>
      <span className="handoff-project"><bdi>{session.attributes.name || t('Untitled layout')}</bdi></span>
      <button type="button" onClick={onClose} aria-label={t('Close')}><X/></button>
    </header>
    <main className="handoff-main">
      <div className="handoff-world">
        <div className="handoff-copy">
          <p className="handoff-kicker">{t('Send to phone')}</p>
          <h2 id={id} tabIndex={-1} data-autofocus>{t('Scan with your phone')}</h2>
          <div className="handoff-stock"><span style={{backgroundColor:'rgb('+stock.color.join(',')+')'}}/>
            <bdi>{stock.name}</bdi><span className="num">{displayMeasure(formatTape(site.measuredTapeWidth ?? site.tapeWidth,units))}</span>
          </div>
        </div>
        <HandoffGraphic lines={session.features.layout.properties.lines}/>
      </div>
      <div className="handoff-code" aria-live="polite" aria-busy={!result}>
        {!result ? <p role="status" className="handoff-wait">{t('Preparing code…')}</p> :
          !data ? <p role="alert">{t('Retwin cannot create this file. Check the lines and measurements.')}</p> :
          data.link ? <SymbolGrid link={data.link}/> :
          <p role="status">{data.link === null ? t('This plan is too large for a QR code. Transfer the file instead.') : t('QR unavailable. Transfer the plan file instead.')}</p>}
        {data?.link && <p className="handoff-privacy">{t('Anyone with this code can open the plan. The scan stays here.')}</p>}
      </div>
    </main>
    <footer className="handoff-footer">
    {note && <p className="phone-warning">{note}</p>}
    {data && <div className="phone-actions">
      <button type="button" onClick={()=>{
        try { downloadFile(data.file); setMessage('Check Downloads for the file.') }
        catch { setMessage('The download failed. Check the browser settings.') }
      }}><Download size={17}/>{t('Download plan')}</button>
      {supportsPlanShare(navigator,data.file) && <button type="button" onClick={async()=>{
        const status = await sharePlan(navigator,data.file)
        setMessage(status==='shared' ? 'Check that the file arrived.' : status==='unavailable' ? 'This device cannot share this file. Download it first.' : 'Share canceled.')
      }}><Share2 size={17}/>{t('Share plan')}</button>}
    </div>}
    {message && <p role="status">{t(message)}</p>}
    </footer>
  </Dialog>, document.body)
}
