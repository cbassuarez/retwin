import { t as msg, locale, displayMeasure, formatNumber } from '../i18n'
import { RecentProjects } from './DesktopOpen'
import { SourceRecord } from './SourceCheck'
import { LanguageMenu } from './LanguageMenu'
import { lazy, Suspense, useEffect, useState } from 'react'
import { coverageHintText, fieldIssueText } from '../i18n/field'
import { checkResult } from '../lib/checks'
import type { SessionThing } from '../lib/session'
import { printedRoom } from '../lib/roomDrawing'
import { reportSource } from '../lib/transfer'
import { measure, unitValue } from '../lib/units'
import { stockById } from '../lib/tape'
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
  const reportTitle = msg("Field report")
  useEffect(() => {
    document.title = "retwin · " + reportTitle
    window.scrollTo(0, 0)
  }, [reportTitle])
  const { handoff: h, units, notes, name } = session.attributes
  if (h?.kind !== 'report') return null
  const { plan, localChanged, fieldChanged } = reportSource(session, sessions)
  const { entries } = session.features.checks.properties
  const { lines } = session.features.layout.properties
  const preview = session.features.twin.properties.scans.some(scan => scan.reviewNote)
  const camera = session.features.camera.properties
  const ar=session.features.site.properties.nativePlacement
  const floorMap = session.features.site.properties.floorMap
  const room = printedRoom(session)
  const result = checkResult(session)
  const mismatch = localChanged || fieldChanged
  return (
    <main className="report-review">
      <header>
        <Button variant="ghost" onClick={onClose}><img src="./icon.svg" alt="" width="28" height="28" /> {msg("Home")}</Button>
        <Button data-preload="sheet" onClick={() => print(true)}><Printer /> {msg("Field sheet")}</Button>
        <LanguageMenu />
      </header>
      <article>
        <p>{msg('Field report')} · {msg('Read only')} · {new Date(h.reportedAt).toLocaleString(locale())}</p>
        <h1>{name || msg("Untitled layout")}</h1>
        <div className="report-origin">
          <p>{msg("Plan")} <span className="num">{h.planId.slice(-8)}</span> · {msg('Revision')} <span className="num">{h.revision.slice(0,8)}</span></p>
          <p>{msg("Field job")} <span className="num">{h.jobId.slice(-8)}</span> · {msg('Revision')} <span className="num">{h.reportRevision.slice(0,8)}</span></p>
          <p>{msg(lines.length===1?'{count} tape line':'{count} tape lines',{count:lines.length})}{!ar && <> · {msg('Field of view')} {formatNumber(+camera.hfovDeg.toFixed(3))}° · {camera.calibrated ? msg("Focal length calibrated") : msg("Focal length estimated")}</>}</p>
        </div>
        <div className="callout" data-tone={mismatch ? undefined : 'info'}>
          {localChanged && <p>{msg("The local plan differs from the plan sent to the phone.")}</p>}
          {fieldChanged && <p>{msg("The setup changed in the field.")}</p>}
          {!plan && <p>{msg("The original plan is absent on this device.")}</p>}
          {plan && !mismatch && <p>{msg("The revision matches the local plan.")}</p>}
          <p>{msg("The checks apply only to this field job. The local plan stays separate.")}</p>
        </div>
        {(result.fail || result.issue) && <div className="callout" data-tone="bad" role="alert">
          <strong>{msg("Stop. Verify the placement independently before continuing.")}</strong>
          {result.issue && <p>{fieldIssueText(result.issue, msg)}</p>}
          {result.worstMiss && <p>{msg('{label} missed by {miss} against a limit of {limit}.',{label:result.worstMiss.label ?? msg('Tape line'),miss:displayMeasure(measure(result.worstMiss.measured, units)),limit:displayMeasure(measure(result.worstMiss.limit, units))})}</p>}
          {result.nativeOverLimit.length + result.overLimit.length > 0 && <p>{msg('Measurements over the physical limit')} · {result.nativeOverLimit.length + result.overLimit.length}</p>}
        </div>}
        {session.features.twin.properties.scans.map(scan => (scan.sourceDimensions || scan.reviewNote) && <section key={scan.id}>
          {scan.reviewNote && <p className="callout">{msg(scan.reviewNote)}</p>}
          <SourceRecord scan={scan} units={units} lines={lines} />
        </section>)}
        {session.features.site.properties.roomDrawing && !floorMap && <section>
          <h2>{msg('Approximate coverage')}</h2>
          {room ? <>
            <p>{msg('Observed floor')} · {room.floors.length} &nbsp; {msg('Observed walls')} · {room.walls.length}</p>
            <p className="hint">{msg('Gaps are unknown. Floor edges do not indicate walls.')}</p>
          </> : <p>{msg('No current room observations.')}</p>}
        </section>}
        {floorMap && <section>
          <h2>{msg("Floor placement")}</h2>
          <p>{msg('{count} floor tags',{count:floorMap.marks.length})} · {floorMap.method === 'camera' ? msg("Camera measurements") : msg("Manual measurements")}</p>
          {floorMap.survey && <p>{msg('{count} views · Registration model v{version}',{count:floorMap.survey.views,version:floorMap.survey.model})}</p>}
          {floorMap.confirmedAt && <p>{msg("Confirmed")} {new Date(floorMap.confirmedAt).toLocaleString(locale())}</p>}
          <p>{msg("Tag size")} {displayMeasure(measure(floorMap.size, units))} · {msg('Longest span')} {displayMeasure(fmtLen(floorMap.baseline, units, 3))} {units}</p>
          <p>{msg('Plan origin on the tag map')} · X {displayMeasure(fmtLen(floorMap.placement.x, units, 3))} {units} · Z {displayMeasure(fmtLen(floorMap.placement.z, units, 3))} {units} · {msg('Rotation')} {formatNumber(+(floorMap.placement.angle * 180 / Math.PI).toFixed(2))}°</p>
          <p className="hint">{msg("Open the field sheet for tag coordinates.")}</p>
        </section>}
        {ar ? <section aria-label={msg("AR placement")}>
          <h2>{ar.platform==='ios'?'iOS':'Android'} · {msg('AR placement')}</h2>
          <p>{ar.method==='match'? msg('{count} shared corners',{count:ar.count}):msg("Operator placement")} · {msg('Rotation')} {formatNumber(+(ar.angle*180/Math.PI).toFixed(2))}°</p>
          <p>{msg('Local origin')} ({units}) · X {formatNumber(unitValue(ar.x, units))} · Y {formatNumber(unitValue(ar.floorY, units))} · Z {formatNumber(unitValue(ar.z, units))}</p>
          <p>{msg("The device coordinate system was local to this placement. These observations carry no accuracy grade.")}</p>
          {ar.marks.length ? <div className="report-table"><table className="data-table">
            <thead><tr><th>{msg("Floor guide")}</th><th>{msg("Point")}</th><th>{msg("Tape")}</th><th>{msg("Measured miss")}</th></tr></thead>
            <tbody>{ar.marks.map((m,i)=><tr key={i}><td>{lines.find(l=>l.id===m.lineId)?.label}</td><td>{m.index+1}</td><td>{m.tapeWidth === undefined ? '—' : <>{m.tapeStockId === 'measured' ? msg("Measured tape") : stockById(m.tapeStockId).name} · {displayMeasure(measure(m.tapeWidth, units))}</>}</td><td>{result.nativeOverLimit.includes(m) ? <strong>{msg('STOP')} · <span>{displayMeasure(measure(m.missMm / 1000, units))}</span></strong> : displayMeasure(measure(m.missMm / 1000, units))}</td></tr>)}</tbody>
          </table></div>: <p>{msg("No independent measurements recorded.")}</p>}
        </section> : <section aria-label={msg("Recorded checks")}>
          <h2>{msg("Field checks")} <Badge tone={result.fail ? 'bad' : result.pass && !preview && !mismatch && plan ? 'ok' : 'neutral'}>
            {result.fail ? msg("Failed") : result.pass ? msg("Field samples passed") : msg("Incomplete")}
          </Badge></h2>
          <p>{msg('{inside} of {points} locations inside the predicted range · {ok} of {green} green checks within tolerance',{inside:result.inside,points:result.points,ok:result.greenOk,green:result.green})}</p>
          {result.coverageHint && <p>{coverageHintText(result.coverageHint, msg)}</p>}
          {!!entries.length && <div className="report-table">
            <table className="data-table">
              <thead><tr><th>{msg("Tape line")}</th><th>{msg('95% error')} ({units})</th><th>{msg('Miss')} ({units})</th></tr></thead>
              <tbody className="num">
                {entries.map((e, i) => <tr key={i}>
                  <td>{!result.current.includes(e) && '* '}{e.label}</td>
                  <td>{e.displayed == null ? '—' : displayMeasure(fmtLen(e.displayed, units, 3))}</td>
                  <td>{result.overLimit.includes(e) && msg('STOP')+' · '}{displayMeasure(fmtLen(e.measured, units, 3))}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
          {result.count < entries.length && <p className="hint">{msg("* Earlier checks with a different setup, calibration or incomplete data do not count.")}</p>}
          {!entries.length && <p>{msg("No tape checks in this report.")}</p>}
        </section>}
        {notes && <section><h2>{msg("Notes")}</h2><p className="whitespace-pre-wrap">{notes}</p></section>}
        <TransferActions session={session} report />
        {onOpen && plan && <Button block onClick={() => onOpen(plan)}>{msg("Open local plan")}</Button>}
        {onOpen && sessions.length>1 && <RecentProjects sessions={sessions} onOpen={onOpen} />}
      </article>
      {sheet && <Suspense fallback={<p role="status">{msg("Please wait for the field sheet.")}</p>}>
        <FieldSheet session={session} onClose={() => print(false)} />
      </Suspense>}
    </main>
  )
}
