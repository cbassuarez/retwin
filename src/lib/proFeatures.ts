import { useSyncExternalStore } from 'react'
import { canUsePro, openPro, subscribePro } from './pro'

// The camera builds the room. A drawn or measured floor plan refines what it
// saw, and only a few operators need that fidelity. These tools are Pro: they
// stay off until the operator turns them on, so the default path (model, tape,
// camera) never opens a floor plan. Where Pro is not sold yet (the web and the
// App Clip), the switch is the whole gate. Where it is sold (the iPhone app), the
// tools also need Pro (pro.ts). Independent checks and safety stops are never Pro.

const key = 'retwin.floorPlanTools'
const listeners = new Set<() => void>()

function read() {
  try { return localStorage.getItem(key) === 'on' } catch { return false }
}

let current = typeof window === 'undefined' ? false : read()

export function floorPlanTools() { return current && canUsePro() }

/** Turning the tools on without Pro, where Pro is sold, opens the Pro sheet instead. */
export function setFloorPlanTools(on: boolean) {
  if (on && !canUsePro()) {
    openPro('tools')
    return
  }
  current = on
  try {
    if (on) localStorage.setItem(key, 'on')
    else localStorage.removeItem(key)
  } catch { /* The choice lasts for this visit when storage is blocked. */ }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const sync = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    current = read()
    listener()
  }
  window.addEventListener('storage', sync)
  const pro = subscribePro(listener)
  return () => { listeners.delete(listener); window.removeEventListener('storage', sync); pro() }
}

export function useFloorPlanTools() {
  return useSyncExternalStore(subscribe, floorPlanTools, () => false)
}
