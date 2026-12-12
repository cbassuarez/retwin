import type { Intrinsics } from './camera'
import type { KeyingConfig, TagReport } from './keying'
import { expSO3, m3, solve, v3 } from './linalg'
import type { Solution } from './pose'
import type { TagPlacement } from './scene'

/** Fit only the camera used to draw this still view. A wrong focal length
 * can be absorbed by moving the camera and still match the wall. A surveyed
 * floor reference at a different depth helps distinguish the two.
 *
 * S and g already have pose profiled out. Solve in units of the camera's
 * calibration uncertainty, with a unit Gaussian prior. Average information
 * over the still frames, since repeated images share the same map errors.
 * The correction travels with its pose. Neither is fed back into tracking,
 * the survey, or the multi-view calibration. Retain the full error budget.
 */
export function fitFieldView(
  K: Intrinsics, sol: Solution, still: readonly Solution[],
  cfg: Pick<KeyingConfig, 'focalSigma' | 'principalSigma' | 'k1Sigma'>,
  tags: readonly TagReport[], map: readonly TagPlacement[],
) {
  if (still.length < 3 || tags.some(t => t.rejected || t.status === 'approx')) return
  const ids = new Set(tags.filter(t => t.status === 'surveyed').map(t => t.id))
  const controls = map.filter(t => ids.has(t.id))
  if (!controls.some(t => t.plane === 'floor') || !controls.some(t => t.plane === 'wall')) return
  const centre = Math.max(K.width, K.height) * cfg.principalSigma
  const sigma = [cfg.focalSigma, centre, centre, cfg.k1Sigma]
  const A = sigma.map((_, i) => sigma.map((_, j) => Number(i === j)))
  const b = [0, 0, 0, 0]
  const dp = Array.from({ length: 6 }, () => [0, 0, 0, 0])
  for (const s of still) {
    if (!s.intrinsicInfo || !s.dPoseDk) return
    const { S, g } = s.intrinsicInfo
    const { f, cx, cy, k1 } = s.dPoseDk
    const sensitivity = [f, cx, cy, k1]
    for (let i = 0; i < 4; i++) {
      const w = sigma[i] / still.length
      b[i] -= g[i] * w
      for (let j = 0; j < 4; j++) A[i][j] += S[i][j] * w * sigma[j]
      // dPoseDk.f is per pixel, while the normal equations use relative focal change.
      for (let j = 0; j < 6; j++) dp[j][i] += sensitivity[i][j] * w * (i === 0 ? K.fx : 1)
    }
  }
  const z = solve(A, b)
  if (!z || !(Math.hypot(...z) <= 3)) return
  const [df, dx, dy, dk] = z.map((v, i) => v * sigma[i])
  const [rx, ry, rz, tx, ty, tz] = dp.map(row => row.reduce((sum, val, j) => sum + val * z[j], 0))
  // One local linearization only. Leave large changes to multi-view calibration.
  if (!(Math.abs(df) <= .01 && Math.hypot(rx, ry, rz) <= .01 && Math.hypot(tx, ty, tz) <= .05)) return
  const pose = { R: m3.mul(expSO3([rx, ry, rz]), sol.pose.R), t: v3.add(sol.pose.t, [tx, ty, tz]) }
  const camera = { ...K, fx: K.fx * (1 + df), fy: K.fy * (1 + df), cx: K.cx + dx, cy: K.cy + dy, k1: K.k1 + dk }
  return { pose, K: camera }
}
