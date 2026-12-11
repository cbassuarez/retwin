import { Add, Reset, TrashCan } from '../icons'
import { useState } from 'react'
import { grade, lineLength, profileLines } from '../../lib/layout'
import { v3, type Vec3 } from '../../lib/linalg'
import { laneSideWords, stockById, type LaneSide } from '../../lib/tape'
import { LaneSidePicker, TapeSwatch } from '../TapeStock'
import { uid } from '../../lib/session'
import { fromM, toM, type AppCtx } from '../ctx'
import { Badge, Disclosure, Button, Field, fmtLen, Lamp, NumberInput, Section, Segmented } from '../ui'

const SOURCE_LABEL = { 'twin-section': 'Twin', manual: 'Manual', profile: 'Check' } as const

export function LinesPanel({ ctx }: { ctx: AppCtx }) {
  const { session, status, units, patch, profile } = ctx
  const lines = session.features.layout.properties.lines
  const tol = session.features.key.properties.tolerance
  const trust = session.features.checks.properties.trust
  const floorY = -session.features.site.properties.floorToCenter
  // Metres, so a units switch converts the draft instead of reinterpreting its numbers.
  const [draft, setDraft] = useState({ x1: -0.6096, z1: 0.6096, x2: 0.6096, z2: 0.6096 })
  const [open, setOpen] = useState<string | null>(null)
  const site = session.features.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const tapeW = site.measuredTapeWidth ?? site.tapeWidth ?? stock.width
  const isClosed = (pts: Vec3[]) => pts.length > 2 && v3.norm(v3.sub(pts[0], pts[pts.length - 1])) < 1e-6
  const setSide = (id: string, side: LaneSide) =>
    patch((d) => {
      const l = d.features.layout.properties.lines.find((x) => x.id === id)
      if (l) l.lane = { ...(l.lane ?? {}), side }
    })

  const addFloorLine = () => {
    const a: Vec3 = [draft.x1, floorY, draft.z1]
    const b: Vec3 = [draft.x2, floorY, draft.z2]
    if (lineLength([a, b]) < 0.01) return
    // No length in the label: it would be stuck in the units of the day. The list shows the length.
    const n = lines.filter((l) => l.source === 'manual' && l.plane === 'floor').length + 1
    patch((d) => d.features.layout.properties.lines.push({ id: uid('l'), label: `Floor line ${n}`, plane: 'floor', pts: [a, b], source: 'manual' }))
  }

  return (
    <>
      <Section title="Tape lines" aside={`${lines.length} lines`}>
        <div className="mb-3 flex items-center gap-2.5 text-[12.5px] text-[var(--text-2)]">
          <TapeSwatch stock={stock} />
          <span className="min-w-0 flex-1">
            Each tape line is <span className="num">{fmtLen(tapeW, units, units === 'in' ? 3 : 1)} {units}</span> wide, the width of {stock.name.toLowerCase()}. To change the tape, go to step 1, Key.
          </span>
        </div>
        {lines.length === 0 && <p className="hint">No lines. Align a twin and cut a floor section, or add a line below.</p>}
        <ul>
          {lines.map((l) => {
            const st = status?.lines[l.id]
            const g = st && Number.isFinite(st.max) ? grade(st.max, tol) : null
            const side: LaneSide = l.lane?.side ?? 'center'
            const expanded = open === l.id
            return (
              <li key={l.id} className="border-t border-[var(--border)] py-2 first:border-t-0">
              <div className="flex items-center gap-2.5">
                <Lamp state={g ?? 'off'} label={g ? (g === 'ok' ? 'Green, in tolerance' : g === 'warn' ? 'Yellow, near the limit' : 'Red, outside tolerance') : 'Not in view'} />
                <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : l.id)} title="Choose the tape side for this line">
                  <span className="block truncate text-[13px]">{l.label}</span>
                  <span className="block text-[12px] text-[var(--text-3)]">
                    {l.plane === 'wall' ? 'Wall' : 'Floor'} · <span className="num">{fmtLen(lineLength(l.pts), units, 1)}</span> {units}
                    {st?.visible ? <> · largest <span className="num">±{fmtLen(st.max, units)}</span></> : ' · not in view'}
                    {st?.trueErr !== undefined ? <> · true error <span className="num">{fmtLen(st.trueErr, units)}</span></> : null}
                    {' · '}{side === 'center' ? 'tape centred' : `tape ${side}`}
                  </span>
                </button>
                <Badge tone="neutral">{SOURCE_LABEL[l.source]}</Badge>
                <Button size="sm" variant="ghost" ariaLabel={`Delete ${l.label}`} onClick={() => patch((d) => (d.features.layout.properties.lines = d.features.layout.properties.lines.filter((x) => x.id !== l.id)))}>
                  <TrashCan />
                </Button>
              </div>
              {expanded && (
                <div className="mt-2 space-y-1.5 pl-5">
                  <LaneSidePicker value={side} onChange={(v) => setSide(l.id, v)} closed={isClosed(l.pts)} hasTowards={!!l.lane?.towards} />
                  <p className="hint">{side === 'center' ? 'If you centre tape on a line by eye, the error increases by 1–2 mm on each side. Select a side. Then put the tape edge on the solid line.' : `Put the tape edge on the solid line, with the tape ${laneSideWords(side)}. The dashed line shows where the other edge goes.`}</p>
                </div>
              )}
              </li>
            )
          })}
        </ul>
        <div className="mt-2">
          <Button size="sm" onClick={() => patch((d) => { const have = new Set(d.features.layout.properties.lines.map((x) => x.id)); for (const l of profileLines(profile)) if (!have.has(l.id)) d.features.layout.properties.lines.push(l) })}>
            <Reset /> Restore check lines
          </Button>
        </div>
      </Section>

      <Disclosure title="Tolerance" aside="Limits for the 95% error">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Green up to" unit={units}>
            <NumberInput ariaLabel="Green tolerance" value={fromM(tol.green, units)} step={units === 'in' ? 0.0625 : 0.5} onChange={(v) => patch((d) => (d.features.key.properties.tolerance.green = Math.max(0.0002, toM(v, units))))} />
          </Field>
          <Field label="Yellow up to" unit={units}>
            <NumberInput ariaLabel="Yellow tolerance" value={fromM(tol.yellow, units)} step={units === 'in' ? 0.0625 : 0.5} onChange={(v) => patch((d) => (d.features.key.properties.tolerance.yellow = Math.max(d.features.key.properties.tolerance.green, toM(v, units))))} />
          </Field>
        </div>
        <div className="ryg mt-3" aria-hidden />
        <div className="num mt-1 flex justify-between text-[11px] text-[var(--text-3)]">
          <span>0</span>
          <span>{fmtLen(tol.green, units)}</span>
          <span>{fmtLen(tol.yellow, units)} {units}</span>
        </div>
        <p className="hint mt-2">
          The colour of each point on a tape line shows its 95% error. This includes the alignment, focal length and key shape errors.
          The app multiplies it by the error scale from your tape checks (now ×{trust.toFixed(2)}). Pale points are outside tolerance.
          Tape them from nearer, or put floor tags near them.
        </p>
      </Disclosure>

      <Disclosure title="Add a floor line" aside="Key axes">
        <div className="grid grid-cols-4 gap-1.5">
          {([['x1', 'Start x'], ['z1', 'Start z'], ['x2', 'End x'], ['z2', 'End z']] as const).map(([k, label]) => (
            <Field key={k} label={label}>
              <NumberInput ariaLabel={label} value={fromM(draft[k], units)} digits={units === 'in' ? 3 : 1} step={units === 'in' ? 1 : 10} onChange={(v) => setDraft((s) => ({ ...s, [k]: toM(v, units) }))} />
            </Field>
          ))}
        </div>
        <p className="hint mt-1">x is the distance to the right of the key centre. z is the distance from the wall into the room. Values are in {units}.</p>
        <div className="mt-2">
          <Button size="sm" onClick={addFloorLine}><Add /> Add line</Button>
        </div>
      </Disclosure>

      <Disclosure title="Units">
        <Segmented<'in' | 'mm'>
          ariaLabel="Units"
          value={units}
          onChange={(u) => patch((d) => (d.attributes.units = u))}
          options={[{ value: 'in', label: 'Inches' }, { value: 'mm', label: 'Millimetres' }]}
        />
      </Disclosure>
    </>
  )
}
