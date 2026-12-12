import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'

// Timings in seconds. Measured values, tracking and the camera
// overlay always reflect the current frame without lag or interpolation.
export const timings = {
  projection: 1.65, step: 0.17, dialog: 0.21, feedback: 0.11,
  pageFromY: -7, dialogFrom: { y: -12 },
  ease: [0.18, 0.75, 0.26, 1],
} as const

export function applyMotion(root: HTMLElement) {
  root.style.setProperty('--dur-fast', timings.feedback + 's')
  root.style.setProperty('--dur-moderate', timings.dialog + 's')
  root.style.setProperty('--ease-entrance', 'cubic-bezier(' + timings.ease.join(',') + ')')
}

export const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const preference = typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)')
function listen(onChange: () => void) {
  if (!preference) return () => {}
  preference.addEventListener('change', onChange)
  return () => preference.removeEventListener('change', onChange)
}

export function useReducedMotion() {
  // A static document shows the final frame, including the tape on the floor.
  return useSyncExternalStore(listen, () => preference?.matches ?? true, () => true)
}

export function useStepMotion(index: number, enterOnMount = false) {
  const still = useReducedMotion()
  // Modal content already enters with its dialog. A standalone page enters on its own.
  const previous = useRef(enterOnMount ? index - 1 : index)
  const direction = Math.sign(index - previous.current)
  useBrowserLayoutEffect(() => { previous.current = index }, [index])
  return {
    initial: !still && direction !== 0 && { opacity: 0.55, y: timings.pageFromY * direction },
    animate: { opacity: 1, y: 0 },
    transition: { duration: still ? 0 : timings.step, ease: timings.ease },
  }
}

// The rail keeps its position across step changes, even on a quick reversal.
export function useRailMotion(index: number) {
  const still = useReducedMotion()
  return {
    initial: false as const,
    animate: { x: index * 100 + '%' },
    transition: { duration: still ? 0 : timings.step, ease: timings.ease },
  }
}
