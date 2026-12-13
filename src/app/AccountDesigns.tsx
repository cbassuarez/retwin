import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, CloudUpload, Download, RefreshCw, Trash2 } from 'lucide-react'
import { locale, t } from '../i18n'
import { portableDesign } from '../lib/accountPlan'
import { parseSession, type SessionThing } from '../lib/session'
import { downloadFile, sessionFileName } from '../lib/transfer'
import { Button } from './ui'
import '../styles/accountDesigns.css'

type Design = { id: string; name: string; updatedAt: number; lines: number }
type Action = 'load' | 'save' | 'open' | 'download' | 'delete'
type Props = {
  current?: SessionThing
  onOpen: (session: SessionThing) => Promise<void>
  request: (path: string, init?: RequestInit) => Promise<Response>
  /** Without Pro: open and delete saved designs, no new copies. */
  readOnly?: boolean
}

const full = () => t('You have 100 saved designs. Delete a copy to make room.')
const tooLarge = () => t('This layout exceeds the 512 KiB limit. Try fewer tape lines.')
const invalid = () => t('Check the layout and resolve any failed checks before saving.')
const resource = (id: string) => '/designs/' + encodeURIComponent(id)

// The planner can default to the imported scan's filename. Keep that local.
function proposedName(session: SessionThing) {
  const name = session.attributes.name.trim()
  return name && !session.features.twin.properties.scans.some(scan => scan.name.trim() === name)
    ? name.slice(0, 120) : t('Untitled layout')
}

export function AccountDesigns({ current, onOpen, request, readOnly }: Props) {
  const [designs, setDesigns] = useState<Design[]>()
  const [title, setTitle] = useState<{ id: string; value: string }>()
  const [confirming, setConfirming] = useState<string>()
  const [busy, setBusy] = useState<Action>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const pending = useRef<AbortController>()
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' })
  const layout = current?.features.layout.properties.lines.length && current.attributes.handoff?.kind !== 'report' ? current : undefined
  const name = layout ? (title?.id === layout.thingId ? title.value : proposedName(layout)) : ''

  // Only one operation at a time. Changing accounts or closing the dialog must
  // also cancel any pending body read before it can open or download a design.
  const run = useCallback(async (
    action: Action,
    task: (signal: AbortSignal) => Promise<void>,
  ) => {
    if (pending.current) return
    const controller = pending.current = new AbortController()
    setBusy(action)
    setMessage('')
    setError('')
    setConfirming(undefined)
    try {
      await task(controller.signal)
    } catch (cause) {
      if (controller.signal.aborted) return
      const status = cause instanceof Response ? cause.status : 0
      if (status === 401 || status === 403) {
        setDesigns(undefined)
        setError(t('Sign in again with a paid account to access your designs.'))
      } else if (status === 413) setError(tooLarge())
      else if (status === 409) setError(full())
      else if (status === 400) setError(invalid())
      else if (status === 404) setError(t('This copy is no longer available. Refresh your designs.'))
      else if (action === 'open') setError(t('Could not open this design. Try downloading a copy.'))
      else if (action === 'download') setError(t('The download failed. Check the browser settings.'))
      else setError(t('Could not update saved designs. Check your connection and refresh.'))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined
        setBusy(undefined)
      }
    }
  }, [])

  const refresh = useCallback(() => run('load', async signal => {
    const response = await request('/designs', { signal })
    if (!response.ok) throw response
    const data = await response.json()
    if (!Array.isArray(data.designs)) throw Error()
    if (!signal.aborted) setDesigns(data.designs)
  }), [request, run])

  useEffect(() => {
    setDesigns(undefined)
    setTitle(undefined)
    void refresh()
    return () => {
      pending.current?.abort()
      pending.current = undefined
    }
  }, [refresh])

  function save() {
    if (!layout || !name.trim()) return
    void run('save', async signal => {
      let body: string
      try {
        body = JSON.stringify(portableDesign({ ...layout, attributes: { ...layout.attributes, name: name.trim() } }))
      } catch { return setError(invalid()) }
      if (new Blob([body]).size > 512 * 1024) return setError(tooLarge())
      const response = await request('/designs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
      })
      if (!response.ok) throw response
      const saved: Design = await response.json()
      if (signal.aborted) return
      setDesigns(list => [saved, ...(list ?? [])])
      setMessage(t('Saved a copy to your account.'))
    })
  }

  function retrieve(id: string, action: 'open' | 'download') {
    void run(action, async signal => {
      const response = await request(resource(id), { signal })
      if (!response.ok) throw response
      const text = await response.text()
      if (signal.aborted) return
      const session = parseSession(text)
      if (session.attributes.handoff?.kind !== 'plan') throw Error()
      if (action === 'download') {
        downloadFile(new File([text], sessionFileName(session.attributes.name, true), { type: 'application/json' }))
      } else {
        await onOpen(session)
      }
    })
  }

  function remove(id: string) {
    if (confirming !== id) return
    void run('delete', async signal => {
      const response = await request(resource(id), { method: 'DELETE', signal })
      if (!response.ok && response.status !== 404) throw response
      if (signal.aborted) return
      setDesigns(list => list?.filter(design => design.id !== id))
      setMessage(t('Deleted the saved copy.'))
    })
  }

  return (
    <section className="design-library" aria-label={t('Saved designs')}>
      <div className="design-heading">
        <h3>{t('Saved designs')}</h3>
        {designs && <span className="num">{designs.length} / 100</span>}
        <Button variant="ghost" disabled={!!busy} onClick={refresh} title={t('Refresh designs')} ariaLabel={t('Refresh designs')}>
          <RefreshCw aria-hidden />
        </Button>
      </div>
      {designs && !readOnly && (designs.length >= 100 ? <p>{full()}</p> : layout ? (
        <form className="design-save" onSubmit={event => { event.preventDefault(); save() }}>
          <label>
            {t('Design name')}
            <input type="text" maxLength={120} value={name} disabled={!!busy}
              onChange={event => setTitle({ id: layout.thingId, value: event.target.value })} />
          </label>
          <Button type="submit" variant="primary" disabled={!!busy || !name.trim()}>
            <CloudUpload aria-hidden />{busy === 'save' ? t('Saving…') : t('Save a copy')}
          </Button>
          <p>{t('This saves the named layout to your account. Scan files and notes stay on this device.')}</p>
        </form>
      ) : <p>{t('Open a layout with tape lines, then return here to save a copy.')}</p>)}
      <p role="status" className={busy && designs ? 'sr-only' : undefined}>
        {busy === 'delete' ? t('Deleting…') : busy === 'save' ? t('Saving…') : busy ? t('Loading…') : message}
      </p>
      <p role="alert">{error}</p>
      {designs?.length === 0 && <p className="design-empty">{t('No saved designs yet.')}</p>}
      {!!designs?.length && <ul>
        {designs.map(design => {
          const { id, name, updatedAt, lines } = design
          const time = new Date(updatedAt * 1000)
          const download = t('Download {name}', { name })
          const removeLabel = t('Delete {name}', { name })
          return <li key={id}>
            <div className="design-row">
              <Button variant="ghost" disabled={!!busy} onClick={() => retrieve(id, 'open')} title={t('Open')}>
                <span>
                  <bdi>{name}</bdi>
                  <span className="design-detail">
                    <time dateTime={time.toISOString()}>{date.format(time)}</time>
                    <span>{lines === 1 ? t('{count} tape line', { count: lines }) : t('{count} tape lines', { count: lines })}</span>
                  </span>
                </span>
                <span className="design-open">{t('Open')}<ChevronRight aria-hidden /></span>
              </Button>
              <Button variant="ghost" disabled={!!busy} ariaLabel={download} title={download} onClick={() => retrieve(id, 'download')}>
                <Download aria-hidden />
              </Button>
              <Button variant="ghost" disabled={!!busy} ariaLabel={removeLabel} title={removeLabel} pressed={confirming === id}
                onClick={() => setConfirming(confirming === id ? undefined : id)}>
                <Trash2 aria-hidden />
              </Button>
            </div>
            {confirming === id && <div className="design-confirm">
              <p role="alert">{t('Delete “{name}” from your account? Copies on your devices will remain.', { name })}</p>
              <Button onClick={() => setConfirming(undefined)}>{t('Cancel')}</Button>
              <Button variant="ghost" onClick={() => remove(id)}>{t('Delete copy')}</Button>
            </div>}
          </li>
        })}
      </ul>}
    </section>
  )
}
