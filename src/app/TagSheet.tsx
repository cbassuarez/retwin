// Printable tag sheet: one tag per page at exact size, with a check bar to verify print scale.
// It is a full page, not a top-layer <dialog>: print CSS must paginate it like a normal page. So it
// is a modal by hand: the app behind is inert, focus starts on the title and goes back on close.
import { t as msg, displayMeasure } from '../i18n'
import { Close, Printer } from './icons'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TagPlacement } from '../lib/scene'
import { floorPrintIds, tagSvg } from '../lib/tags'
import { measure, regionalUnits } from '../lib/units'
import { Button } from './ui'
import '../styles/sheetMotion.css'

export function TagSheet({ tags, units = regionalUnits(), onClose }: { tags: TagPlacement[]; units?: 'in' | 'mm'; onClose: () => void }) {
  const measured = +((tags[0]?.size ?? .15) * 1000).toFixed(2)
  const presets = [100, 120, 150, 180]
  if (measured >= 50 && measured <= 180 && !presets.includes(measured)) presets.push(measured)
  const [sizeMm, setSizeMm] = useState(() => presets.includes(measured) ? measured : 150)
  const [extra, setExtra] = useState(4)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const root = document.getElementById('root')
    const opener = document.activeElement as HTMLElement | null
    if (root) root.inert = true
    titleRef.current?.focus()
    // preventDefault: this Escape must not also reach the step dialog that reopens under the sheet.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', k)
    return () => {
      window.removeEventListener('keydown', k)
      if (root) root.inert = false
      if (opener?.isConnected) opener.focus()
    }
  }, [onClose])
  const ids = [...new Set([...tags.map(t => t.id), ...floorPrintIds(extra)])]
  return createPortal(
    <div className="print-sheet fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]" role="dialog" aria-modal="true" aria-labelledby="tags-title">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-[var(--border)] bg-white px-4 py-2">
        <h2 id="tags-title" ref={titleRef} tabIndex={-1} className="text-[14px] font-semibold outline-none">{msg("Print tags")}</h2>
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-2)]">
          {msg("Size")}
          <select className="field-input w-auto" value={sizeMm} onChange={(e) => setSizeMm(Number(e.currentTarget.value))}>
            {presets.sort((a,b) => a-b).map((s) => <option key={s} value={s}>{displayMeasure(measure(s / 1000, units))}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-2)]">
          {msg("Floor tags")}
          <select className="field-input w-auto" value={extra} onChange={(e) => setExtra(Number(e.currentTarget.value))}>
            {[0, 2, 4, 6, 8].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <Button variant="primary" onClick={() => window.print()}><Printer /> {msg("Print")}</Button>
        <Button variant="ghost" onClick={onClose} ariaLabel={msg("Close")}><Close /></Button>
      </div>
      <div className="no-print mx-auto max-w-3xl px-4 pt-4 text-[13px] leading-[19px] text-[var(--text-2)]">
        {tags.some(t => Math.abs(t.size * 1000 - sizeMm) > .01) && <p role="alert" className="callout" data-tone="warn">
          {msg('This sheet prints {size} tags. The plan uses a different size. Enter the measured size in the plan before aligning.', {size:displayMeasure(measure(sizeMm / 1000, units))})}
        </p>}
        <ul className="guide-list">
          <li>{msg("Print at 100% scale on matte paper. Do not use \"fit to page\".")}</li>
          <li>{msg("Measure the black square with a ruler. Enter that size in Review or Advanced settings.")}</li>
          {sizeMm > 168 && <li>{msg('Mount on white backing. Leave at least {margin} of plain white around the black square.', {margin:displayMeasure(measure(Math.ceil(sizeMm / 8) / 1000, units))})}</li>}
          <li>{msg("Keep the tags flat. A tag that is not flat gives an incorrect alignment.")}</li>
          <li>{msg("For floor placement, spread four or more different tags on the floor. Keep them visible together. For a wall setup, use the positions in its instructions.")}</li>
        </ul>
      </div>
      <div className="tag-list mx-auto flex max-w-3xl flex-col items-center gap-6 p-4">
        {ids.map((id) => (
          <div key={id} className="tag-page rounded bg-white p-2 shadow-sm" dangerouslySetInnerHTML={{ __html: tagSvg(id, sizeMm, {
            units,
            label: msg('retwin tag {id} · {size} · top ↑', { id, size: displayMeasure(measure(sizeMm / 1000, units)) }),
            checkLabel: size => msg('Check bar · {size}. Measure the black square before use.', { size: displayMeasure(size) }),
          }) }} />
        ))}
      </div>
    </div>,
    document.body,
  )
}
