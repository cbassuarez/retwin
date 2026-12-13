import { useCallback, useEffect, useRef, useState } from 'react'
import { floorPlanTools } from '../lib/proFeatures'
import type { StepId } from './StepPage'

type Tool = 'settings' | 'floor' | 'placement' | 'tags' | 'account' | StepId
type Entry = { token: string; path: Tool[] }

// The public URL still identifies the workspace. Back and Forward walk its
// pages without serializing a layout or reopening tools for another session.
export function useToolPages() {
  const token = useRef('')
  const [path, setPath] = useState<Tool[]>([])
  const current = path.at(-1)
  const reset = useCallback(() => {
    token.current = ''
    setPath([])
  }, [])
  useEffect(() => {
    function restore(event: PopStateEvent) {
      const entry: Entry | undefined = event.state?.retwinTool
      if (!entry || entry.token !== token.current) { setPath([]); return }
      // Forward must respect the switch if it changed since this visit.
      if (entry.path.some(tool => tool === 'floor' || tool === 'placement') && !floorPlanTools()) {
        history.back()
        return
      }
      setPath(entry.path)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])

  function navigate(tool: Tool, replace = false) {
    if (tool === current) return
    if (!token.current) token.current = String(performance.timeOrigin + performance.now())
    const next = [...(replace ? path.slice(0,-1) : path), tool]
    const state = { ...history.state, retwinTool: {token: token.current, path: next} }
    if (replace) history.replaceState(state, '')
    else history.pushState(state, '')
    setPath(next)
  }
  function back() { if (current && history.state?.retwinTool?.token === token.current) history.back() }
  function done() { if (path.length && history.state?.retwinTool?.token === token.current) history.go(-path.length) }

  const previous = useRef<Tool>()
  useEffect(() => {
    const from = previous.current
    previous.current = current
    if (current === 'settings' && from) {
      const row = document.querySelector<HTMLElement>('[data-destination="' + from + '"]:enabled')
      if (row) { row.focus(); return }
    }
    if (current === 'settings' || current === 'floor')
      document.querySelector<HTMLElement>('.settings-page h1, .sp-return')?.focus({preventScroll:true})
    if (!current && from) {
      const selector = from === 'account' ? '.account-action' : from === 'settings' ? '#workspace-settings' : '.app-session'
      document.querySelector<HTMLElement>(selector)?.focus({preventScroll:true})
    }
  }, [current])

  return { current, navigate, back, done, reset }
}

export function usePageEscape(back?: () => void) {
  useEffect(() => {
    if (!back) return
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.repeat && !e.defaultPrevented && !document.querySelector('dialog[open]')) back?.()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [back])
}
