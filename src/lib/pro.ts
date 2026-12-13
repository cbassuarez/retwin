import { useSyncExternalStore } from 'react'
import { onStoreChange, storeKit, storeStatus, type StoreHost, type StoreStatus } from './nativeStore'

// One place decides Pro (docs/pricing.md). Pro gates apply only where Pro can be
// bought: today that is the retwin iPhone app, through the App Store. The web and
// the App Clip keep the free preview until web subscriptions launch, so the same
// feature is never paid in one place and free in the other on the same device.
// Independent checks, stops, warnings, reports and exports are never Pro.

export type ProReason = 'scan' | 'tools' | 'settings'
export type ProState = { gated: boolean; ready: boolean; pro: boolean; status?: StoreStatus }

const openEvent = 'retwin-pro-open'
const listeners = new Set<() => void>()
let state: ProState = { gated: false, ready: true, pro: false }
let started = false

function set(next: ProState) {
  state = next
  for (const listener of listeners) listener()
}

/** Ask the store again, after a purchase, a restore or a change the app reports. */
export async function refreshPro(h?: StoreHost) {
  if (!state.gated) return state
  try {
    const status = await storeStatus(h)
    set({ gated: true, ready: true, pro: status.pro, status })
  } catch {
    // Without an answer, keep the last one. A first failure counts as no Pro.
    set({ ...state, ready: true })
  }
  return state
}

/** Call once at startup. Safe to call again. */
export function startPro(h?: StoreHost) {
  if (started) return
  started = true
  if (!storeKit(h)) return
  set({ gated: true, ready: false, pro: false })
  onStoreChange(() => void refreshPro(h))
  void refreshPro(h)
}

export function proState() { return state }

/** True where Pro features may be used: with Pro, or where Pro is not sold yet. */
export function canUsePro() { return !state.gated || state.pro }

export function subscribePro(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function usePro() {
  return useSyncExternalStore(subscribePro, proState, proState)
}

/** Opens the Pro sheet (ProSheet.tsx). Only where Pro is sold. */
export function openPro(reason: ProReason = 'settings') {
  if (!state.gated || typeof window === 'undefined') return false
  window.dispatchEvent(new CustomEvent<ProReason>(openEvent, { detail: reason }))
  return true
}

export function onProOpen(listener: (reason: ProReason) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<ProReason>).detail)
  window.addEventListener(openEvent, handle)
  return () => window.removeEventListener(openEvent, handle)
}

/** For tests only. */
export function resetPro() {
  started = false
  set({ gated: false, ready: true, pro: false })
}
