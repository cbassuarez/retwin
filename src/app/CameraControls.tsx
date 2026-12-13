import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Box, Check, ChevronLeft, ChevronRight, CircleHelp, Eye, EyeOff, Hash, Layers, LockKeyhole, SquarePen, RotateCcw, RotateCwSquare, Scan, TriangleAlert, Upload, X } from 'lucide-react'
import { t } from '../i18n'
import { planSafetyIssue } from '../lib/planSafety'
import { changeCameraTape, clearsCameraRim } from '../lib/cameraStock'
import { stockById, type TapeStock } from '../lib/tape'
import { store, type SessionThing } from '../lib/session'
import { TapeGate, type CameraTape } from './TapeGate'
import { Mitre } from './Mitre'
import { openLayout } from './tapeIntent'
import { modelThumbnail } from './turntable'
import '../styles/cameraControls.css'

// The XR frame loop writes to these elements directly. No per-frame React state
// or rerender of the scan is necessary during a grab, a fade or a snap.
export function cameraNodes(root: HTMLDivElement) {
  const node = <T extends HTMLElement>(name: string) => root.querySelector<T>('.rc-' + name)!
  const button = (name: string) => node<HTMLButtonElement>(name)
  return {
    root, accept: button('accept'), reset: button('reset'), exit: button('exit'), hint: node<HTMLParagraphElement>('hint'),
    spatial: {
      edit: button('edit'), verdict: node<HTMLSpanElement>('verdict'), distance: node<HTMLElement>('distance'),
      count: node<HTMLElement>('count'), turn: button('turn'), back: button('back'), next: button('next'), isolate: button('eye'),
      tray: button('tray'), thumbnail: node<HTMLCanvasElement>('thumbnail'), lift: node<HTMLCanvasElement>('lift'),
      visibility: node<HTMLInputElement>('visibility'), percent: node<HTMLOutputElement>('percent'),
      appearance: button('appearance'), styles: [...root.querySelectorAll<HTMLButtonElement>('button[data-style]')],
      ring: node<HTMLDivElement>('ring'), loupe: node<HTMLDivElement>('loupe'),
      magnifier: node<HTMLCanvasElement>('magnifier'), status: node<HTMLSpanElement>('status'),
    },
  }
}

type CameraProps = CameraTape & { children?: ReactNode; caution?: string; simulated?: boolean; onAR?: (next?:SessionThing) => void }
type Sheet = 'help' | 'appearance' | 'model'

export const CameraControls = forwardRef<HTMLDivElement, CameraProps>(function CameraControls(
  { children, caution, simulated = false, onAR, tapeSession, onStock, tapeReady }, ref,
) {
  const [picker, pick] = useState<'roll'|'launch'>()
  const [rejected, reject] = useState<TapeStock>()
  const site = tapeSession?.features.site.properties
  const stock = site && stockById(site.tapeStockId, site.customStock)
  const [sheet, setSheet] = useState<Sheet>()
  const controls = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const help = useRef<HTMLButtonElement>(null)
  const appearance = useRef<HTMLButtonElement>(null)
  const tray = useRef<HTMLButtonElement>(null)
  const [models, setModels] = useState<SessionThing[]>()
  const [shown, setShown] = useState<string>()

  // A tap on the placed miniature offers another model. In the tray, a tap still
  // suggests a placement. The camera interaction sends this event after a tap.
  useEffect(() => {
    const tile = tray.current
    if (!tile) return
    const open = () => setSheet('model')
    tile.addEventListener('rc-model', open)
    return () => tile.removeEventListener('rc-model', open)
  }, [])
  useEffect(() => {
    if (sheet !== 'model') return
    let live = true
    // The model in view may not be saved yet. Show it first, with its tile image.
    try { setShown(tray.current?.querySelector('canvas')?.toDataURL()) } catch { setShown(undefined) }
    void store.listSessions().then(list => {
      if (live) setModels(list.filter(s => s.attributes.handoff?.kind !== 'report' && s.features.twin.properties.scans.some(m => m.blobs.length)))
    }).catch(() => { if (live) setModels([]) })
    return () => { live = false }
  }, [sheet])

  useEffect(() => {
    const bar = controls.current
    const root = bar?.parentElement
    const modal = dialog.current
    if (!sheet || !bar || !root || !modal) return
    const opener = sheet === 'appearance' ? appearance.current : sheet === 'model' ? tray.current : help.current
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
          (sheet === 'appearance' && (root.dataset.tray === 'true' || opener?.hidden))) close()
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
    const locked = root.dataset.fixed === 'true'
    const watch = new MutationObserver(()=>{
      // A lost anchor ends the current placement. Don't apply an open
      // edit to a new placement if tracking restarts behind the picker.
      if (!root.classList.contains('running') || root.hidden || (locked && root.dataset.fixed !== 'true')) pick(undefined)
    })
    watch.observe(root, { attributes:true, attributeFilter:['class','hidden','data-fixed'] })
    return ()=>watch.disconnect()
  },[picker])

  const modelTitle = t('Model appearance')
  const helpTitle = t('Placement help')
  const changeTitle = t('Change model')
  const sheetTitle = sheet === 'help' ? helpTitle : sheet === 'model' ? changeTitle : modelTitle
  const close = t('Close')
  return <div ref={ref} className={simulated ? 'rc-camera rc-sim running' : 'rc-camera'}
    data-units={tapeSession?.attributes.units} tabIndex={0}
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
          <LockKeyhole className="rc-locked-icon" /><Hash className="rc-grid-icon" /><Scan className="rc-scan-icon" /><TriangleAlert className="rc-alert-icon" />
          <span className="rc-status">{t('Finding floor')}</span>
        </div>
        <div className="rc-actions">
          {stock && onStock && <button type="button" className="rc-roll" aria-label={t('Change tape')} title={t('Change tape')}
            aria-haspopup="dialog" aria-expanded={!!picker} onClick={()=>{reject(undefined);pick('roll')}}>
            <svg viewBox="0 0 26 26" aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round">
              <path d="M11 3a9 9 0 0 0 0 18h13v-4h-5.5A9 9 0 0 0 11 3Z" fill={'rgb('+stock.color.join(',')+')'}/>
              <circle cx="11" cy="12" r="4" fill="var(--rc-panel)"/>
            </svg>
          </button>}
          <button type="button" className="rc-edit" aria-label={t('Edit placement')} title={t('Edit placement')}>
            <SquarePen /><span>{t('Edit')}</span>
          </button>
          <button className="rc-reset" type="button" aria-label={t('Reset')} title={t('Reset')}><RotateCcw /></button>
          <button className="rc-help" type="button" ref={help} aria-haspopup="dialog" aria-expanded={sheet === 'help'}
            aria-label={helpTitle} title={helpTitle} onClick={() => setSheet('help')}><CircleHelp /></button>
        </div>
      </div>
      <p className="rc-local">{t('Unanchored preview.')}</p>
      {/* Shown while the camera needs more of the room. The hint says what to do. */}
      <div className="rc-scan" aria-hidden="true">
        <svg viewBox="0 0 112 112" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <g className="rc-scan-floor">
            <path d="M14 76 56 56 98 76 56 96Z"/>
            <path className="rc-scan-grid" stroke="var(--rc-blue)" d="M35 66 77 86M77 66 35 86"/>
          </g>
          <g className="rc-scan-reach" stroke="var(--rc-blue)" strokeWidth="2.4">
            <path d="M8 70 3 76l5 6M104 70l5 6-5 6M50 50l6-5 6 5M50 102l6 5 6-5"/>
          </g>
          <g className="rc-scan-phone">
            <path className="rc-scan-ray" stroke="var(--rc-blue)" strokeDasharray="2.5 4" d="M56 48v26"/>
            <rect x="45" y="13" width="22" height="35" rx="4" fill="var(--rc-tool)"/>
            <path d="M52 42h8"/>
            <circle cx="50.5" cy="18.5" r="1.6" fill="currentColor" stroke="none"/>
          </g>
        </svg>
      </div>
      {(simulated || caution) && <div className="rc-notices">
        {simulated && <div className="rc-sim-label">
          <p className="rc-simulation">{t('Simulation only. No room tracking.')}</p>
          {onAR && <button type="button" className="rc-open-ar" onClick={()=>{
            if (!tapeReady && tapeSession) { reject(undefined); pick('launch') }
            else onAR()
          }}>{t('Open in AR')}</button>}
        </div>}
        {caution && <p className="rc-warning">{caution}</p>}
      </div>}
      <div className="rc-bottom">
        <section className="rc-brief" aria-label={t('Position locked')}>
          <svg viewBox="0 0 110 86" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
            <path opacity=".35" strokeDasharray="2 4" d="M10 73h96 M20 60h74 M52 51h42 M15 83 57 49 M53 82l10-33 M104 81 81 48"/>
            <path stroke="var(--rc-blue)" strokeWidth="4" d="m61 68 7-12h20l5 5"/>
            <path d="M14 76l20-38 19 38M34 39v41M30 38h8M30 42h8"/>
            <rect x="24" y="5" width="20" height="31" rx="3.2" fill="var(--rc-panel)"/>
            <path d="M24 26h20M32 32h4"/>
            <circle cx="29.5" cy="10.5" r="1.8" fill="currentColor"/>
            <path stroke="var(--rc-blue)" strokeDasharray="2.5 4" d="m49 19 45 28m-45-17 14 19"/>
          </svg>
          <h2>{t('Ready to tape.')}</h2>
          <p>{t('Walk around to check the fit. When you’re ready, set your phone on a tripod or a stable surface and leave it still while you tape.')}</p>
        </section>
        <p className="rc-hint" role="status" aria-atomic="true" />
        <div className="rc-dock">
          <div className="rc-reading">
            <div><strong>{t('Tape offset')}</strong><span className="rc-count" /></div>
            <div><strong className="rc-distance" /><span className="rc-verdict" /></div>
          </div>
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
            <button type="button" className="rc-tray" ref={tray} aria-label={t('Drag onto the grid')} title={t('Drag onto the grid')}>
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
        {rejected && rejected===change && <p role="alert">{t('Couldn’t apply this roll. Check the tape width and floor clearance.')}</p>}
        <Mitre onClick={()=>{
          if (change) {
            const root = controls.current?.parentElement
            if (!root || planSafetyIssue(preview) || !clearsCameraRim(preview) || !changeCameraTape(root,change)) {
              reject(change)
              return
            }
            onStock?.(change)
          }
          pick(undefined)
          if (picker === 'launch') onAR?.(preview)
        }}>{picker==='launch' ? t('Open in AR') : t('Use this roll')}</Mitre>
      </>}
    </TapeGate>}
    <div className="rc-shade" ref={dialog} role="dialog" aria-modal="true" aria-label={sheetTitle}
      hidden={!sheet} onClick={e => { if (e.target === e.currentTarget) setSheet(undefined) }}>
      <div className="rc-sheet">
        <div className="rc-sheet-head"><strong>{sheetTitle}</strong>
          <button type="button" aria-label={close} title={close} onClick={() => setSheet(undefined)}><X /></button>
        </div>
        <div className="rc-styles" role="group" aria-label={modelTitle} hidden={sheet !== 'appearance'}>
          {(['splat','surface','wireframe'] as const).map((style, index) =>
            <button type="button" key={style} data-style={style} aria-pressed={index === 0} onClick={() => setSheet(undefined)}>
              <canvas width={160} height={136} aria-hidden="true" /><span>{[t('Splat'), t('Surface'), t('Wireframe')][index]}</span><Check />
            </button>)}
        </div>
        {sheet === 'model' && <>
          <p className="rc-model-note">{t('A new model clears this placement.')}</p>
          <div className="rc-styles rc-models" role="group" aria-label={changeTitle} aria-busy={!models}>
            {models && (tapeSession && !models.some(s => s.thingId === tapeSession.thingId) ? [tapeSession, ...models] : models).map(s => {
              const current = s.thingId === tapeSession?.thingId, image = current && shown || modelThumbnail(s.thingId)
              return <button type="button" key={s.thingId} aria-pressed={current} onClick={() => {
                setSheet(undefined)
                if (!current) openLayout(s.thingId)
              }}>
                {image ? <img src={image} alt="" /> : <span className="rc-model-icon" aria-hidden="true"><Box /></span>}
                <span><bdi>{s.attributes.name || t('Untitled layout')}</bdi></span><Check />
              </button>
            })}
            <button type="button" className="rc-model-upload" onClick={() => {
              setSheet(undefined)
              // From setup, close the camera. Setup has its own Change scan.
              if (location.hash === '#start') controls.current?.querySelector<HTMLButtonElement>('.rc-exit')?.click()
              else location.hash = 'start'
            }}>
              <span className="rc-model-icon" aria-hidden="true"><Upload /></span><span>{t('Upload a 3D file')}</span>
            </button>
          </div>
        </>}
        <div className="rc-instructions" hidden={sheet !== 'help'}>
          <p className="rc-locked-tip">{t('Move around the twin. Edit placement to move it again.')}</p>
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
