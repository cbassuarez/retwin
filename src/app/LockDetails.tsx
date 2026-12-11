// Live lock diagnostics (ISA-101 level 3): shown on demand under the status plate instead of
// occupying a panel. Read-only, except the one-tap re-survey for a tag the recheck rejects.
import { Reset } from './icons'
import type { IntrinsicsEstimate } from '../lib/intrinsics'
import type { FieldStatus } from './FieldStage'
import { Button } from './ui'

const fin = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v.toFixed(d) : '—')

export function LockDetails({ status, focal, onResurvey }: { status: FieldStatus | null; focal: IntrinsicsEstimate | null | undefined; onResurvey: (id: number) => void }) {
  if (!status) return <p className="lock-note">No camera frames yet.</p>
  const rows: [string, string, string?][] = [
    ['Tags measured', `${status.tagsKnown} of ${status.tagsSeen}`],
    ['Key edge found', `${Math.round(status.edgeFound * 100)}`, '%'],
    ['Residual', fin(status.rmsPx, 2), 'px'],
    ['Recheck', fin(status.consistency, 2), '×'],
    ['Stable', `${status.settled}`, 'frames'],
    ['Gravity', status.gravity ? 'On' : status.imu === 'checking' ? 'In test' : status.imu === 'mismatch' ? 'Does not agree' : 'Off'],
    ['Frame', status.ms.toFixed(0), 'ms'],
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
      <p className="lock-note">Recheck compares the alignment with measurements that it did not use. A value near 1 is correct. A value above 2 shows that something moved.</p>
      <p className="lock-note">
        {focal
          ? `Focal length calibration: ${focal.views} views, ${(focal.scale * 100 - 100).toFixed(1)}% ± ${Number.isFinite(focal.sigma) ? (focal.sigma * 100).toFixed(2) : '∞'}%.`
          : 'The app calibrates the focal length while it is aligned. Walk around the key. Stop at each step.'}
      </p>
      {status.flags.map((f) => {
        const bumped = /^Tag (\d+) does not agree/.exec(f)
        return (
          <div key={f} className="lock-flag">
            <span>{f}</span>
            {bumped && <Button size="sm" onClick={() => onResurvey(Number(bumped[1]))}><Reset /> Measure tag {bumped[1]} again</Button>}
          </div>
        )
      })}
    </div>
  )
}
