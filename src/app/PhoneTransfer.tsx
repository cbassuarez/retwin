import { t as msg } from '../i18n'
import { useMemo, useState } from 'react'
import type { LayoutLine, SessionThing } from '../lib/session'
import { checkResult } from '../lib/checks'
import { downloadFile, fieldReport, planRevision, sessionFileName, sharePlan, supportsPlanShare } from '../lib/transfer'
import { PhoneCode } from './PhoneCode'
import { TapeGate } from './TapeGate'
import { Mitre, paperContact } from './Mitre'
import { ArrowRight, Smartphone } from 'lucide-react'
import type { TapeStock } from '../lib/tape'
import { Download, Upload } from './icons'
import { Button, Section } from './ui'
import { sourceNotice } from './sourceNotice'
import '../styles/transfer.css'

/** A visual cross-check of which layout will travel. Show a wall elevation for wall-only jobs. */
function Thumbnail({ lines }: { lines: LayoutLine[] }) {
  const floor = lines.some(l => l.plane === 'floor')
  const drawing = lines.filter(l => l.plane === (floor ? 'floor' : 'wall'))
  let left = 0, right = 0, top = 0, bottom = 0
  for (const l of drawing) for (const [x, y, z] of l.pts) {
    const v = floor ? z : -y
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, v)
    bottom = Math.max(bottom, v)
  }
  const scale = Math.min(64 / Math.max(right - left, 0.01), 42 / Math.max(bottom - top, 0.01))
  const ox = 40 - (left + right) * scale / 2
  const oy = 29 - (top + bottom) * scale / 2
  return (
    <svg className="transfer-thumb" viewBox="0 0 80 58" width="80" height="58" aria-hidden="true">
      <path d={`M0 ${oy}h80`} stroke="#7e8b9a" />
      {drawing.map((l, i) => (
        <polyline key={i} fill="none" stroke="#92c0ff" strokeWidth="1.5" strokeLinejoin="round"
          points={l.pts.map(([x, y, z]) => (ox + x * scale).toFixed(2) + ',' + (oy + (floor ? z : -y) * scale).toFixed(2)).join(' ')} />
      ))}
      <circle cx={ox} cy={oy} r="2" fill="#fff" />
    </svg>
  )
}

const feedback = {
  idle: '',
  waiting: 'Choose where to send the file.',
  shared: 'Check that the file arrived.',
  cancelled: 'Share canceled.',
  unavailable: 'This device cannot share this file. Download it first.',
  download: 'Check Downloads for the file.',
  error: 'Retwin cannot create this file. Check the lines and measurements.',
  blocked: 'The download failed. Check the browser settings.',
}

export function TransferActions({ session, report, disabled, onStock, drawing }: { drawing?:boolean; session: SessionThing; onStock?:(stock:TapeStock)=>void; report: boolean; disabled?: boolean }) {
  const [picking, pick] = useState(false)
  const [sending, sendPlan] = useState<SessionThing>()
  const [canShare] = useState(() => supportsPlanShare(navigator))
  const [status, setStatus] = useState<keyof typeof feedback>('idle')
  const busy = status === 'waiting'
  const review = session.attributes.handoff?.kind === 'report'
  const checks = useMemo(() => report ? null : checkResult(session), [report, session])
  if (checks?.fail || checks?.issue || (review && !report))
    return <p role="alert" className="callout">{msg("Resolve the setup or failed checks before sending a fresh plan. You can still return the field report.")}</p>

  if (!report) return <>
    {drawing ? <button className="desk-go crepe crepe-primary" {...paperContact} disabled={disabled} onClick={()=>pick(true)}>
      {msg("Send to phone")}<ArrowRight aria-hidden />
    </button> : <div className="transfer-actions">
      <Button variant="primary" disabled={disabled} onClick={()=>pick(true)}><Smartphone aria-hidden /> {msg("Send to phone")}</Button>
    </div>}
    {picking && <TapeGate session={session} onClose={()=>pick(false)}>
      {(preview, change)=><Mitre disabled={disabled} onClick={()=>{
        if (change) onStock?.(change)
        sendPlan(preview)
      }}>{msg('Show QR code')}</Mitre>}
    </TapeGate>}
    {sending && <PhoneCode session={sending} onClose={()=>sendPlan(undefined)} />}
  </>

  async function send(share: boolean) {
    if (busy) return
    try {
      const file = fieldReport(session)
      if (share) {
        setStatus('waiting')
        setStatus(await sharePlan(navigator, file))
      } else {
        try {
          downloadFile(file)
          setStatus('download')
        } catch {
          setStatus('blocked')
        }
      }
    } catch {
      setStatus('error')
    }
  }

  return <>
    <div className="transfer-actions" aria-busy={busy}>
      <Button variant="primary" disabled={busy || disabled} onClick={() => void send(false)}>
        <Download /> {review ? msg("Download report") : msg("Return field report")}
      </Button>
      {canShare && <Button disabled={busy || disabled} onClick={() => void send(true)}>
        <Upload /> {msg("Share report")}
      </Button>}
    </div>
    <p className="transfer-result" role="status" aria-atomic="true" data-error={['error', 'unavailable', 'blocked'].includes(status)}>
      {msg(feedback[status])}
    </p>
  </>
}

export function PhoneTransfer({ session, unsaved, onStock }: { session: SessionThing; onStock:(stock:TapeStock)=>void; unsaved: boolean }) {
  const sourceNote = sourceNotice(session)
  const lines = session.features.layout.properties.lines
  const checks = session.features.checks.properties.entries.length
  const name = session.attributes.name
  const revision = useMemo(() => planRevision(session), [session])
  const h = session.attributes.handoff
  const field = h?.kind === 'field'
  const practice = session.attributes.profileId === 'tutorial'
  const preset = lines.length > 0 && lines.every(l => l.source === 'profile')
  const plan = <>
    <p className="transfer-summary">{msg("The plan includes tape lines, the reference and notes. The phone starts with a new camera calibration and no tape checks.")}</p>
    {(!lines.length || (preset && !practice)) && (
      <p className="callout mt-2">{!lines.length ? msg("This plan has no tape lines.") : msg("This plan has only the preset lines.")} {msg("Use Twin or Lines to add your outline.")}</p>
    )}
    <TransferActions session={session} report={false} disabled={unsaved || !lines.length} onStock={onStock}/>
  </>
  return (
    <Section title={field || checks ? msg("Field report") : msg("Send to phone")} aside={<span>{msg(lines.length===1?'{count} tape line':'{count} tape lines',{count:lines.length})}</span>}>
      {sourceNote && <p className="callout">{sourceNote}</p>}
      <div className="transfer-plan">
        {lines.length > 0 && <Thumbnail lines={lines} />}
        <div>
          <strong>{name.trim() || msg("Untitled layout")}</strong>
          <p className="hint">{msg("Revision")} <span className="num">{revision.slice(0, 8)}</span></p>
        </div>
      </div>
      {field || checks ? <>
        <p className="transfer-summary">{msg(checks === 1 ? 'The report includes {count} tape check, the plan, notes, camera calibration and tag map. The scan files stay here.' : 'The report includes {count} tape checks, the plan, notes, camera calibration and tag map. The scan files stay here.',{count:checks})}</p>
        {field && revision !== h.revision && <p className="callout mt-2">{msg("The field setup differs from the original plan. Review the changes on the computer.")}</p>}
        <p className="hint mt-2">{sessionFileName(name, 'report')}</p>
        <TransferActions key={revision + checks} session={session} report />
        <p className="transfer-summary mt-2">{msg("On the computer, select")} <b>{msg("Import session")}</b>. {msg('The report opens for review. The original plan stays separate.')}</p>
        <details className="transfer-again">
          <summary>{msg("Send a new plan without checks")}</summary>
          {plan}
        </details>
      </> : plan}
    </Section>
  )
}
