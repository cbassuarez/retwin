import { RecentProjects } from './DesktopOpen'
import { lazy, Suspense, useEffect, useState } from 'react'
import { checkResult } from '../lib/checks'
import type { SessionThing } from '../lib/session'
import { reportSource } from '../lib/transfer'
import { measure, unitValue } from '../lib/units'
import { Printer } from './icons'
import { TransferActions } from './PhoneTransfer'
import { Badge, Button, fmtLen } from './ui'
import '../styles/transfer.css'

const FieldSheet = lazy(() => import('./FieldSheet').then(m => ({ default: m.FieldSheet })))

/** A report never enters the editor or live camera path. Leave its camera,
 * room and check history together, even if the local source has since changed. */
export function ReportReview({ session, sessions, onClose, onOpen }: {
  session: SessionThing
  sessions: SessionThing[]
  onClose: () => void
  onOpen?: (s: SessionThing) => void
}) {
  const [sheet, print] = useState(false)
  useEffect(() => {
    document.title = 'retwin · Field report'
    window.scrollTo(0, 0)
  }, [])
  const { handoff: h, units, notes, name } = session.attributes
  if (h?.kind !== 'report') return null
  const { plan, localChanged, fieldChanged } = reportSource(session, sessions)
  const { entries } = session.features.checks.properties
  const { lines } = session.features.layout.properties
  const camera = session.features.camera.properties
  const ar=session.features.site.properties.nativePlacement
  const floorMap = session.features.site.properties.floorMap
  const result = checkResult(session)
  const mismatch = localChanged || fieldChanged
  return (
    <main className="report-review">
      <header>
        <Button variant="ghost" onClick={onClose}><img src="./icon.svg" alt="" width="28" height="28" /> Home</Button>
        <Button data-preload="sheet" onClick={() => print(true)}><Printer /> Field sheet</Button>
      </header>
      <article>
        <p>Field report · Read only · {new Date(h.reportedAt).toLocaleString()}</p>
        <h1>{name || 'Untitled layout'}</h1>
        <div className="report-origin">
          <p>Plan <span className="num">{h.planId.slice(-8)}</span> · Revision <span className="num">{h.revision.slice(0,8)}</span></p>
          <p>Field job <span className="num">{h.jobId.slice(-8)}</span> · Revision <span className="num">{h.reportRevision.slice(0,8)}</span></p>
          <p>{lines.length} tape {lines.length === 1 ? 'line' : 'lines'}{!ar && <> · Camera view {+camera.hfovDeg.toFixed(3)}° · {camera.calibrated ? 'Focal length calibrated' : 'Focal length estimated'}</>}</p>
        </div>
        <div className="callout" data-tone={mismatch ? undefined : 'info'}>
          {localChanged && <p>The local plan differs from the plan sent to the phone.</p>}
          {fieldChanged && <p>The setup changed in the field.</p>}
          {!plan && <p>The original plan is absent on this device.</p>}
          {plan && !mismatch && <p>The revision matches the local plan.</p>}
          <p>The checks apply only to this field job. The local plan stays separate.</p>
        </div>
        {(result.fail || result.issue) && <div className="callout" data-tone="bad" role="alert">
          <strong>Stop. Verify the placement independently before continuing.</strong>
          {result.issue && <p>{result.issue}</p>}
          {result.worstMiss && <p>{result.worstMiss.label} missed by {measure(result.worstMiss.measured, units)} against a limit of {measure(result.worstMiss.limit, units)}.</p>}
          {result.nativeOverLimit.length + result.overLimit.length > 0 && <p>Measurements over the physical limit · {result.nativeOverLimit.length + result.overLimit.length}</p>}
        </div>}
        {floorMap && <section>
          <h2>Floor placement</h2>
          <p>{floorMap.marks.length} floor tags · {floorMap.method === 'camera' ? 'Camera measurements' : 'Manual measurements'}</p>
          {floorMap.survey && <p>{floorMap.survey.views} views · Registration model v{floorMap.survey.model}</p>}
          {floorMap.confirmedAt && <p>Confirmed {new Date(floorMap.confirmedAt).toLocaleString()}</p>}
          <p>Tag size {measure(floorMap.size, units)} · Longest span {fmtLen(floorMap.baseline, units, 3)} {units}</p>
          <p>Plan origin on the tag map · X {fmtLen(floorMap.placement.x, units, 3)} {units} · Z {fmtLen(floorMap.placement.z, units, 3)} {units} · Rotation {+(floorMap.placement.angle * 180 / Math.PI).toFixed(2)}°</p>
          <p className="hint">Open the field sheet for tag coordinates.</p>
        </section>}
        {ar ? <section aria-label="AR placement">
          <h2>{ar.platform==='ios'?'iOS':'Android'} · AR placement</h2>
          <p>{ar.method==='match'? ar.count+' shared corners':'Operator placement'} · Rotation {+(ar.angle*180/Math.PI).toFixed(2)}°</p>
          <p>Local origin ({units}) · X {unitValue(ar.x, units)} · Y {unitValue(ar.floorY, units)} · Z {unitValue(ar.z, units)}</p>
          <p>The device coordinate system was local to this placement. These observations carry no accuracy grade.</p>
          {ar.marks.length ? <div className="report-table"><table className="data-table">
            <thead><tr><th>Floor guide</th><th>Point</th><th>Measured miss</th></tr></thead>
            <tbody>{ar.marks.map((m,i)=><tr key={i}><td>{lines.find(l=>l.id===m.lineId)?.label}</td><td>{m.index+1}</td><td>{result.nativeOverLimit.includes(m) ? <strong>STOP · <span>{measure(m.missMm / 1000, units)}</span></strong> : measure(m.missMm / 1000, units)}</td></tr>)}</tbody>
          </table></div>: <p>No independent measurements recorded.</p>}
        </section> : <section aria-label="Recorded checks">
          <h2>Field checks <Badge tone={result.fail ? 'bad' : result.pass && !mismatch && plan ? 'ok' : 'neutral'}>
            {result.fail ? 'Failed' : result.pass ? 'Field samples passed' : 'Incomplete'}
          </Badge></h2>
          <p>{result.inside} of {result.points} locations inside the predicted range · {result.greenOk} of {result.green} green checks within tolerance</p>
          {result.coverageHint && <p>{result.coverageHint}</p>}
          {!!entries.length && <div className="report-table">
            <table className="data-table">
              <thead><tr><th>Tape line</th><th>95% error ({units})</th><th>Miss ({units})</th></tr></thead>
              <tbody className="num">
                {entries.map((e, i) => <tr key={i}>
                  <td>{!result.current.includes(e) && '* '}{e.label}</td>
                  <td>{e.displayed == null ? '—' : fmtLen(e.displayed, units, 3)}</td>
                  <td>{result.overLimit.includes(e) && 'STOP · '}{fmtLen(e.measured, units, 3)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
          {result.count < entries.length && <p className="hint">* Earlier checks with a different setup, calibration or incomplete data do not count.</p>}
          {!entries.length && <p>No tape checks in this report.</p>}
        </section>}
        {notes && <section><h2>Notes</h2><p className="whitespace-pre-wrap">{notes}</p></section>}
        <TransferActions session={session} report />
        {onOpen && plan && <Button block onClick={() => onOpen(plan)}>Open local plan</Button>}
        {onOpen && sessions.length>1 && <RecentProjects sessions={sessions} onOpen={onOpen} />}
      </article>
      {sheet && <Suspense fallback={<p role="status">Please wait for the field sheet.</p>}>
        <FieldSheet session={session} onClose={() => print(false)} />
      </Suspense>}
    </main>
  )
}
