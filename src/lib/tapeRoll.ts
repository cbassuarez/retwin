// Distances in roll radii, also the spool's turn in radians. The roll keeps
// turning on the bare table after it picks up the last of the strip.
export const stripLength = 1.92
export const rollTravel = 4.2

// Pan the transparent stage through the gutter before the roll reaches
// its crop. The extra distance counts towards the spool's rotation.
export function rollTrack(radians: number, gapPx: number, radiusPx: number) {
  const extra = gapPx / radiusPx
  const turn = radians * (1 + extra / rollTravel)
  const pan = Math.max(0, Math.min(extra, turn - 1.45))
  return { turn, inFrame: turn - pan, shift: pan * radiusPx }
}

// Phase runs from the laid strip (0) to out of shot (1). Reversing the
// selection reverses the current movement, without starting a second timeline.
export function rollFrame(phase: number, elapsedMs: number, changing: boolean, still: boolean) {
  if (still) return { phase: 0, swap: changing, radians: 0 }
  const next = Math.max(0, Math.min(1, phase + Math.max(0, elapsedMs) / (changing ? 320 : -600)))
  // No pause at the edge. Accelerate out of frame, then coast back to a stop.
  const eased = next * next * (1 + 0.4 * (1 - next))
  return { phase: next, swap: changing && next === 1, radians: rollTravel * eased }
}

// The loose end springs up behind the spool. Flatten it at contact, with
// zero slope at both ends of the bend so it can't stick through the roll.
export function stripLift(clearanceInRadii: number) {
  const s = Math.max(0, Math.min(1, clearanceInRadii))
  return s * s * s * (4 - 3 * s)
}
