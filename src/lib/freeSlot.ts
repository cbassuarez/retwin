// Free use: one scan each 30 days (docs/pricing.md). The first save of a layout
// with a real scan takes the slot. The slot is free again 30 days later. Unused
// months do not add up, and deleting the layout early does not free the slot.
// Examples and the reference room never take it. The record stays on this device
// only: until accounts count it, a cleared browser starts again.

export const slotDays = 30
const key = 'retwin.pro.slot'
const day = 24 * 60 * 60 * 1000

type SlotStore = Pick<Storage, 'getItem' | 'setItem'>
type Slot = { layout: string; at: number }

function local(): SlotStore | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage } catch { return undefined }
}

function read(store = local()): Slot | undefined {
  try {
    const value = JSON.parse(store?.getItem(key) ?? 'null')
    if (typeof value?.layout === 'string' && Number.isFinite(value?.at)) return { layout: value.layout, at: value.at }
  } catch { /* A damaged record counts as no record. */ }
  return undefined
}

/** When the slot is free again, or undefined if it is free now. */
export function slotTakenUntil(now = Date.now(), store = local()) {
  const slot = read(store)
  if (!slot) return undefined
  const until = slot.at + slotDays * day
  // A clock set back cannot hold the slot for longer than 30 days from now.
  return until > now ? Math.min(until, now + slotDays * day) : undefined
}

/** A new scan for this layout needs no free slot if this layout already holds it. */
export function slotAllows(layout: string | undefined, now = Date.now(), store = local()) {
  const slot = read(store)
  return slotTakenUntil(now, store) === undefined || (!!layout && slot?.layout === layout)
}

/** Called on the first save of a layout with a real scan. */
export function takeSlot(layout: string, now = Date.now(), store = local()) {
  if (!slotAllows(layout, now, store)) return false
  if (read(store)?.layout === layout && slotTakenUntil(now, store) !== undefined) return true
  try { store?.setItem(key, JSON.stringify({ layout, at: now })) } catch { /* Blocked storage cannot keep the count. */ }
  return true
}
