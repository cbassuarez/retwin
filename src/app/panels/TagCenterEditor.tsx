import { t, decimalInput, displayMeasure, locale } from '../../i18n'
import { useState } from 'react'
import type { TagPlacement } from '../../lib/scene'
import { MAX_CENTER_SHIFT, MIN_CENTER_SIGMA, measuredCenter, unsignedDistance } from '../../lib/tagCenter'
import { fromM, toM, type AppCtx } from '../ctx'
import { Button, Disclosure, Field, fmtLen, Segmented } from '../ui'

export function TagCenterEditor({ ctx }: { ctx: AppCtx }) {
  const tags = ctx.session.features.tagMap.properties.tags.filter(t => t.status === 'surveyed')
  const [choice, choose] = useState<number>()
  const tag = tags.find(t => t.id === choice) ?? tags[0]
  const site = ctx.session.features.site.properties
  if (!tag || site.floorMap) return null
  // Discard the entire draft on a unit, survey, tag or project change.
  const key = JSON.stringify([ctx.session.thingId, ctx.units, locale(), site.floorToCenter, tag])
  return (
    <div className="-mx-4 mt-2">
      <Disclosure title={t('Enter a measured tag center')} aside={t('Optional')}>
        <div className="space-y-3">
          <Field label={t('Surveyed tag')}>
            <select className="field-input" value={tag.id} onChange={e => choose(Number(e.target.value))}>
              {tags.map(item => <option key={item.id} value={item.id}>{t('Tag {id}', { id: item.id })} · {item.plane === 'wall' ? t('Wall') : t('Floor')} · {item.centerSource === 'manual' ? t('Manual') : t('Camera')}</option>)}
            </select>
          </Field>
          <CenterForm key={key} ctx={ctx} tag={tag} />
        </div>
      </Disclosure>
    </div>
  )
}

function CenterForm({ ctx, tag }: { ctx: AppCtx; tag: TagPlacement }) {
  const { units, session } = ctx
  const height = session.features.site.properties.floorToCenter
  const wall = tag.plane === 'wall'
  const [x, y, z] = tag.center
  const [draft, setDraft] = useState({ x: '', other: '', sigma: '', left: x < 0, below: y < 0 })
  const [confirmed, confirm] = useState(false)
  function edit(values: Partial<typeof draft>) {
    setDraft({ ...draft, ...values })
    confirm(false)
  }
  const meters = (text: string) => toM(unsignedDistance(decimalInput(text)), units)
  const length = (m: number) => fmtLen(Math.abs(m), units, units === 'in' ? 3 : 1) + ' ' + units
  // Round limits inward so entering the displayed value always works.
  const min = units === 'in' ? displayMeasure((Math.ceil(fromM(MIN_CENTER_SIGMA, units) * 1000) / 1000).toFixed(3)) + ' in' : length(MIN_CENTER_SIGMA)
  const max = units === 'in' ? displayMeasure((Math.floor(fromM(MAX_CENTER_SHIFT, units) * 1000) / 1000).toFixed(3)) + ' in' : length(MAX_CENTER_SHIFT)
  const result = measuredCenter(tag, height, {
    horizontal: meters(draft.x), left: draft.left,
    verticalOrDepth: meters(draft.other), below: draft.below,
    sigma: meters(draft.sigma),
  })
  const issues = {
    survey: t('Survey this tag again before entering its center.'),
    value: displayMeasure('1.2') === '1,2' ? t('Use a decimal comma for fractions and set the direction separately.') : t('Use a decimal point for fractions and set the direction separately.'),
    sigma: t('Enter uncertainty between {min} and {max}.', { min, max }),
    surface: t('The square would cross the wall or floor. Check the tag and units.'),
    shift: t('The change exceeds {max}. Check the tag, direction and units. If the tag moved, survey it again.', { max }),
  }
  const input = (field: 'x' | 'other' | 'sigma', label: string) => (
    <Field label={label} unit={units}>
      <input className="field-input num" type="text" inputMode="decimal" autoComplete="off"
        value={draft[field]} onChange={e => edit({ [field]: e.target.value })} />
    </Field>
  )

  function apply() {
    if (!result.ok || !confirmed) return
    ctx.patch(d => {
      const site = d.features.site.properties
      const map = d.features.tagMap.properties
      const i = map.tags.findIndex(t => t.id === tag.id)
      if (site.floorMap || site.floorToCenter !== height || d.thingId !== session.thingId ||
          d.attributes.units !== units || i < 0 || JSON.stringify(map.tags[i]) !== JSON.stringify(tag)) return
      map.tags[i] = result.tag
      map.surveyedAt = new Date().toISOString()
    })
    confirm(false)
  }

  return (
    <>
      <div className="hint" aria-live="polite">
        <div className="font-medium text-[var(--text)]">
          {tag.centerSource === 'manual' ? t('Manual center') : t('Camera center')} · {length(x)} {t(x < 0 ? 'left' : 'right')} · {length(wall ? y : z)} {t(wall ? y < 0 ? 'below' : 'above' : 'out')}
        </div>
        {wall ? t('Face the key. Measure from its center to the center of the black square, first across and then vertically.') :
          t('Face the key. Start on the floor directly below its center. Measure along the wall, then straight out to the center of the black square.')}
      </div>
      <div className="space-y-1.5">
        {input('x', t('Across · X'))}
        <Segmented block ariaLabel={t('Across direction')} value={draft.left ? 'left' : 'right'}
          onChange={v => edit({ left: v === 'left' })}
          options={[{ value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }]} />
      </div>
      <div className="space-y-1.5">
        {input('other', wall ? t('Vertical · Y') : t('Out from wall · Z'))}
        {wall && <Segmented block ariaLabel={t('Vertical direction')} value={draft.below ? 'below' : 'above'}
          onChange={v => edit({ below: v === 'below' })}
          options={[{ value: 'below', label: t('Below') }, { value: 'above', label: t('Above') }]} />}
      </div>
      <div>
        {input('sigma', t('Uncertainty per axis · 1σ'))}
        <p className="hint mt-1">{t('Use the larger uncertainty of your two measurements. Minimum {min}. If unsure, keep the camera estimate.', { min })}</p>
      </div>
      {result.ok && <div className="hint" role="status">{t('This moves the center by {distance}. The tag angle stays the same.', { distance: length(result.shift) })}</div>}
      {!result.ok && draft.x && draft.other && (result.issue !== 'sigma' || draft.sigma) &&
        <p role="alert" className="callout">{issues[result.issue]}</p>}
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" checked={confirmed}
          disabled={!result.ok} onChange={e => confirm(e.target.checked)} />
        {t('I measured tag {id} independently in {units} and checked both distances.', {
          id: tag.id, units: t(units === 'in' ? 'inches' : 'millimeters'),
        })}
      </label>
      <Button block variant="primary" disabled={!confirmed || !result.ok} onClick={apply}>{t('Use measured center')}</Button>
      {tag.centerSource === 'manual' && <Button block onClick={() => ctx.resurveyTag(tag.id)}>{t('Clear center and survey tag {id} again', { id: tag.id })}</Button>}
    </>
  )
}
