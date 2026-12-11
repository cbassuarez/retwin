// Setup guide for the current profile: a modal dialog, so the view and the flow stay uncluttered.
import { Close } from './icons'
import type { Profile } from '../lib/profiles'
import { Button, Dialog } from './ui'

export function GuideModal({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  return (
    <Dialog labelledBy="guide-title" className="modal" onClose={onClose}>
      <div>
        <div className="modal-head">
          <h2 id="guide-title" tabIndex={-1} data-autofocus className="text-[14px] font-semibold outline-none">Guide: {profile.name}</h2>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose} ariaLabel="Close"><Close /></Button>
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
            <div className="sec-title mb-1">How to read the screen</div>
            <ul className="guide-list text-[13px] leading-[19px] text-[var(--text-2)]">
              <li>The status panel shows the alignment status and the next step. Select Details to see the alignment data.</li>
              <li>Each tape line has a solid line and a dashed line. Put the edge of the tape on the solid line.</li>
              <li>The dashed line shows where the other edge of the tape goes.</li>
              <li>The colour of the solid line shows the 95% error at that point. Green is in tolerance, yellow is near the limit, and red is outside tolerance.</li>
              <li>A pale line is not accurate yet. Move closer, or put floor tags near the work.</li>
              <li>Do the setup in the five numbered steps. In step 4, Check, measure tape lines to make sure that the 95% error is correct.</li>
            </ul>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
