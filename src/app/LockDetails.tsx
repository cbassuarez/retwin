import { t as tr, displayMeasure } from '../i18n'
// Live lock diagnostics (ISA-101 level 3): shown on demand under the status plate instead of
// occupying a panel. Read-only, except the one-tap re-survey for a tag the recheck rejects.
import { Reset } from './icons'
import type { IntrinsicsEstimate } from '../lib/intrinsics'
import type { FieldStatus } from './FieldStage'
import { Button } from './ui'

const fin = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? displayMeasure(v.toFixed(d)) : '—')

export function LockDetails({ status, focal, onResurvey }: { status: FieldStatus | null; focal: IntrinsicsEstimate | null | undefined; onResurvey: (id: number) => void }) {
  if (!status) return <p className="lock-note">{tr("No camera frames yet.")}</p>
  const rows: [string, string, string?][] = [
    [tr("Tags measured"), `${status.tagsKnown} / ${status.tagsSeen}`],
    [tr("Key edge found"), `${Math.round(status.edgeFound * 100)}`, '%'],
    [tr("Residual"), fin(status.rmsPx, 2), 'px'],
    [tr("Recheck"), fin(status.consistency, 2), '×'],
    [tr("Stable"), `${status.settled}`, tr('frames')],
    [tr("Gravity"), status.gravity ? tr("On") : status.imu === 'checking' ? tr("In test") : status.imu === 'mismatch' ? tr("Does not agree") : tr("Off")],
    [tr("Frame"), status.ms.toFixed(0), 'ms'],
  ]
  return (
    <div className="lock-details">
      <dl className="lock-grid">
        {rows.map(([k, v, u]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd><span className="num">{v}</span>{u && <span className="lock-unit"> {u}</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="lock-note">{tr("Recheck compares the alignment with measurements that it did not use. A value near 1 is correct. A value above 2 shows that something moved.")}</p>
      <p className="lock-note">
        {focal
          ? `${tr('Focal length calibration:')} ${focal.views} ${tr('views')}, ${fin(focal.scale * 100 - 100, 1)}% ± ${Number.isFinite(focal.sigma) ? fin(focal.sigma * 100, 2) : '∞'}%.`
          : tr("The app calibrates the focal length while it is aligned. Walk around the key. Stop at each step.")}
      </p>
      {status.flags.map((f, index) => {
        const bumped = status.remeasure?.[index]
        return (
          <div key={f} className="lock-flag">
            <span>{f}</span>
            {bumped !== undefined && <Button size="sm" onClick={() => onResurvey(bumped)}><Reset /> {tr('Measure tag {id} again', { id:bumped })}</Button>}
          </div>
        )
      })}
    </div>
  )
}
