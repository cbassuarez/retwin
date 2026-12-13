import { lazy, Suspense, useEffect, useState } from 'react'
import { onProOpen, openPro, startPro, usePro, type ProReason } from '../lib/pro'

const ProSheet = lazy(() => import('./ProSheet'))

/**
 * Starts the Pro check and shows the Pro sheet when a gate or Settings asks for it.
 * The sheet exists only where Pro is sold (pro.ts). `?pro` opens it on load.
 */
export function ProHost() {
  const { gated } = usePro()
  const [reason, setReason] = useState<ProReason>()
  useEffect(() => {
    startPro()
    const stop = onProOpen(setReason)
    const url = new URL(location.href)
    if (url.searchParams.has('pro')) {
      url.searchParams.delete('pro')
      history.replaceState(history.state, '', url)
      openPro('settings')
    }
    return stop
  }, [])
  if (!gated || !reason) return null
  return <Suspense fallback={null}><ProSheet reason={reason} onClose={() => setReason(undefined)} /></Suspense>
}
