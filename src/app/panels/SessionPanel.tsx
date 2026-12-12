import { readSessionFile } from '../DesktopOpen'
import { DocumentAdd, Download, FolderOpen, TrashCan } from '../icons'
import { useEffect, useRef, useState } from 'react'
import { profilesFor } from '../../lib/profiles'
import { PhoneTransfer } from '../PhoneTransfer'
import { downloadFile, sessionFileName } from '../../lib/transfer'
import { needsExport, serializeSession, storageEstimate, type SessionThing } from '../../lib/session'
import type { AppCtx } from '../ctx'
import { Badge, Button, Field, Lamp, Section } from '../ui'

export function SessionPanel({
  ctx,
  sessions,
  persistent,
  saveError,
  onOpen,
  onNew,
  onDelete,
  onImport,
}: {
  ctx: AppCtx
  sessions: SessionThing[]
  persistent: boolean
  saveError: string | null
  onOpen: (s: SessionThing) => void
  onNew: (profileId: string) => void
  onDelete: (s: SessionThing) => void
  onImport: (s: SessionThing) => Promise<void>
}) {
  const { session, patch } = ctx
  const fileRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  useEffect(() => { void storageEstimate().then(setUsage) }, [sessions])
  const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`)
  const remind = needsExport(session, persistent)

  const [requested, setRequested] = useState<SessionThing>()
  const [backupError, setBackupError] = useState(false)
  const exportJson = () => {
    try {
      const file = new File([serializeSession(session)], sessionFileName(session.attributes.name), { type: 'application/json' })
      downloadFile(file)
      setBackupError(false)
      setRequested(session)
    } catch {
      setRequested(undefined)
      setBackupError(true)
    }
  }

  return (
    <>
      {saveError && <div className="callout m-4" role="alert" data-tone="bad">{saveError}</div>}
      <PhoneTransfer unsaved={!!saveError} key={session.thingId} session={session} />
      <Section title="Local session" aside={saveError ? <Badge tone="bad">Save failed</Badge> : persistent ? <Badge tone="ok">Stored on device</Badge> : <Badge tone="warn">Temporary storage</Badge>}>
        <div className="space-y-3">
          {remind && !saveError && (
            <div className="callout">
              Export a backup of your changes. This browser can delete local data.
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={remind ? 'primary' : 'default'} onClick={exportJson}><Download /> Export</Button>
            <Button size="sm" onClick={() => fileRef.current?.click()}><FolderOpen /> Import</Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.retwin,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (!f) return
                try {
                  const t = await readSessionFile(f)
                  setImportError(null)
                  await onImport(t)
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </div>
          {requested === session && <div className="callout" role="status">
            Check the downloaded file before deleting local work. Keep the scan files separately.
            <Button size="sm" onClick={() => {
              patch(d => { d.attributes.exportedAt = new Date().toISOString() })
              setRequested(undefined)
            }}>I verified this backup</Button>
          </div>}
          {backupError && <div className="callout" data-tone="bad" role="alert">The export failed. Check the download settings and try again.</div>}
          {importError && <div className="callout" role="alert">{importError}</div>}
          <p className="hint">
            Select Export to keep the checks, camera calibration and tag map. Keep a separate copy of your scan files.
          </p>
          <Field label="Name">
            <input className="field-input" value={session.attributes.name} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.name = v)) }} />
          </Field>
          <Field label="Notes">
            <textarea className="field-input min-h-[64px] resize-y" value={session.attributes.notes} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.notes = v)) }} />
          </Field>
          <div className="num text-[11px] leading-4 text-[var(--text-3)]">
            <div>{session.thingId}</div>
            <div>Updated {new Date(session.attributes.updatedAt).toLocaleString()}</div>
            {session.attributes.exportedAt && <div>Last backup action {new Date(session.attributes.exportedAt).toLocaleString()}</div>}
            {usage && <div>Storage {mb(usage.usage)} of {mb(usage.quota)} used</div>}
          </div>
        </div>
      </Section>

      <Section title="New session">
        <Button block onClick={()=>{location.hash='start'}}>Start a guided layout</Button>
        <details className="mt-3"><summary className="cursor-pointer text-[13px]">Advanced settings</summary>
        <div className="space-y-1.5">
          {profilesFor(ctx.units).map((p) => (
            <button key={p.id} type="button" className="option" onClick={() => onNew(p.id)}>
              <span className="flex items-center gap-2 text-[13px] font-medium"><DocumentAdd size={14} /> {p.name}</span>
              <span className="hint mt-0.5 block">{p.blurb}</span>
            </button>
          ))}
        </div>
        </details>
      </Section>

      <Section title="Saved sessions" aside={`${sessions.length}`}>
        <ul>
          {sessions.map((s) => (
            <li key={s.thingId} className="flex items-center gap-2.5 border-t border-[var(--border)] py-2 first:border-t-0">
              <Lamp state={s.thingId === session.thingId ? 'info' : 'off'} label={s.thingId === session.thingId ? 'Open' : undefined} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(s)} disabled={s.thingId === session.thingId}>
                <span className="flex items-center gap-2"><span className="truncate text-[13px]">{s.attributes.name}</span>{s.thingId === session.thingId && <Badge tone="info">Open</Badge>}</span>
                <span className="block text-[12px] text-[var(--text-3)]">{new Date(s.attributes.updatedAt).toLocaleString()} · {s.features.layout.properties.lines.length} lines · {s.features.checks.properties.entries.length} checks</span>
              </button>
              {s.thingId !== session.thingId && (
                <Button size="sm" variant="ghost" ariaLabel={`Delete ${s.attributes.name}`} onClick={() => { if (confirm(`Delete "${s.attributes.name}" and its scans? You cannot undo this.`)) onDelete(s) }}>
                  <TrashCan />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
