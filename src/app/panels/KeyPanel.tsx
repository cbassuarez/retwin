import { Printer, Reset } from '../icons'
import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import type { EdgeRef, TapeShape } from '../../lib/scene'
import { intrinsicsFromHfov } from '../../lib/camera'
import { recommendKey, stockById, type KeySituation, type TapeStock } from '../../lib/tape'
import { EdgeVerdict, KeyAdvice, KeyEdgePicker, MeasuredTapeInput, TapeStockPicker } from '../TapeStock'

// three.js loads only when this step opens.
const TapeRoll3D = lazy(() => import('../TapeRoll3D'))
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
  const rec = useMemo(() => recommendKey({ ...sit, stock, viewDistance: 3, focalPx }), [sit, stock, focalPx])
  const applied = !!keyShape && (keyShape.style ?? 'taped') === rec.style && (rec.edge === null || keyShape.edge === rec.edge)

  const setShape = (id: string, fn: (s: TapeShape) => void) =>
    patch((d) => {
      const s = d.features.key.properties.scene.shapes.find((x) => x.id === id)
      if (s) fn(s)
    })

  // One stock for the key and the lanes. A measured roll overrides the label width everywhere.
  const useStock = (st: TapeStock) =>
    patch((d) => {
      const sp = d.features.site.properties
      sp.tapeStockId = st.id
      if (st.family === 'Measured') { sp.customStock = st; sp.measuredTapeWidth = st.width } else sp.measuredTapeWidth = undefined
      sp.tapeWidth = st.width
      for (const sh of d.features.key.properties.scene.shapes) {
        if (sh.style === 'exact') continue
        sh.tapeWidth = st.width
        sh.tapeWidthSigma = st.widthSigma
        sh.edgeRag = st.edgeRag
        sh.stockId = st.id
      }
    })
  const focal = status?.focal
  const survey = status?.survey ?? []
  return (
    <>
      <Section title="Key type" aside={profile.name}>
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
      </Section>

      <Section title="Key shape">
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
                    <NumberInput ariaLabel="Shape size" value={fromM(s.size, units)} step={units === 'in' ? 0.0625 : 1} onChange={(v) => setShape(s.id, (x) => (x.size = toM(v, units)))} />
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
              onChange={(v) =>
                patch((d) => {
                  d.features.site.properties.floorToCenter = toM(v, units)
                  d.features.key.properties.scene.floorToCenter = toM(v, units)
                  for (const t of d.features.tagMap.properties.tags) if (t.plane === 'floor') t.center[1] = -toM(v, units)
                })
              }
            />
          </Field>
        </div>
      </Section>

      <Section title="Tape" aside={<span className="num">{stock.label}</span>}>
        <div className="flex items-center gap-3">
          <Suspense fallback={<span className="tape-roll" style={{ width: 112, height: 78 }} aria-hidden />}>
            <TapeRoll3D stock={stock} width={112} height={78} />
          </Suspense>
          <div className="min-w-0 flex-1 text-[13px]">
            <div className="font-medium">{stock.name}</div>
            <div className="hint">{stock.examples}</div>
            <div className="mt-1 text-[12px] text-[var(--text-2)]">
              Width <span className="num">{fmtLen(tapeW, units, units === 'in' ? 3 : 1)} {units}</span>
              {site.measuredTapeWidth ? ' (measured)' : <> (label), ±<span className="num">{fmtLen(2 * stock.widthSigma, units, units === 'in' ? 3 : 1)}</span> 95%</>}
            </div>
          </div>
        </div>
      </Section>
      <Disclosure title="Change tape" aside="Tape type and measured width">
        <div className="space-y-3">
          <MeasuredTapeInput base={stock} units={units} onUse={useStock} />
          <TapeStockPicker value={stock.id} custom={site.customStock} onChange={useStock} />
        </div>
      </Disclosure>

      <Section title="Tag map" aside={<Button size="sm" variant="ghost" onClick={ctx.openTagSheet}><Printer /> Print tags</Button>}>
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
                  <td className="num">{(t.size * 1000).toFixed(0)} mm</td>
                  <td>
                    {rejected ? <Badge tone="bad">Not used</Badge> : t.status === 'surveyed' ? <Badge tone="ok">Measured</Badge> : <Badge tone="warn">Start tag{sv ? ` · ${Math.min(10, sv.views)}/10` : ''}</Badge>}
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
                  <td className="num">150 mm</td>
                  <td><Badge tone="info">Views · {Math.min(10, sv.views)}/10</Badge></td>
                  <td className="text-right">—</td>
                  <td />
                </tr>
              ))}
          </tbody>
        </table>
        <p className="hint mt-2">
          The start tags only start the alignment. The app adds a tag to the tag map after 10 stable views, 10 cm or more apart. Floor tags near the work keep far lines green.
        </p>
        <div className="mt-2">
          <Button
            size="sm"
            onClick={() =>
              patch((d) => {
                d.features.tagMap.properties.tags = structuredClone(profile.scene.tags)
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
