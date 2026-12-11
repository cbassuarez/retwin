// Live lock diagnostics (ISA-101 level 3): shown on demand under the status plate instead of
// occupying a panel. Read-only, except the one-tap re-survey for a tag the recheck rejects.
import { RotateCcw } from 'lucide-react'
import type { IntrinsicsEstimate } from '../lib/intrinsics'
import type { FieldStatus } from './FieldStage'
import { Button } from './ui'

const fin = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v.toFixed(d) : '—')

export function LockDetails({ status, focal, onResurvey }: { status: FieldStatus | null; focal: IntrinsicsEstimate | null | undefined; onResurvey: (id: number) => void }) {
  if (!status) return <p className="lock-note">Waiting for frames.</p>
  const rows: [string, string, string?][] = [
    ['Tags known', `${status.tagsKnown} of ${status.tagsSeen}`],
    ['Edge found', `${Math.round(status.edgeFound * 100)}`, '%'],
    ['Residual', fin(status.rmsPx, 2), 'px'],
    ['Recheck', fin(status.consistency, 2), '×'],
    ['Settled', `${status.settled}`, 'frames'],
    ['Gravity', status.gravity ? 'On' : status.imu === 'checking' ? 'Checking' : status.imu === 'mismatch' ? 'Disagrees' : 'Off'],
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
      <p className="lock-note">Recheck compares held-out measurements with the lock. Near 1 is honest; above 2 means something moved.</p>
      <p className="lock-note">
        {focal
          ? `Focal self-calibration: ${focal.views} views, ${(focal.scale * 100 - 100).toFixed(1)}% ± ${Number.isFinite(focal.sigma) ? (focal.sigma * 100).toFixed(2) : '∞'}%.`
          : 'Focal self-calibration runs while locked: walk an arc around the key, pausing.'}
      </p>
      {status.flags.map((f) => {
        const bumped = /^Tag (\d+) disagrees/.exec(f)
        return (
          <div key={f} className="lock-flag">
            <span>{f}</span>
            {bumped && <Button size="sm" onClick={() => onResurvey(Number(bumped[1]))}><RotateCcw /> Re-survey tag {bumped[1]}</Button>}
          </div>
        )
      })}
    </div>
  )
}
