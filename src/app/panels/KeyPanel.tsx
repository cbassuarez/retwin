import { resetStartTags, setFloor, setStock } from '../../lib/session'
import { TagCenterEditor } from './TagCenterEditor'
import { Printer, Reset } from '../icons'
import { useMemo, useState, type ReactNode } from 'react'
import type { EdgeRef, TapeShape } from '../../lib/scene'
import { intrinsicsFromHfov } from '../../lib/camera'
import { recommendKey, stockById, type KeySituation, type TapeStock } from '../../lib/tape'
import { formatTape, measure, unitValue, type Units } from '../../lib/units'
import { EdgeVerdict, KeyAdvice, KeyEdgePicker, TapeControls, TapeDisplay } from '../TapeStock'

import { fromM, toM, type AppCtx } from '../ctx'
import { Badge, Button, Disclosure, Field, fmtLen, NumberInput, Readout, Section, Segmented } from '../ui'

const EDGE_HINT: Record<EdgeRef, string> = {
  inner: 'The tape is outside the shape. The inner edge of the tape is on the design size.',
  center: 'The tape is centred on the design line. This is difficult to do by eye.',
  outer: 'The tape is inside the shape. The outer edge of the tape is on the design size.',
}

function Ask({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="lbl mb-1">{label}</div>
      {children}
      {hint && <p className="hint mt-1">{hint}</p>}
    </div>
  )
}

export function KeyPanel({ ctx }: { ctx: AppCtx }) {
  const { session, status, units, patch, profile } = ctx
  const scene = session.features.key.properties.scene
  const tags = session.features.tagMap.properties.tags
  const cam = session.features.camera.properties
  const site = session.features.site.properties
  const tagSize = scene.tags[0]?.size ?? 0.15
  // Keep typed precision in the entered unit. A display change alone cannot
  // apply a rounded size and invalidate the tag survey.
  const [tagDraft, setTagDraft] = useState<{ raw: string; units: Units }>()
  const draftSize = tagDraft ? toM(Number(tagDraft.raw), tagDraft.units) : tagSize
  const tagWidth = tagDraft?.units === units ? tagDraft.raw : tagDraft?.raw === '' ? '' : unitValue(draftSize, units)
  const canResize = tagDraft && draftSize > 0 && draftSize < 1 && Number(tagDraft.raw) !== unitValue(tagSize, tagDraft.units)
  const stock = stockById(site.tapeStockId, site.customStock)
  const tapeW = site.measuredTapeWidth ?? site.tapeWidth ?? stock.width
  const keyShape = scene.shapes.find((x) => x.key) ?? scene.shapes[0]
  // The keying decision, from a few plain questions. Starts from what the profile already says.
  const [sit, setSit] = useState<KeySituation>(() => ({
    sharedFeature: keyShape?.style === 'exact',
    featureVisible: true,
    keepClear: keyShape?.edge === 'inner' ? 'inside' : keyShape?.edge === 'outer' ? 'outside' : 'none',
  }))
  const focalPx = intrinsicsFromHfov(960, 540, cam.hfovDeg).fx
  const rec = useMemo(() => recommendKey({ ...sit, stock, units, viewDistance: 3, focalPx }), [sit, stock, units, focalPx])
  const applied = !!keyShape && (keyShape.style ?? 'taped') === rec.style && (rec.edge === null || keyShape.edge === rec.edge)

  const setShape = (id: string, fn: (s: TapeShape) => void) =>
    patch((d) => {
      const s = d.features.key.properties.scene.shapes.find((x) => x.id === id)
      if (!s) return
      const previous = [s.size, s.edge, s.style]
      fn(s)
      if (s === d.features.key.properties.scene.shapes[0] && (s.size !== previous[0] || s.edge !== previous[1] || s.style !== previous[2])) resetStartTags(d)
    })

  // One stock for the key and the lanes. A measured roll overrides the label width everywhere.
  const useStock = (st: TapeStock) => patch((d) => setStock(d, st))
  const focal = status?.focal
  const survey = status?.survey ?? []
  return (
    <>
      <Disclosure title="Help me choose a key" aside={profile.name}>
        <div className="space-y-2.5">
          <Ask label="Is the same rigid feature in the scan and in this room?" hint="For example, a ring, a door frame or a corner. Not a mark that you made.">
            <Segmented<'yes' | 'no'> block ariaLabel="Shared feature" value={sit.sharedFeature ? 'yes' : 'no'} onChange={(v) => setSit({ ...sit, sharedFeature: v === 'yes' })} options={[{ value: 'no', label: 'No, I taped a mark' }, { value: 'yes', label: 'Yes' }]} />
          </Ask>
          {sit.sharedFeature && (
            <Ask label="Can the camera see its edge clearly?">
              <Segmented<'yes' | 'no'> block ariaLabel="Feature edge visible" value={sit.featureVisible === false ? 'no' : 'yes'} onChange={(v) => setSit({ ...sit, featureVisible: v === 'yes' })} options={[{ value: 'yes', label: 'Yes, clear edge' }, { value: 'no', label: 'No, low contrast' }]} />
            </Ask>
          )}
          {(!sit.sharedFeature || sit.featureVisible === false) && (
            <Ask label="Which side of the mark must have no tape?">
              <Segmented<'inside' | 'outside' | 'none'> block ariaLabel="Side with no tape" value={sit.keepClear ?? 'none'} onChange={(v) => setSit({ ...sit, keepClear: v })} options={[{ value: 'inside', label: 'Inside' }, { value: 'outside', label: 'Outside' }, { value: 'none', label: 'Neither' }]} />
            </Ask>
          )}
          {keyShape && <KeyAdvice rec={rec} applied={applied} onApply={() => setShape(keyShape.id, (x) => { x.style = rec.style; if (rec.edge) x.edge = rec.edge; x.handSigma = rec.handSigma })} />}
        </div>
      </Disclosure>

      <Section title="Key shape">
        {tags.some((t) => t.status === 'surveyed') && <p className="callout mb-3">Check before you change the size, tape or edge. A change resets measured tag positions.</p>}
        <div className="space-y-3">
          {scene.shapes.map((s) => {
            const band = status?.bands.find((b) => b.shapeId === s.id)
            const exact = s.style === 'exact'
            return (
              <div key={s.id} className="space-y-3">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={s.key} onChange={() => setShape(s.id, (x) => (x.key = !x.key))} />
                  <span className="font-medium">{s.label}</span>
                  <span className="hint ml-auto">{s.key ? 'Used for alignment' : 'Drawn only'}</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <Field label={s.kind === 'circle' ? 'Diameter' : 'Side'} unit={units}>
                    <NumberInput ariaLabel="Shape size" value={fromM(s.size, units)} step={units === 'in' ? 0.0625 : 1} onChange={(v) => { if (v > 0) setShape(s.id, (x) => (x.size = toM(v, units))) }} />
                  </Field>
                  <div>
                    <div className="lbl mb-1">Align on</div>
                    <Segmented<'taped' | 'exact'> block ariaLabel="Key type" value={exact ? 'exact' : 'taped'} onChange={(v) => setShape(s.id, (x) => (x.style = v))} options={[{ value: 'taped', label: 'Tape' }, { value: 'exact', label: 'Feature', title: 'A physical edge that is also in the twin' }]} />
                  </div>
                </div>
                {!exact && (
                  <>
                    <div>
                      <div className="lbl mb-1">Which tape edge is on the mark</div>
                      <KeyEdgePicker value={s.edge} onChange={(e) => setShape(s.id, (x) => (x.edge = e))} />
                      <p className="hint mt-1">{EDGE_HINT[s.edge]}</p>
                    </div>
                    <div>
                      <div className="lbl mb-1">Tape compared to the wall</div>
                      <Segmented<'darker' | 'lighter'> block ariaLabel="Tape contrast" value={s.contrast ?? 'darker'} onChange={(v) => setShape(s.id, (x) => (x.contrast = v))} options={[{ value: 'darker', label: 'Darker' }, { value: 'lighter', label: 'Lighter' }]} />
                    </div>
                  </>
                )}
                {band && <EdgeVerdict band={band} units={units} onFix={(e) => setShape(s.id, (x) => (x.edge = e))} />}
              </div>
            )
          })}
          <Field label="Floor to key centre" unit={units} hint="Measure vertically from the floor to the centre of the key.">
            <NumberInput
              ariaLabel="Floor to key centre"
              value={fromM(site.floorToCenter, units)}
              step={units === 'in' ? 0.125 : 1}
              onChange={(v) => patch((d) => setFloor(d, toM(v, units)))}
            />
          </Field>
        </div>
      </Section>

      <Section title="Tape" aside={<span className="num">{formatTape(tapeW, units)}</span>}>
        <figure className="stock-display">
          <TapeDisplay stock={stock} units={units} onChange={useStock} />
        </figure>
        <div className="hint">{stock.examples} · {site.measuredTapeWidth ? 'Measured width' : <>Label width ±{measure(2 * stock.widthSigma, units)} (95%)</>}</div>
      </Section>
      <Disclosure title="Change tape" aside="Model and width">
        <TapeControls stock={stock} units={units} custom={site.customStock} onChange={useStock} />
      </Disclosure>

      <Section title="Tag map" aside={<Button size="sm" variant="ghost" onClick={ctx.openTagSheet}><Printer /> Print tags</Button>}>
        <p className="hint mb-2">Measure the black square on a start tag. Use the same print size for all tags. A new size resets the tag map.</p>
        <div className="mb-3 flex items-end gap-2">
          <Field label="Black square" unit={units}>
            <input className="field-input num" type="number" min="0" step="any" inputMode="decimal" value={tagWidth} onChange={(e) => setTagDraft({ raw: e.currentTarget.value, units })} />
          </Field>
          <Button disabled={!canResize} onClick={() => {
            patch((d) => resetStartTags(d, draftSize))
            setTagDraft(undefined)
          }}>Apply size</Button>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Tag</th>
              <th>Plane</th>
              <th>Size</th>
              <th>State</th>
              <th className="text-right">±1σ</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {tags.map((t) => {
              const sv = survey.find((x) => x.id === t.id)
              const rejected = status?.rejectedTags.includes(t.id)
              return (
                <tr key={t.id}>
                  <td className="num font-medium">{t.id}</td>
                  <td>{t.plane === 'wall' ? 'Wall' : 'Floor'}</td>
                  <td className="num">{measure(t.size, units)}</td>
                  <td>
                    {rejected ? <Badge tone="bad">Not used</Badge> : t.status === 'surveyed' ? <Badge tone="ok">{site.floorMap ? 'Measured' : t.centerSource === 'manual' ? 'Manual' : 'Camera'}</Badge> : <Badge tone="warn">Start tag{sv ? ` · ${Math.min(10, sv.views)}/10` : ''}</Badge>}
                  </td>
                  <td className="num text-right">{t.status === 'surveyed' ? `${fmtLen(t.sigma, units, units === 'in' ? 3 : 1)} ${units}` : '—'}</td>
                  <td className="w-0 text-right">
                    {(t.status === 'surveyed' || rejected) && (
                      <Button size="sm" variant={rejected ? 'primary' : 'ghost'} ariaLabel={`Measure tag ${t.id} again`} title="Delete the position of this tag and measure it again" onClick={() => ctx.resurveyTag(t.id)}>
                        <Reset />
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
            {survey
              .filter((sv) => !tags.some((t) => t.id === sv.id))
              .map((sv) => (
                <tr key={`new-${sv.id}`} className="text-[var(--text-2)]">
                  <td className="num font-medium">{sv.id}</td>
                  <td>—</td>
                  <td className="num">{measure(tagSize, units)}</td>
                  <td><Badge tone="info">Views · {Math.min(10, sv.views)}/10</Badge></td>
                  <td className="text-right">—</td>
                  <td />
                </tr>
              ))}
          </tbody>
        </table>
        <p className="hint mt-2">
          The start tags only start the alignment. The app adds a tag to the tag map after 10 stable views, {measure(0.1, units, 2)} or more apart. Floor tags near the work keep far lines green.
        </p>
        {!site.floorMap && tags.some(t => t.status === 'surveyed') && <TagCenterEditor ctx={ctx} />}
        <div className="mt-2">
          <Button
            size="sm"
            onClick={() =>
              patch((d) => {
                d.features.tagMap.properties.tags = structuredClone(scene.tags)
              })
            }
            title="Delete all measured tag positions and start a new tag map"
          >
            <Reset /> Reset tag map
          </Button>
        </div>
      </Section>

      <Disclosure title="Camera" aside={cam.calibrated ? <Badge tone="ok">Calibrated</Badge> : <Badge tone="neutral">Estimated</Badge>}>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Field of view, long side" unit="°">
            <NumberInput ariaLabel="Field of view across the long side of the image" value={cam.hfovDeg} step={0.1} onChange={(v) => patch((d) => { d.features.camera.properties.hfovDeg = v; d.features.camera.properties.calibrated = false; d.features.camera.properties.focalSigma = 0.02 })} />
          </Field>
          <Readout label="Focal length ±1σ" value={(cam.focalSigma * 100).toFixed(2)} unit="%" />
        </div>
        <p className="hint mt-2">
          {focal
            ? `Camera calibration: ${focal.views} views, best ${(focal.scale * 100 - 100).toFixed(1)}% ± ${Number.isFinite(focal.sigma) ? (focal.sigma * 100).toFixed(2) : '∞'}%. The app uses this value when it is better than the current value.`
            : 'The app calibrates the camera while it is aligned. Walk around the key. Stop at each step. Set the field of view manually only if you know the value.'}
        </p>
      </Disclosure>
    </>
  )
}
