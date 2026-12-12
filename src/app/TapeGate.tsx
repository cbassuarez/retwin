import { useId, useMemo, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { setStock, type SessionThing } from '../lib/session'
import { stockById, type TapeStock } from '../lib/tape'
import { regionalUnits } from '../lib/units'
import { TapeControls, TapeDisplay } from './TapeStock'
import { Dialog } from './ui'
import '../styles/phoneCode.css'
import '../styles/tapeGate.css'

export type CameraTape = { tapeSession?: SessionThing; onStock?: (stock:TapeStock)=>void; tapeReady?:boolean }

type Props = {
  session: SessionThing
  camera?: boolean
  onClose: () => void
  children: (preview:SessionThing, change:TapeStock|undefined, select:(stock:TapeStock)=>void) => ReactNode
}

// Work against a draft. Closing the picker must never reset measured widths,
// tags or a placed camera model. The caller commits only after validation.
export function TapeGate({session, camera, onClose, children}:Props) {
  const id = useId()
  const site = session.features.site.properties
  const units = session.attributes.units ?? regionalUnits()
  const [change, choose] = useState<TapeStock>()
  const stock = change ?? stockById(site.tapeStockId, site.customStock)
  const [custom, setCustom] = useState(site.customStock)
  const preview = useMemo(()=>{
    if (!change) return session
    const draft = structuredClone(session)
    setStock(draft,change)
    return draft
  },[session,change])
  const mixed = session.features.layout.properties.lines.some(line=>line.lane?.stockId && line.lane.stockId !== site.tapeStockId)
  const select = (roll:TapeStock) => {
    if (roll.family === 'Measured') setCustom(roll)
    choose(roll)
  }
  const gate = <Dialog className="tape-gate" labelledBy={id} onClose={onClose}>
    <header><h2 id={id} data-autofocus tabIndex={-1}>{t('Match your tape.')}</h2>
      <button type="button" aria-label={t('Close')} onClick={onClose}><X/></button>
    </header>
    {mixed && <p role="status">{t('This layout uses different rolls. Change them in the workspace.')}</p>}
    <fieldset className="tape-options" disabled={mixed}>
      <TapeControls scan={!camera} stock={stock} custom={custom} units={units} onChange={select}/>
      <figure className="tape-stage stock-display">
        <TapeDisplay stock={stock} units={units} onChange={select}/>
      </figure>
    </fieldset>
    <footer>{children(preview, change, select)}</footer>
  </Dialog>
  // Keep XR controls inside their DOM overlay. In the workspace isolate the
  // full picker from the drawing sidebar and session panel layout rules.
  return camera ? gate : createPortal(gate, document.body)
}
