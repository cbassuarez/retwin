import { useRef } from 'react'
import { animate } from 'framer-motion'
import { timings, useBrowserLayoutEffect, useReducedMotion } from './motion'

type Position = { button: HTMLElement; offset: number; scale: number }

// Render inside the selected button. The button and its accessible state
// change immediately. Only the strip travels, and only along the same row.
export function useSelectionStrip(value: string | number | boolean) {
  const strip = useRef<HTMLSpanElement>(null)
  const previous = useRef<Position | null>(null)
  const still = useReducedMotion()
  useBrowserLayoutEffect(() => {
    const mark = strip.current
    const button = mark?.parentElement
    const last = previous.current
    if (!mark || !button) {
      previous.current = null
      return
    }
    const current = { button, offset: 0, scale: 1 }
    previous.current = current
    mark.style.transform = ''
    if (still || !last?.button.isConnected || last.button === button || last.button.parentElement !== button.parentElement) return
    const a = last.button.getBoundingClientRect()
    const b = button.getBoundingClientRect()
    if (!a.width || !b.width || Math.abs(a.bottom - b.bottom) > 2) return

    // Start before paint and preserve the in-flight position on rapid reversals.
    const dx = a.left - b.left + (a.width - b.width) / 2 + last.offset
    const dw = a.width * last.scale / b.width - 1
    const position = (remaining: number) => {
      current.offset = dx * remaining
      current.scale = 1 + dw * remaining
      mark.style.transform = remaining ? `translateX(${current.offset}px) scaleX(${current.scale})` : ''
    }
    position(1)
    const travel = animate(1, 0, { duration: timings.step, ease: timings.ease, onUpdate: position })
    return () => travel.stop()
  }, [value, still])
  return <span className="selection-strip" aria-hidden ref={strip} />
}
