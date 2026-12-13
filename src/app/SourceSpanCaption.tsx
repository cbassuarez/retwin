import { displayMeasure, t } from '../i18n'
import { endName, spanVisible } from '../lib/extraSpan'
import type { SessionThing } from '../lib/session'
import { scaleDisagreement, spanResult } from '../lib/sourceScale'
import { measure, type Units } from '../lib/units'

// The sheet has one set of letter labels. Never put a measurement back on
// a recut, a different scan, an omitted corner or an ambiguous pair of scans.
export function printedSpan(session: SessionThing) {
  const { twin, layout } = session.features
  const conflicts = twin.properties.scans.filter(s => s.reviewNote === scaleDisagreement)
  if (conflicts.length !== 1) return
  const [{ id, section, sourceScale: scale }] = conflicts
  if (!scale?.extra || section?.cut !== scale.cut || section.contact) return
  const paths = layout.properties.lines.filter(l => l.source === 'twin-section' &&
    l.scanId === id && l.plane === 'floor').map(l => l.pts)
  const conflict = [scale.extra,...(scale.previous ?? [])].find(item =>
    spanResult(item).disagrees && spanVisible(item.points,paths))
  if (!conflict) return
  const { points, measured } = conflict
  return { points, measured, cut: scale.cut, end: endName(scale, points), ...spanResult(conflict) }
}

export function SourceSpanCaption({ span, units }: {
  span: NonNullable<ReturnType<typeof printedSpan>>; units: Units
}) {
  const length = (n: number) => displayMeasure(measure(n, units))
  return <p className="fs-note fs-source-span">
    <strong>{t('Source check')} · D–{span.end}</strong> · {t('Cut at {height}',{height:length(span.cut)})}
    {' · '}{t('Adjusted')} {length(span.adjusted)} · {t('Measured')} {length(span.measured)}
    {' · '}{t('Difference')} {length(span.difference)}
  </p>
}
