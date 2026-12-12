import { useCallback, useEffect, useRef, useState } from 'react'
import { parseSession, type SessionThing } from '../lib/session'
import { FolderOpen } from './icons'
import { Mitre } from './Mitre'
import { locale, t } from '../i18n'

type FileLaunch = {
  targetURL?: string
  files?: readonly { kind: string; getFile?: () => Promise<File> }[]
}
type DesktopWindow = Window & {
  launchQueue?: { setConsumer: (consumer: (launch: FileLaunch) => void) => void }
}

const oneFile = 'Open one Retwin plan, report or backup at a time.'
const unreadable = 'Could not read this file. Choose Import session and select a local copy.'

export function sessionImportError(message: string) {
  const unsafe = 'This file is not a retwin session that can be opened safely.'
  if (!message.startsWith(unsafe)) return t(message)
  const detail = message.slice(unsafe.length).trim()
  return t(unsafe) + ' ' + t(detail)
}

/** The picker also accepts older exports named simply .json. Never claim
 * unrelated JSON documents as an installed application file association. */
export async function readSessionFile(file: File, direct = false) {
  if (direct && !/\.retwin(?: \(\d+\))?(?:\.json)?$/i.test(file.name))
    throw Error('Drop a .retwin.json file here. For a 3D scan, start a new layout.')
  if (!file.size) throw Error('This file is empty. Export another copy from the original device.')
  if (file.size > 32 * 1024 * 1024) throw Error('This session exceeds 32 MiB. Try a smaller export.')
  let text: string
  try { text = await file.text() }
  catch { throw Error(unreadable) }
  return parseSession(text)
}

export async function readLaunch(launch: FileLaunch, home: string) {
  if (!launch.files?.length) return
  if (launch.targetURL && new URL(launch.targetURL, home).href !== home) return
  const [handle] = launch.files
  if (launch.files.length !== 1 || handle.kind !== 'file' || !handle.getFile) throw Error(oneFile)
  let file: File
  try { file = await handle.getFile() }
  catch { throw Error(unreadable) }
  return readSessionFile(file, true)
}

/** Only mounted on Home. Setup has its own importer for mesh files. */
export function DesktopOpen({ onImport, ready = true, secondary = false }: {
  onImport: (session: SessionThing) => Promise<void>
  ready?: boolean
  secondary?: boolean
}) {
  const picker = useRef<HTMLInputElement>(null)
  const importer = useRef(onImport)
  importer.current = onImport
  const active = useRef(false)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState('')
  const open = useCallback(async (read: () => Promise<SessionThing | undefined>) => {
    if (!active.current || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const session = await read()
      if (active.current && session) await importer.current(session)
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : unreadable)
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    let mounted = true
    active.current = ready
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = ready ? 'copy' : 'none'
      setDrag(ready)
    }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDrag(false) }
    const drop = (e: DragEvent) => {
      const files = e.dataTransfer?.files
      if (!files?.length) return
      e.preventDefault()
      setDrag(false)
      if (files.length !== 1) { setError(oneFile); return }
      const file = files[0]
      void open(() => readSessionFile(file, true))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    // Wait for the local project list before consuming a file, so replacement
    // checks see the existing sessions. StrictMode may remount on startup.
    const queue = (window as DesktopWindow).launchQueue
    queueMicrotask(() => {
      if (!ready || !mounted || !queue?.setConsumer) return
      const home = new URL('./', window.location.href).href
      try {
        queue.setConsumer(launch => {
          if (mounted && launch.files?.length) void open(() => readLaunch(launch, home))
        })
      } catch {
        setError('This browser could not open the desktop file. Use Import session.')
      }
    })
    return () => {
      mounted = active.current = false
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [ready, open])
  const action = {
    disabled: !ready || busy,
    onClick: () => picker.current?.click(),
    title: t('Choose a file or drop a .retwin.json file on Home'),
  }
  const label = <><FolderOpen size={18} /> {busy ? t('Opening session…') : t('Import session')}</>
  return <>
    {secondary ? <Mitre secondary {...action}>{label}</Mitre>
      : <button type="button" className="import-action" {...action}>{label}</button>}
    <input ref={picker} hidden type="file" accept=".json,.retwin,application/json,application/vnd.retwin+json" onChange={e => {
      const file = e.currentTarget.files?.[0]
      e.currentTarget.value = ''
      if (file) void open(() => readSessionFile(file))
    }} />
    {drag && <p role="status" className="callout basis-full" data-tone="info">{t('Drop one Retwin plan, report or backup.')}</p>}
    {error && <p role="alert" className="callout basis-full" data-tone="bad">{sessionImportError(error)}</p>}
  </>
}

/** Reports can be the last opened item even if their original plan never
 * existed here. Keep all other local work independently reachable. */
export function projectGroups(sessions: SessionThing[]) {
  const layouts: SessionThing[] = [], reports: SessionThing[] = []
  for (const s of sessions) {
    if (s.attributes.handoff?.kind === 'report') reports.push(s)
    else layouts.push(s)
  }
  return [{ label: 'Layouts', items: layouts }, { label: 'Read-only reports', items: reports }]
    .filter(g => g.items.length)
}

export function RecentProjects({ sessions, onOpen }: {
  sessions: SessionThing[]
  onOpen: (session: SessionThing) => void
}) {
  if (!sessions.length) return null
  return <select className="field-input mt-3 max-w-sm" aria-label={t('Open a local project')} value="" onChange={e => {
    const chosen = sessions.find(s => s.thingId === e.target.value)
    if (chosen) onOpen(chosen)
  }}>
    <option value="" disabled>{t('Local projects ({count})', {count: sessions.length})}</option>
    {projectGroups(sessions).map(group => <optgroup key={group.label} label={t(group.label)}>
      {group.items.map(s => {
        const h = s.attributes.handoff
        const when = h?.kind === 'report' ? h.reportedAt : s.attributes.updatedAt
        return <option key={s.thingId} value={s.thingId}>
          {s.attributes.name || t('Untitled layout')} · {new Date(when).toLocaleString(locale())} · {s.thingId.slice(-6)}
        </option>
      })}
    </optgroup>)}
  </select>
}
