import { Download, FilePlus2, FolderOpen, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PROFILES } from '../../lib/profiles'
import { needsExport, parseSession, serializeSession, storageEstimate, type SessionThing } from '../../lib/session'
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
  onImport: (s: SessionThing) => void
}) {
  const { session, patch } = ctx
  const fileRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  useEffect(() => { void storageEstimate().then(setUsage) }, [sessions])
  const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`)
  const remind = needsExport(session, persistent)

  const exportJson = () => {
    // The Thing only: meshes and photos stay local and are referenced by blob id.
    const blob = new Blob([serializeSession(session)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${session.attributes.name.replace(/[^\w.-]+/g, '_')}.retwin.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    patch((d) => (d.attributes.exportedAt = new Date().toISOString()))
  }

  return (
    <>
      <Section title="Session" aside={persistent ? <Badge tone="ok">Saved, persistent</Badge> : <Badge tone="warn">Saved, may be evicted</Badge>}>
        <div className="space-y-3">
          {saveError && <div className="callout" data-tone="bad">{saveError}</div>}
          {remind && !saveError && (
            <div className="callout" data-tone="warn">
              This browser may clear saved data, and this session has changes since its last export. Export it after each work session.
              On iPhone, adding retwin to the Home Screen keeps data longer.
            </div>
          )}
          <Field label="Name">
            <input className="field-input" value={session.attributes.name} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.name = v)) }} />
          </Field>
          <Field label="Notes">
            <textarea className="field-input min-h-[64px] resize-y" value={session.attributes.notes} onChange={(e) => { const v = e.currentTarget.value; patch((d) => (d.attributes.notes = v)) }} />
          </Field>
          <div className="num text-[11px] leading-4 text-[var(--text-3)]">
            <div>{session.thingId}</div>
            <div>Updated {new Date(session.attributes.updatedAt).toLocaleString()}</div>
            {session.attributes.exportedAt && <div>Exported {new Date(session.attributes.exportedAt).toLocaleString()}</div>}
            {usage && <div>Storage {mb(usage.usage)} of {mb(usage.quota)} used</div>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={remind ? 'primary' : 'default'} onClick={exportJson}><Download /> Export</Button>
            <Button size="sm" onClick={() => fileRef.current?.click()}><FolderOpen /> Import</Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (!f) return
                try {
                  const t = parseSession(await f.text())
                  setImportError(null)
                  onImport(t)
                } catch (err) {
                  setImportError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </div>
          {importError && <div className="callout">{importError}</div>}
          <p className="hint">
            Sessions are stored as Eclipse Ditto Things (thingId, attributes, features) so they can sync to a Ditto server later without
            conversion. Exports carry the key, tag map, camera, checks and lines. Scans never leave this browser.
          </p>
        </div>
      </Section>

      <Section title="New session">
        <div className="space-y-1.5">
          {PROFILES.map((p) => (
            <button key={p.id} type="button" className="option" onClick={() => onNew(p.id)}>
              <span className="flex items-center gap-2 text-[13px] font-medium"><FilePlus2 size={14} /> {p.name}</span>
              <span className="hint mt-0.5 block">{p.blurb}</span>
            </button>
          ))}
        </div>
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
                <Button size="sm" variant="ghost" ariaLabel={`Delete ${s.attributes.name}`} onClick={() => { if (confirm(`Delete "${s.attributes.name}" and its stored scans? This cannot be undone.`)) onDelete(s) }}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
