import { t, formatNumber, displayMeasure } from '../i18n'
import { useEffect, useMemo, useState } from 'react'
import { floorProbe, type CutComparison, type CutProbe } from '../lib/cutSensitivity'
import type { Placement } from '../lib/preparation'
import { measure, type Units } from '../lib/units'

interface Props {
  units: Units
  triangles: (toKey: number[]) => Float32Array
  choice: Placement
  section: { cut: number; sourceHeight?: number }
  omit: number[]
}

function percentage(fraction: number) {
  return fraction > .999 && fraction < 1 ? displayMeasure('>99.9%') : formatNumber(fraction * 100, 1) + '%'
}

export function CutSensitivity({ triangles, choice, section, omit, units }: Props) {
  const job = useMemo(() => ({
    ...floorProbe(choice, section), triangles, choice, omit,
  }), [triangles, choice, section.cut, section.sourceHeight, omit])
  const [requested, request] = useState<typeof job>()
  const [result, finish] = useState<{ job: typeof job; value: CutComparison | null }>()
  const active = requested === job
  const current = result?.job === job ? result.value : undefined
  useEffect(() => {
    if (!active || job.floor == null) return
    const floor = job.floor
    let worker: Worker | undefined
    function done(value: CutComparison | null) {
      finish({ job, value })
      request(undefined)
    }
    // First show the busy state. Only create the transformed mesh on demand.
    const timer = window.setTimeout(() => {
      try {
        const pos = job.triangles(job.choice.toKey)
        worker = new Worker(new URL('../worker/cut.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = e => done(e.data)
        worker.onerror = () => done(null)
        worker.postMessage({
          pos, contours: job.choice.contours, omit: job.omit, floor, cut: job.cut, delta: job.delta,
        } satisfies CutProbe, [pos.buffer])
      } catch { done(null) }
    }, 0)
    return () => {
      window.clearTimeout(timer)
      worker?.terminate()
    }
  }, [active, job])

  if (job.floor == null || omit.length === choice.contours.length) return null
  const change = displayMeasure(measure(job.delta, units))
  return <div>
    {!current && <div className="section-revert">
      <button type="button" onClick={() => request(active ? undefined : job)}>
        {active ? t('Cancel floor test') : t('Test floor height ±{distance}', {distance: change})}
      </button>
      {active && <span role="status">{t('Comparing cuts…')}</span>}
    </div>}
    {current === null && !active && <p role="alert">{t('Could not compare cuts. Check the source floor independently.')}</p>}
    {current && <div className="model-check" role="status">
      <strong>{current.lower.changed || current.higher.changed
        ? t('The outline changes. Verify the source floor.')
        : t('Both test cuts cover the selected lines.')}</strong>
      <span>{t('With the floor {change} lower or higher, this share of the included length stays within {limit} of any line.', {change, limit: displayMeasure(measure(.00635, units))})}</span>
      {(['lower', 'higher'] as const).map(side => {
        const row = current[side]
        return <span key={side} className="num">
          {side === 'lower' ? t('Lower') : t('Higher')} · {percentage(row.retained)} · {t('{count} total runs', {count: row.runs})}
          {row.lost > 0 && ' · ' + t('{count} without a match', {count: row.lost})}
        </span>
      })}
      <span>{t('Original cut · {count} total runs. Nearby lines can be different features.', {count: current.runs})}</span>
    </div>}
  </div>
}
