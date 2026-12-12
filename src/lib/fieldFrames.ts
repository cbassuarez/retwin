// A new animation tick does not guarantee a new camera image. Only count
// distinct presented frames and date each solve from its input image.
export const MAX_FRAME_AGE_MS = 500

export class FieldFrames {
  private serial = 0
  private lastMediaTime?: number
  private pending?: { id: number; at: number; live: boolean }
  expiresAt = 0

  /** A null media timestamp is a still photo, which never grants a live check. */
  begin(mediaTime: number | null, at: number) {
    if (this.pending || !Number.isFinite(at) || at < 0) return
    if (mediaTime !== null && (!Number.isFinite(mediaTime) || mediaTime < 0 ||
        (this.lastMediaTime !== undefined && mediaTime <= this.lastMediaTime))) return
    if (mediaTime !== null) this.lastMediaTime = mediaTime
    this.pending = { id: ++this.serial, at, live: mediaTime !== null }
    return this.pending.id
  }

  /** Ignore superseded replies without freeing a newer frame's worker slot. */
  receive(id: number, now: number) {
    const frame = this.pending
    if (!frame || frame.id !== id) return
    this.pending = undefined
    const deadline = frame.live ? frame.at + MAX_FRAME_AGE_MS : Infinity
    // A delayed timer (e.g. after backgrounding) cannot bridge a lost lock.
    if (!Number.isFinite(now) || now < frame.at || now >= deadline ||
        (this.expiresAt && now >= this.expiresAt)) return null
    this.expiresAt = deadline
    return frame.at
  }

  reset(newStream = false) {
    this.pending = undefined
    this.expiresAt = 0
    if (newStream) this.lastMediaTime = undefined
  }
}

// A straight camera translation can leave the turn rate near zero. Require
// the pose solver to have fused three still images in the current good run.
export function stableLock(goodFrames: number, settled: number) {
  return Number.isInteger(goodFrames) && Number.isInteger(settled) && goodFrames >= 5 && settled >= 3
}

/** Only an observed reference can authorize a measurement. Room-only
 * tracking and a photograph can show an explicitly ungraded preview. */
export function usableSolve(result: {
  ok: boolean; sol?: unknown; flags: string[]; tags: {rejected?: boolean}[]; consistency: number
}, mode?: string) {
  return result.ok && !!result.sol && Number.isFinite(result.consistency) &&
    result.consistency >= 0 && result.consistency < 2 && result.flags.length === 0 &&
    !result.tags.some(t => t.rejected) && (mode === undefined || mode === 'key')
}
