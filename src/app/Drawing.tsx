import { useSelectionStrip } from './selectionStrip'
import { PageTurn } from './PageTurn'
import { t } from '../i18n'
import { floorScene } from '../lib/floorMap'
import { lazy, Suspense, useState } from 'react'
import type { SessionThing } from '../lib/session'
import type { LiveScan } from './ctx'
import { stockById } from '../lib/tape'
import { PlanView } from './PlanView'

const ScanPreview = lazy(() => import('./ScanPreview').then(m => ({ default: m.ScanPreview })))

export function Drawing({ session, scan, compact, focus, onFocus, excluded, station, orbit: controlled, setOrbit: onOrbit }: {
  orbit?: boolean; setOrbit?:(value:boolean)=>void
  session: SessionThing; scan?: LiveScan; compact?: boolean; focus: number; onFocus: (i: number, fraction?: number) => void
  excluded?: number[]; station?: number
}) {
  const [local, setLocal] = useState(false)
  const orbit = controlled ?? local
  const setOrbit = onOrbit ?? setLocal
  const f = session.features
  const site = f.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const meta = f.twin.properties.scans.find(m => m.id === scan?.meta.id && m.toKey)
  const three = orbit && scan && meta
  const modeStrip = useSelectionStrip(!!three)
  const props = { lines: f.layout.properties.lines, stock, tapeWidth: site.measuredTapeWidth ?? site.tapeWidth, focus, onFocus, compact, excluded }
  const scene = floorScene(session) ?? { ...f.key.properties.scene, tags: f.tagMap.properties.tags }
  return <section className="drawing" aria-label={t('Layout preview')}>
    <div className="drawing-bar">
      <div className="drawing-modes">
        <button aria-pressed={!three} onClick={() => setOrbit(false)}>
          <svg viewBox="0 0 18 18" aria-hidden><path d="M2 2h14v14H2zM8 2v7H2m10 7v-5h4"/></svg>{t('Floor plan')}{!three && modeStrip}
        </button>
        {scan && meta && <button data-preload="preview" aria-pressed={!!three} onClick={() => setOrbit(true)}>
          <svg viewBox="0 0 18 18" aria-hidden><path d="m9 1 7 4v8l-7 4-7-4V5ZM2 5l7 4 7-4M9 9v8"/></svg>{t('3D scan')}{!!three && modeStrip}
        </button>}
      </div>
      <span>{three ? t('Floors aligned') : t('Top view')}</span>
    </div>
    <PageTurn scope="drawing" scene={three ? 'orbit' : 'floor'}>
    <div className="drawing-surface">
      {three ? <Suspense fallback={<span className="drawing-wait">{t('Loading 3D scan…')}</span>}>
        <ScanPreview {...props} units={session.attributes.units} station={station} scan={{ ...scan, meta }} floorY={-site.floorToCenter} onPlan={() => setOrbit(false)} />
      </Suspense> : <PlanView {...props} scene={scene} units={session.attributes.units} station={station} />}
    </div>
    </PageTurn>
  </section>
}
