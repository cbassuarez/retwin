import { useEffect, useState } from 'react'
import { lineLength } from '../../lib/layout'
import { v3 } from '../../lib/linalg'
import { trustFromChecks, uid } from '../../lib/session'
import { fromM, toM, type AppCtx } from '../ctx'
import { Badge, Button, Field, fmtLen, NumberInput, Readout, Section } from '../ui'

export function CheckPanel({ ctx }: { ctx: AppCtx }) {
  const { session, status, units, patch } = ctx
  const lines = session.features.layout.properties.lines
  const checks = session.features.checks.properties
  const tol = session.features.key.properties.tolerance
  const [lineId, setLineId] = useState(lines[0]?.id ?? '')
  const [measured, setMeasured] = useState(0) // metres
  useEffect(() => {
    if (!lines.some((l) => l.id === lineId)) setLineId(lines[0]?.id ?? '')
  }, [lines, lineId])
  const line = lines.find((l) => l.id === lineId)
  const st = line ? status?.lines[line.id] : undefined
  const locked = status?.state === 'locked'
  const canLog = !!line && !!st && st.visible && Number.isFinite(st.mid) && locked && !status?.moving

  const add = () => {
    if (!canLog || !line || !st) return
    const X = line.pts.length === 2 ? v3.lerp(line.pts[0], line.pts[1], 0.5) : line.pts[Math.floor(line.pts.length / 2)]
    patch((d) => {
      const c = d.features.checks.properties
      // Store the un-scaled prediction so the trust factor is learned from raw model output.
      c.entries.push({ id: uid('c'), label: line.label, X, plane: line.plane, predicted: st.mid / Math.max(1, c.trust), measured: Math.abs(measured), at: new Date().toISOString() })
      c.trust = trustFromChecks(c.entries)
    })
    setMeasured(0)
  }

  const inside = checks.entries.filter((e) => e.measured <= e.predicted * checks.trust).length
  const greenAll = checks.entries.filter((e) => e.predicted * checks.trust <= tol.green)
  const greenOk = greenAll.filter((e) => e.measured <= tol.green).length
  const passes = checks.entries.length >= 5 && inside / checks.entries.length >= 0.9 && greenOk === greenAll.length

  return (
    <>
      <Section title="Tape check" aside="Ground truth">
        <p className="text-[13px] leading-[19px] text-[var(--text-2)]">
          Hold still until the status reads Key locked. Lay a tape measure across the drawn line at its middle and read how far
          the real mark (a plumb bob, a laser line, a measured offset) is from the centre of the drawn line.
        </p>
        <div className="mt-3 space-y-3">
          <Field label="Line">
            <select className="field-input" value={lineId} onChange={(e) => setLineId(e.currentTarget.value)}>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>{l.label} ({fmtLen(lineLength(l.pts), units, 1)} {units})</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Readout label="Predicted, 95%" value={st && Number.isFinite(st.mid) ? `±${fmtLen(st.mid, units)}` : '—'} unit={units} />
            <Field label="Measured off the line" unit={units}>
              <NumberInput ariaLabel="Measured deviation" value={fromM(measured, units)} digits={units === 'in' ? 4 : 1} step={units === 'in' ? 0.0625 : 0.5} min={0} onChange={(v) => setMeasured(toM(v, units))} />
            </Field>
          </div>
          <Button variant="primary" block onClick={add} disabled={!canLog}>Log check</Button>
          {!canLog && (
            <p className="hint">{!locked ? 'Checks can be logged only while the key is locked.' : status?.moving ? 'Hold the phone still to log a check.' : 'Bring the selected line into view.'}</p>
          )}
        </div>
      </Section>

      <Section title="Results" aside={`${checks.entries.length} checks`}>
        <div className="grid grid-cols-3 gap-2">
          <Readout label="Trust factor" value={`×${checks.trust.toFixed(2)}`} />
          <Readout label="Inside 95%" value={checks.entries.length ? `${inside} of ${checks.entries.length}` : '—'} />
          <Readout label="Green in budget" value={greenAll.length ? `${greenOk} of ${greenAll.length}` : '—'} />
        </div>
        <div className="mt-3">
          {passes ? <Badge tone="ok">Shop test passes</Badge> : <Badge tone="neutral">Shop test: 5 or more checks, 90% inside, every green line in budget</Badge>}
        </div>
        {checks.entries.length > 0 && (
          <table className="data-table mt-3">
            <thead>
              <tr>
                <th>Line</th>
                <th className="text-right">Predicted</th>
                <th className="text-right">Measured</th>
                <th className="text-right">Ratio</th>
              </tr>
            </thead>
            <tbody className="num">
              {checks.entries.map((e) => (
                <tr key={e.id}>
                  <td className="max-w-[120px] truncate font-sans">{e.label}</td>
                  <td className="text-right">{fmtLen(e.predicted, units)}</td>
                  <td className="text-right">{fmtLen(e.measured, units)}</td>
                  <td className={`text-right font-medium ${e.measured > e.predicted * checks.trust ? 'text-[var(--bad)]' : ''}`}>{(e.measured / Math.max(1e-6, e.predicted)).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {checks.entries.length > 0 && (
          <div className="mt-2">
            <Button size="sm" variant="ghost" onClick={() => { if (confirm('Clear all tape checks and reset the trust factor?')) patch((d) => { d.features.checks.properties.entries = []; d.features.checks.properties.trust = 1 }) }}>
              Clear checks
            </Button>
          </div>
        )}
        <p className="hint mt-2">Checks train the trust factor: when a measured miss is larger than predicted, every line's error band widens to match.</p>
      </Section>
    </>
  )
}
