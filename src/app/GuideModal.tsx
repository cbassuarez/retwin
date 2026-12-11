// Setup guide for the current profile: a modal, so the view and the flow stay uncluttered.
import { X } from 'lucide-react'
import { useEffect } from 'react'
import type { Profile } from '../lib/profiles'
import { Button } from './ui'

export function GuideModal({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="guide-title" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span id="guide-title" className="text-[14px] font-semibold">Guide: {profile.name}</span>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose} ariaLabel="Close"><X /></Button>
        </div>
        <div className="max-h-[70dvh] overflow-y-auto px-4 py-3">
          <p className="text-[13px] leading-[19px] text-[var(--text-2)]">{profile.blurb}</p>
          <ol className="mt-3 space-y-2">
            {profile.steps.map((s, i) => (
              <li key={i} className="flex gap-2 text-[13px] leading-[19px]">
                <span className="step-num">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <div className="sec-title mb-1">Reading the screen</div>
            <p className="text-[13px] leading-[19px] text-[var(--text-2)]">
              The status plate says whether the key is locked and what to do next; Details opens the lock diagnostics. Each tape line
              is drawn as a lane the width of your tape. Lay the tape's edge on the solid line: its colour is the 95% error there, green
              inside your budget, yellow close, red out. The dashed line is where the tape's far edge should land. A faded lane cannot be
              trusted yet: move closer, or add floor tags near the work. Settings live in the five numbered steps; prove the numbers
              in step 4, Check.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
