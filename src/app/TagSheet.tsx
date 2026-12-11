// Printable tag sheet: one tag per page at exact size, with a check bar to verify print scale.
import { Close, Printer } from './icons'
import { useEffect, useState } from 'react'
import type { TagPlacement } from '../lib/scene'
import { tagSvg } from '../lib/tags'
import { Button } from './ui'

export function TagSheet({ tags, onClose }: { tags: TagPlacement[]; onClose: () => void }) {
  const [sizeMm, setSizeMm] = useState(150)
  const [extra, setExtra] = useState(4)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const ids = [...tags.map((t) => t.id), ...Array.from({ length: extra }, (_, i) => 10 + i)].filter((v, i, a) => a.indexOf(v) === i)
  return (
    <div className="print-sheet fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]" role="dialog" aria-modal="true" aria-label="Print tags">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-[var(--border)] bg-white px-4 py-2">
        <span className="text-[14px] font-semibold">Print tags</span>
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-2)]">
          Size
          <select className="field-input w-auto" value={sizeMm} onChange={(e) => setSizeMm(Number(e.currentTarget.value))}>
            {[100, 120, 150, 180].map((s) => <option key={s} value={s}>{s} mm</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-2)]">
          Floor tags
          <select className="field-input w-auto" value={extra} onChange={(e) => setExtra(Number(e.currentTarget.value))}>
            {[0, 2, 4, 6, 8].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <Button variant="primary" onClick={() => window.print()}><Printer /> Print</Button>
        <Button variant="ghost" onClick={onClose} ariaLabel="Close"><Close /></Button>
      </div>
      <div className="no-print mx-auto max-w-3xl px-4 pt-4 text-[13px] leading-[19px] text-[var(--text-2)]">
        <ul className="guide-list">
          <li>Print at 100% scale on matte paper. Do not use "fit to page".</li>
          <li>Measure the black square with a ruler. If it is not {sizeMm} mm, enter the measured size for that tag.</li>
          <li>Keep the tags flat. A tag that is not flat gives an incorrect alignment.</li>
          <li>Put tags 0 and 1 (the start tags) near the key. Put tags 10 and higher on the floor.</li>
        </ul>
      </div>
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-6 p-4">
        {ids.map((id) => (
          <div key={id} className="tag-page rounded bg-white p-2 shadow-sm" dangerouslySetInnerHTML={{ __html: tagSvg(id, sizeMm) }} />
        ))}
      </div>
    </div>
  )
}
