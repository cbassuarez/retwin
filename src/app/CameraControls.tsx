import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Check, ChevronLeft, ChevronRight, CircleHelp, Eye, EyeOff, Hash, Layers, RotateCcw, RotateCwSquare, Scan, TriangleAlert, X } from 'lucide-react'
import { t } from '../i18n'
import { changeCameraTape } from '../lib/cameraStock'
import { stockById } from '../lib/tape'
import type { SessionThing } from '../lib/session'
import { TapeGate, type CameraTape } from './TapeGate'
import { Mitre } from './Mitre'
import '../styles/cameraControls.css'

// The XR frame loop writes to these elements directly. No per-frame React state
// or rerender of the scan is necessary during a grab, a fade or a snap.
export function cameraNodes(root: HTMLDivElement) {
  const node = <T extends HTMLElement>(name: string) => root.querySelector<T>('.rc-' + name)!
  const button = (name: string) => node<HTMLButtonElement>(name)
  return {
    root, accept: button('accept'), reset: button('reset'), exit: button('exit'), hint: node<HTMLParagraphElement>('hint'),
    spatial: {
      turn: button('turn'), back: button('back'), next: button('next'), isolate: button('eye'),
      tray: button('tray'), thumbnail: node<HTMLCanvasElement>('thumbnail'), lift: node<HTMLCanvasElement>('lift'),
      visibility: node<HTMLInputElement>('visibility'), percent: node<HTMLOutputElement>('percent'),
      appearance: button('appearance'), styles: [...root.querySelectorAll<HTMLButtonElement>('button[data-style]')],
      ring: node<HTMLDivElement>('ring'), loupe: node<HTMLDivElement>('loupe'),
      magnifier: node<HTMLCanvasElement>('magnifier'), status: node<HTMLSpanElement>('status'),
    },
  }
}

type CameraProps = CameraTape & { children?: ReactNode; caution?: string; simulated?: boolean; onAR?: (next?:SessionThing) => void }
type Sheet = 'help' | 'appearance'

export const CameraControls = forwardRef<HTMLDivElement, CameraProps>(function CameraControls(
  { children, caution, simulated = false, onAR, tapeSession, onStock, tapeReady }, ref,
) {
  const [picker, pick] = useState<'roll'|'launch'>()
  const [rejected, reject] = useState(false)
  const site = tapeSession?.features.site.properties
  const stock = site && stockById(site.tapeStockId, site.customStock)
  const [sheet, setSheet] = useState<Sheet>()
  const controls = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const help = useRef<HTMLButtonElement>(null)
  const appearance = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const bar = controls.current
    const root = bar?.parentElement
    const modal = dialog.current
    if (!sheet || !bar || !root || !modal) return
    const opener = sheet === 'appearance' ? appearance.current : help.current
    bar.inert = true
    const close = () => setSheet(undefined)
    const buttons = () => [...modal.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].filter(b => b.getClientRects().length > 0)
    const focus = buttons()
    const initial = focus.find(b => b.getAttribute('aria-pressed') === 'true') ?? focus[0]
    initial?.focus({ preventScroll: true })
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        close()
      } else if (event.key === 'Tab') {
        const choices = buttons()
        const first = choices[0], last = choices.at(-1)
        const wrap = event.shiftKey ? document.activeElement === first : document.activeElement === last
        if (wrap) {
          event.preventDefault()
          const end = event.shiftKey ? last : first
          end?.focus({ preventScroll: true })
        }
      }
    }
    const watch = new MutationObserver(() => {
      if (!root.classList.contains('running') || root.hidden ||
          (sheet === 'appearance' && (root.dataset.step !== 'place' || root.dataset.tray === 'true' || opener?.hidden))) close()
    })
    watch.observe(root, { attributes: true, attributeFilter: ['class', 'hidden', 'data-step', 'data-tray'] })
    if (opener) watch.observe(opener, { attributes: true, attributeFilter: ['hidden'] })
    document.addEventListener('keydown', keys, true)
    return () => {
      watch.disconnect()
      document.removeEventListener('keydown', keys, true)
      bar.inert = false
      if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true })
    }
  }, [sheet])

  useEffect(()=>{
    const root = controls.current?.parentElement
    if (!root || !picker) return
    const watch = new MutationObserver(()=>{
      if (!root.classList.contains('running') || root.hidden) pick(undefined)
    })
    watch.observe(root, { attributes:true, attributeFilter:['class','hidden'] })
    return ()=>watch.disconnect()
  },[picker])

  const modelTitle = t('Model appearance')
  const helpTitle = t('Placement help')
  const close = t('Close')
  return <div ref={ref} className={simulated ? 'rc-camera rc-sim running' : 'rc-camera'} tabIndex={0}
    role="group" aria-label={simulated ? t('Camera preview') : t('Camera view')} onContextMenu={e => e.preventDefault()}>
    {children}
    <div className="rc-ring" aria-hidden="true" hidden><i /></div>
    <div className="rc-loupe" aria-hidden="true" hidden>
      <canvas className="rc-magnifier" width={192} height={192} /><i />
    </div>
    <canvas className="rc-lift" aria-hidden="true" width={160} height={136} hidden />
    <div className="rc-controls" ref={controls}>
      <div className="rc-top">
        <button className="rc-exit" type="button" aria-label={simulated ? close : t('Exit AR')} title={simulated ? close : t('Exit AR')}><X /></button>
        <div className="rc-badge">
          <Hash className="rc-grid-icon" /><Scan className="rc-scan-icon" /><TriangleAlert className="rc-alert-icon" />
          <span className="rc-status">{t('Finding floor')}</span>
        </div>
        <div className="rc-actions">
          {stock && onStock && <button type="button" className="rc-roll" aria-label={t('Change tape')} title={t('Change tape')}
            aria-haspopup="dialog" aria-expanded={!!picker} onClick={()=>{reject(false);pick('roll')}}>
            <svg viewBox="0 0 26 26" aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round">
              <path d="M11 3a9 9 0 0 0 0 18h13v-4h-5.5A9 9 0 0 0 11 3Z" fill={'rgb('+stock.color.join(',')+')'}/>
              <circle cx="11" cy="12" r="4" fill="var(--rc-panel)"/>
            </svg>
          </button>}
          <button className="rc-reset" type="button" aria-label={t('Reset')} title={t('Reset')}><RotateCcw /></button>
          <button className="rc-help" type="button" ref={help} aria-haspopup="dialog" aria-expanded={sheet === 'help'}
            aria-label={helpTitle} title={helpTitle} onClick={() => setSheet('help')}><CircleHelp /></button>
        </div>
      </div>
      {(simulated || caution) && <div className="rc-notices">
        {simulated && <div className="rc-sim-label">
          <p className="rc-simulation">{t('Simulation only. No room tracking.')}</p>
          {onAR && <button type="button" className="rc-open-ar" onClick={()=>{
            if (!tapeReady && tapeSession) { reject(false); pick('launch') }
            else onAR()
          }}>{t('Open in AR')}</button>}
        </div>}
        {caution && <p className="rc-warning">{caution}</p>}
      </div>}
      <div className="rc-bottom">
        <p className="rc-hint" role="status" aria-atomic="true" />
        <div className="rc-dock">
          <div className="rc-slider">
            <button className="rc-eye" type="button" aria-label={t('Hide twin')} title={t('Hide twin')} aria-pressed="true">
              <Eye /><EyeOff />
            </button>
            <input type="range" className="rc-visibility" min="0" max="100" step="1" defaultValue="100" aria-label={t('Twin visibility')} />
            <output className="rc-percent" aria-live="off">100%</output>
            <button className="rc-appearance" type="button" ref={appearance} aria-haspopup="dialog" aria-expanded={sheet === 'appearance'}
              aria-label={modelTitle} title={modelTitle} onClick={() => setSheet('appearance')}><Layers /></button>
          </div>
          <div className="rc-row">
            <button type="button" className="rc-tray" aria-label={t('Drag onto the grid')} title={t('Drag onto the grid')}>
              <canvas className="rc-thumbnail" width={160} height={136} aria-hidden="true" /><i><ArrowUp /></i>
            </button>
            <button className="rc-back" type="button" aria-label={t('Previous')} title={t('Previous')} hidden><ChevronLeft /></button>
            <button className="rc-accept" type="button" disabled>{t('Preview on grid')}</button>
            <button className="rc-next" type="button" aria-label={t('Next')} title={t('Next')} hidden><ChevronRight /></button>
            <button className="rc-turn" type="button" aria-label={t('Turn 90°')} title={t('Turn 90°')} hidden><RotateCwSquare /></button>
          </div>
        </div>
      </div>
    </div>
    {picker && tapeSession && <TapeGate camera session={tapeSession} onClose={()=>pick(undefined)}>
      {(preview,change)=><>
        {rejected && <p role="alert">{t('Reset placement or check the tape width before changing rolls.')}</p>}
        <Mitre onClick={()=>{
          if (change) {
            const root = controls.current?.parentElement
            if (!root || !changeCameraTape(root,change)) { reject(true);return }
            onStock?.(change)
          }
          pick(undefined)
          if (picker === 'launch') onAR?.(preview)
        }}>{picker==='launch' ? t('Open in AR') : t('Use this roll')}</Mitre>
      </>}
    </TapeGate>}
    <div className="rc-shade" ref={dialog} role="dialog" aria-modal="true" aria-label={sheet === 'help' ? helpTitle : modelTitle}
      hidden={!sheet} onClick={e => { if (e.target === e.currentTarget) setSheet(undefined) }}>
      <div className="rc-sheet">
        <div className="rc-sheet-head"><strong>{sheet === 'help' ? helpTitle : modelTitle}</strong>
          <button type="button" aria-label={close} title={close} onClick={() => setSheet(undefined)}><X /></button>
        </div>
        <div className="rc-styles" role="group" aria-label={modelTitle} hidden={sheet !== 'appearance'}>
          {(['splat','surface','wireframe'] as const).map((style, index) =>
            <button type="button" key={style} data-style={style} aria-pressed={index === 0} onClick={() => setSheet(undefined)}>
              <canvas width={160} height={136} aria-hidden="true" /><span>{[t('Splat'), t('Surface'), t('Wireframe')][index]}</span><Check />
            </button>)}
        </div>
        <div className="rc-instructions" hidden={sheet !== 'help'}>
          <p className="rc-model-only">{t('Pull the miniature onto the grid, or tap it for a suggestion.')}</p>
          <p className="rc-model-only">{t('Drag the twin to move it. Drag the target or floor for a closer view.')}</p>
          <p className="rc-model-only">{t('Tap the eye to hide the twin. Hold for a quick look.')}</p>
          <p className="rc-layers-tip">{t('Use Layers to change the appearance.')}</p>
          <p className="rc-tape-tip">{t('Drag the target or tap the floor to move the tape.')}</p>
          <p className="rc-lock-tip">{t('Only lock on clear floor. Verify critical marks independently.')}</p>
        </div>
      </div>
    </div>
  </div>
})
