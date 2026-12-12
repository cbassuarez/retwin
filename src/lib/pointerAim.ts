export type Sample = { t: number; x: number; y: number }
export type Box = { left: number; top: number; right: number; bottom: number }
export type Spot<K extends string = string> = { key: K; box: Box }

// Adapted from Chef's next-page predictor. Sample equal time intervals so
// a burst of coalesced events cannot count as several frames of intent.
const STEP = 20 // ms

// For a minimum-jerk reach the square root of speed is a concave quadratic.
// Fit it to three displacements (pixels per STEP) at interval midpoints.
// This follows rising deceleration, where assuming constant braking overshoots.
function remaining(oldest: number, previous: number, speed: number) {
  // Near steady braking, a small timestamp error can dominate the fitted
  // curvature. Average both drops and use the constant-acceleration stop.
  const brake = (oldest - speed) / 2
  if (Math.abs(oldest - 2 * previous + speed) < 0.2 * brake) {
    return (speed - brake / 2) ** 2 / (2 * brake)
  }
  const s = Math.sqrt(speed), p = Math.sqrt(previous)
  const curve = (Math.sqrt(oldest) - 2 * p + s) / 2
  if (curve >= 0) {
    // The fit has no reliable stop. Fall back to Chef's damped v²/2a.
    const brake = previous - speed
    return 0.8 * (speed - brake / 2) ** 2 / (2 * brake)
  }
  // Advance the fit half a step to the pointer, solve for its next zero,
  // then integrate speed up to that stop with Simpson's rule.
  const root = s + (s - p) / 2 + 0.75 * curve
  const slope = s - p + 2 * curve
  const stop = 2 * root / (Math.sqrt(slope ** 2 - 4 * curve * root) - slope)
  const middle = root + stop * (slope / 2 + curve * stop / 4)
  return stop * (root ** 2 + 4 * middle ** 2) / 6
}

function landing(first: Sample, a: Sample, b: Sample, c: Sample): Box | null {
  const dx = c.x - b.x, dy = c.y - b.y
  const previous = Math.hypot(b.x - a.x, b.y - a.y)
  const speed = Math.hypot(dx, dy)
  const brake = previous - speed
  if (speed < 3 || brake < Math.max(0.65, previous * 0.03) || brake > previous * 0.55) return null
  const ux = dx / speed, uy = dy / speed
  if ((b.x - a.x) * ux + (b.y - a.y) * uy < previous * 0.94) return null

  // Uncertainty grows faster along the heading than across it. Project
  // the central region of that ellipse onto each screen axis.
  const along = remaining(Math.hypot(a.x - first.x, a.y - first.y), previous, speed)
  if (!(along > 0 && along <= 300)) return null
  const x = c.x + ux * along, y = c.y + uy * along
  const length = 3 + 0.09 * along, width = 2 + 0.04 * along
  const rx = Math.hypot(ux * length, uy * width)
  const ry = Math.hypot(uy * length, ux * width)

  return { left: x - rx, right: x + rx, top: y - ry, bottom: y + ry }
}

function landingKey<K extends string>(area: Box, spots: readonly Spot<K>[], earlier = false) {
  let key: K | null = null, inside = false
  const x = (area.left + area.right) / 2, y = (area.top + area.bottom) / 2
  for (const { key: candidate, box } of spots) {
    // Leave a small gutter for last-pixel corrections near adjacent targets.
    const gutter = 6
    if (area.right + gutter < box.left || area.left - gutter > box.right ||
        area.bottom + gutter < box.top || area.top - gutter > box.bottom) continue
    // Multiple links to one resource are harmless. A competing resource in
    // the uncertainty region makes this movement too ambiguous to act on.
    if (key !== null && key !== candidate) return null
    key = candidate
    // Require the older centre and the entire more recent estimate to fit.
    // Both areas still veto an ambiguous landing between two controls.
    inside ||= earlier
      ? x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
      : area.left >= box.left && area.right <= box.right && area.top >= box.top && area.bottom <= box.bottom
  }
  return inside ? key : null
}

/** Return one likely destination during braking. Rest and focus are separate signals. */
export function predictAim<K extends string>(samples: readonly Sample[], targets: readonly Spot<K>[] | (() => readonly Spot<K>[])): K | null {
  if (samples.length < 5) return null
  const last = samples[samples.length - 1]
  const points = [last]
  let i = samples.length - 1
  for (let n = 1; n <= 4; n++) {
    const t = last.t - STEP * n
    while (i > 0 && samples[i - 1].t > t) {
      if (samples[i].t - samples[i - 1].t > 26) return null
      i--
    }
    if (!i) return null
    const a = samples[i - 1], b = samples[i]
    const dt = b.t - a.t
    if (!(dt > 0 && dt <= 26)) return null
    const f = (t - a.t) / dt
    points.push({ t, x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) })
  }
  const [end, near, mid, start, first] = points
  const current = landing(start, mid, near, end)
  if (!current) return null
  const earlier = landing(first, start, mid, near)
  if (!earlier) return null

  // A last-moment reversal can disappear in the resampled path.
  const dx = end.x - start.x, dy = end.y - start.y, slack = 1.5 * Math.hypot(dx, dy)
  for (; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i]
    if ((b.x - a.x) * dx + (b.y - a.y) * dy < -slack) return null
  }
  // Only measure live controls after both estimates and the turn check.
  const spots = typeof targets === 'function' ? targets() : targets
  const key = landingKey(current, spots)
  return key && key === landingKey(earlier, spots, true) ? key : null
}
