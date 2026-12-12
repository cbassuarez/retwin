import { displayMeasure, formatNumber, locale, t } from '../../i18n'
import { measure } from '../../lib/units'
import { readSessionFile, sessionImportError } from '../DesktopOpen'
import { DocumentAdd, Download, FolderOpen, TrashCan } from '../icons'
import { useEffect, useRef, useState } from 'react'
import { profilesFor } from '../../lib/profiles'
import { PhoneTransfer } from '../PhoneTransfer'
import { downloadFile, sessionFileName } from '../../lib/transfer'
import { replaceLayoutStock, needsExport, serializeSession, storageEstimate, type SessionThing } from '../../lib/session'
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
  const mb = (b: number) => (b >= 1e9 ? `${formatNumber(b / 1e9, 1)} GB` : `${formatNumber(Math.max(0.1, b / 1e6), b < 1e7 ? 1 : 0)} MB`)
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
      {saveError && <div className="callout m-4" role="alert" data-tone="bad">{t(saveError)}</div>}
      <PhoneTransfer onStock={stock=>patch(d=>replaceLayoutStock(d,stock))} unsaved={!!saveError} key={session.thingId} session={session} />
      <Section title={t('Local session')} aside={saveError ? <Badge tone="bad">{t('Save failed')}</Badge> : persistent ? <Badge tone="ok">{t('Stored on device')}</Badge> : <Badge tone="warn">{t('Temporary storage')}</Badge>}>
        <div className="space-y-3">
          {remind && !saveError && (
            <div className="callout">
              {t('Export a backup of your changes. This browser can delete local data.')}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={remind ? 'primary' : 'default'} onClick={exportJson}><Download /> {t('Export')}</Button>
            <Button size="sm" onClick={() => fileRef.current?.click()}><FolderOpen /> {t('Import')}</Button>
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
                  const opened = await readSessionFile(f)
                  setImportError(null)
                  await onImport(opened)
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </div>
          {requested === session && <div className="callout" role="status">
            {t('Check the downloaded file before deleting local work. Keep the scan files separately.')}
            <Button size="sm" onClick={() => {
              patch(d => { d.attributes.exportedAt = new Date().toISOString() })
              setRequested(undefined)
            }}>{t('I verified this backup')}</Button>
          </div>}
          {backupError && <div className="callout" data-tone="bad" role="alert">{t('The export failed. Check the download settings and try again.')}</div>}
          {importError && <div className="callout" role="alert">{sessionImportError(importError)}</div>}
          <p className="hint">
            {t('Select Export to keep the checks, camera calibration and tag map. Keep a separate copy of your scan files.')}
          </p>
          <Field label={t('Name')}>
            <input className="field-input" value={session.attributes.name} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.name = v)) }} />
          </Field>
          <Field label={t('Notes')}>
            <textarea className="field-input min-h-[64px] resize-y" value={session.attributes.notes} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.notes = v)) }} />
          </Field>
          <div className="num text-[11px] leading-4 text-[var(--text-3)]">
            <div>{session.thingId}</div>
            <div>{t('Updated {date}', { date: new Date(session.attributes.updatedAt).toLocaleString(locale()) })}</div>
            {session.attributes.exportedAt && <div>{t('Last backup action {date}', { date: new Date(session.attributes.exportedAt).toLocaleString(locale()) })}</div>}
            {usage && <div>{t('Storage {used} of {quota} used', { used: mb(usage.usage), quota: mb(usage.quota) })}</div>}
          </div>
        </div>
      </Section>

      <Section title={t('New session')}>
        <Button block onClick={()=>{location.hash='start'}}>{t('Start a guided layout')}</Button>
        <details className="mt-3"><summary className="cursor-pointer text-[13px]">{t('Advanced settings')}</summary>
        <div className="space-y-1.5">
          {profilesFor(ctx.units).map((p) => (
            <button key={p.id} type="button" className="option" onClick={() => onNew(p.id)}>
              <span className="flex items-center gap-2 text-[13px] font-medium"><DocumentAdd size={14} /> {t(p.name)}</span>
              <span className="hint mt-0.5 block">{p.id === 'tutorial'
                ? t('Practice with a {size} taped square and one printed tag. Check the lines with a tape measure.', { size: displayMeasure(measure(p.scene.shapes[0].size, ctx.units)) })
                : p.id === 'mba-bezel'
                  ? t('Align the cave-side mockup to the {size} bezel. Place the tape outside the circle.', { size: displayMeasure(measure(p.scene.shapes[0].size, ctx.units)) })
                  : t(p.blurb)}</span>
            </button>
          ))}
        </div>
        </details>
      </Section>

      <Section title={t('Saved sessions')} aside={`${sessions.length}`}>
        <ul>
          {sessions.map((s) => (
            <li key={s.thingId} className="flex items-center gap-2.5 border-t border-[var(--border)] py-2 first:border-t-0">
              <Lamp state={s.thingId === session.thingId ? 'info' : 'off'} label={s.thingId === session.thingId ? t('Open') : undefined} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(s)} disabled={s.thingId === session.thingId}>
                <span className="flex items-center gap-2"><span className="truncate text-[13px]">{s.attributes.name}</span>{s.thingId === session.thingId && <Badge tone="info">{t('Open')}</Badge>}</span>
                <span className="block text-[12px] text-[var(--text-3)]">{new Date(s.attributes.updatedAt).toLocaleString(locale())} · {t('{lines} lines · {checks} checks', { lines: s.features.layout.properties.lines.length, checks: s.features.checks.properties.entries.length })}</span>
              </button>
              {s.thingId !== session.thingId && (
                <Button size="sm" variant="ghost" ariaLabel={t('Delete {name}', { name: s.attributes.name })} onClick={() => { if (confirm(t('Delete "{name}" and its scans? You cannot undo this.', { name: s.attributes.name }))) onDelete(s) }}>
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
