import { t as msg, displayMeasure } from '../../i18n'
import { coverageHintText, fieldIssueText } from '../../i18n/field'
import { TrainingRecord } from '../TrainingRecord'
import { sourceNotice } from '../sourceNotice'
import { useEffect, useMemo, useState } from 'react'
import { lineLength } from '../../lib/layout'
import { INCH } from '../../lib/profiles'
import { measure, unitValue } from '../../lib/units'
import { canCapture, captureCheck, checkResult, measuredCheck, type PendingCheck } from '../../lib/checks'
import { CHECK_SPACING, trustFromChecks, uid } from '../../lib/session'
import { toM, type AppCtx } from '../ctx'
import { Badge, Button, Field, fmtLen, Readout, Section } from '../ui'

export function CheckPanel({ ctx, captured, onRetake }: { ctx: AppCtx; captured: PendingCheck | null; onRetake: () => void }) {
  const { session, status, units } = ctx
  const lines = session.features.layout.properties.lines
  const checks = session.features.checks.properties
  const sourceNote = sourceNotice(session)
  const [lineId, setLineId] = useState(() => captured?.lineId ?? lines.find((l) => status?.lines[l.id]?.mark)?.id ?? lines[0]?.id ?? '')
  const [reading, setReading] = useState<PendingCheck | null>(captured)
  const [draft, setDraft] = useState({ raw: '', units })
  const measured = draft.raw.trim() ? toM(Number(draft.raw), draft.units) : NaN
  const input = draft.units === units ? draft.raw : Number.isFinite(measured) ? unitValue(measured, units) : ''
  const [independent, attest] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!lines.some((l) => l.id === lineId)) setLineId(lines[0]?.id ?? '')
  }, [lines, lineId])
  const line = lines.find((l) => l.id === lineId)
  const result = useMemo(() => checkResult(session), [session])
  const locked = !result.fail && !result.issue && canCapture(ctx.source, status)
  const mark = locked && line ? status?.lines[line.id]?.mark : undefined
  const capture = () => {
    if (!line || !mark || !canCapture(ctx.source, status)) return
    setReading(captureCheck(session, line, mark))
  }
  const valid = !result.fail && !result.issue && independent && Number.isFinite(measured) && measured >= 0
  const reset = () => { setReading(null); setDraft({ raw: '', units }); attest(false) }
  const add = async () => {
    if (!reading || !valid || saving) return
    setSaving(true)
    setError('')
    try {
      const entry = measuredCheck(session, reading, measured, independent)
      await ctx.commit((d) => {
        const c = d.features.checks.properties
        if (!c.entries.some(e => e.id===reading.id)) c.entries.push(entry)
        c.trust = Math.max(c.trust, trustFromChecks(c.entries))
      })
      reset()
    } catch(e) {
      setError(e instanceof Error ? e.message : 'Could not save the check. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const { coverageHint, worstMiss:worst, inside, green, greenOk, pass, fail, count, points, current, needsGreen, floor } = result
  const greenHint = floor ? msg("Include a green floor point") : msg("Include a green point")

  return (
    <>
      <Section title={msg("Tape check")} aside={msg("Measured by hand")}>
        {fail || result.issue ? <div className="callout" data-tone="bad" role="alert">
          <strong>{msg("Stop. Verify the layout before taping.")}</strong>
          {result.issue ? <p>{fieldIssueText(result.issue, msg)}</p> : worst ?
            <p>{msg('{label} missed by {miss}. The physical limit was {limit}. This limit applies even inside the predicted range.', { label:worst.label ?? msg("Tape line"), miss:displayMeasure(measure(worst.measured,units)), limit:displayMeasure(measure(worst.limit,units)) })}</p> :
            <p>{msg("Too many locations fell outside the predicted range.")}</p>}
          {fail && <p>{msg("Keep the report. Correct the setup and start a new check series below.")}</p>}
        </div> : <ol className="guide-list guide-steps text-[13px] leading-[19px] text-[var(--text-2)]">
          <li>{msg("Hold the phone still. In Field, tap the white ring on a tape line to capture a point.")}</li>
          <li>{msg("Measure from that point to a plumb line, laser or known mark.")}</li>
          <li>{msg('Check five or more points at least {distance} apart. {hint}. Spread checks across the plan, including the far end.', {distance:displayMeasure(fmtLen(CHECK_SPACING, units, units === 'mm' ? 0 : 2))+' '+units, hint:greenHint})}</li>
        </ol>}
        <div className="mt-3 space-y-3">
          <Field label={msg("Line")}>
            <select className="field-input" disabled={!!reading} value={lineId} onChange={(e) => setLineId(e.currentTarget.value)}>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>{l.label} ({displayMeasure(fmtLen(lineLength(l.pts), units, 1))} {units})</option>
              ))}
            </select>
          </Field>
          {reading ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Readout label={msg("Captured 95% error")} value={`±${displayMeasure(fmtLen(reading.displayed!, units))}`} unit={units} />
                <Field label={msg("Measured distance")} unit={units}>
                  <input autoFocus className="field-input num" disabled={saving} aria-label={msg("Measured distance from the line")} type="number" min="0" step="any" inputMode="decimal" value={input} onChange={(e) => setDraft({ raw: e.currentTarget.value, units })} />
                </Field>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" disabled={saving}
                  checked={independent} onChange={e=>attest(e.target.checked)}/>
                {msg("I measured from an independent mark established before alignment and kept out of the fit.")}
              </label>
              <div className="flex gap-2"><Button disabled={saving} onClick={onRetake}>{msg("Retake")}</Button><Button variant="primary" block onClick={add} disabled={!valid||saving}>{saving?msg("Saving…"):msg("Record check")}</Button></div>
            </>
          ) : (
            <>
              {locked && <p className="hint">{msg("To see the point, close this panel. Tap a white ring in Field.")}</p>}
              {mark && <Readout label={msg('95% error at {position}% of the line',{position:Math.round(mark.fraction * 100)})} value={`±${displayMeasure(fmtLen(mark.displayed, units))}`} unit={units} />}
              <Button variant="primary" block onClick={capture} disabled={!mark}>{msg("Capture point")}</Button>
              {!mark && !fail && !result.issue && <p className="hint">{!locked ? msg("Use a fresh, still view of the reference. Only calibrated checks qualify as green.") : msg("Move a white ring on the selected line into view.")}</p>}
            </>
          )}
        </div>
      </Section>

      {error && <p role="alert">{msg(error)}</p>}
      <Section title={msg("Results")} aside={msg('{count} checks', {count:checks.entries.length})}>
        {sourceNote && <p className="callout mb-2">{sourceNote}</p>}
        <div className="grid grid-cols-3 gap-2">
          <Readout label={msg("Error scale")} value={`×${displayMeasure(checks.trust.toFixed(2))}`} />
          <Readout label={msg("Within prediction")} value={points ? msg('{count} of {total}',{count:inside,total:points}) : '—'} />
          <Readout label={msg("Green checks in tolerance")} value={green ? msg('{count} of {total}',{count:greenOk,total:green}) : '—'} />
        </div>
        <div className="mt-3">
          {pass ? <Badge tone={sourceNote ? 'neutral' : 'ok'}>{msg("Sampled points passed")}</Badge> : fail ? <Badge tone="bad">{msg("Field checks failed")}</Badge> : <Badge tone="neutral">{msg('{points} distinct points',{points})} · {coverageHint ? coverageHintText(coverageHint,msg) : (needsGreen ? greenHint : msg("5 required"))}</Badge>}
          <p className="hint mt-2">{msg('At least 90% of locations must stay inside the original predictions. A repeat cannot erase a miss. Every miss must meet the original limit, current limit and {limit}. Check each guide, both ends and five floor locations when there is a floor.',{limit:displayMeasure(measure(INCH / 4, units))})}</p>
          {count < checks.entries.length && <p className="hint mt-2">{msg("* Earlier checks with incomplete data or a different setup do not count toward the result.")}</p>}
        </div>
        {checks.entries.length > 0 && (
          <table className="data-table mt-3">
            <thead>
              <tr>
                <th>{msg("Line")}</th>
                <th className="text-right">{msg("Predicted")} ({units})</th>
                <th className="text-right">{msg("Measured")} ({units})</th>
                <th className="text-right">{msg("Ratio")}</th>
              </tr>
            </thead>
            <tbody className="num">
              {checks.entries.map((e) => (
                <tr key={e.id}>
                  <td className="max-w-[120px] truncate font-sans">{!current.includes(e) && '* '}{e.label}</td>
                  <td className="text-right">{displayMeasure(fmtLen(e.displayed ?? NaN, units))}</td>
                  <td className="text-right">{displayMeasure(fmtLen(e.measured, units))}</td>
                  <td className={`text-right font-medium ${e.measured > (e.displayed ?? Infinity) ? 'text-[var(--bad)]' : ''}`}>{e.displayed ? displayMeasure((e.measured / e.displayed).toFixed(2)) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {checks.entries.length > 0 && (
          <div className="mt-2">
            <Button size="sm" variant="ghost" disabled={saving} onClick={async () => {
              if (!confirm(msg("Start again after correcting the setup? All readings stay in the report as history."))) return
              const cycle = uid('series')
              setSaving(true)
              try {
                await ctx.commit(d => { d.features.checks.properties.cycle = cycle })
                reset()
                setError('')
              } catch (e) { setError(e instanceof Error ? e.message : 'The new series could not be saved.') }
              finally { setSaving(false) }
            }}>
              {msg("Start new check series")}
            </Button>
          </div>
        )}
        <p className="hint mt-2">{msg("The app uses these checks to adjust future predictions. Earlier predictions stay the same.")}</p>
      </Section>
      <TrainingRecord session={session} />
    </>
  )
}
