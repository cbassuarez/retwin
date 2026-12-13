import { useSyncExternalStore } from 'react'

// The camera builds the room. A drawn or measured floor plan refines what it
// saw, and only a few operators need that fidelity. These tools are Pro: they
// stay off until the operator turns them on, so the default path (model, tape,
// camera) never opens a floor plan. During the free preview the switch is the
// whole gate. A paid build checks its entitlement here, in one place.
// Independent checks and safety stops are never Pro.

const key = 'retwin.floorPlanTools'
const listeners = new Set<() => void>()

function read() {
  try { return localStorage.getItem(key) === 'on' } catch { return false }
}

let current = typeof window === 'undefined' ? false : read()

export function floorPlanTools() { return current }

export function setFloorPlanTools(on: boolean) {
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
  return () => { listeners.delete(listener); window.removeEventListener('storage', sync) }
}

export function useFloorPlanTools() {
  return useSyncExternalStore(subscribe, floorPlanTools, () => false)
}
