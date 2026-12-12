import { t as tr } from '../i18n'
import { guideText } from '../i18n/guidance'
import { commands } from './aboutCommands'
// Setup guide for the current profile: a modal dialog, so the view and the flow stay uncluttered.
import { Close } from './icons'
import type { Profile } from '../lib/profiles'
import { Button, Dialog } from './ui'

export function GuideModal({ profile, floorOnly, floorGuide, onClose }: { profile: Profile; floorOnly?:boolean; floorGuide?:boolean; onClose: () => void }) {
  const steps = floorGuide ? [
    commands('Choose {tape}, then {camera} or {field}. Scan the floor. Drag the twin or turn it with two fingers. It snaps to the grid or a wall.', { tape:'Choose tape', camera:'Open camera', field:'Use Retwin Field' }),
    commands('Tap {lock} and follow the highlighted tape. Tap the roll to change tape without moving the twin. Quick Look offers a manual preview only.', { lock:'Lock position' }),
    tr('Look at the tape from another angle. Tracking and camera observations can share errors. Check important points independently.'),
    commands('For manual measurements and printed tags, open {settings} → {advanced} → {placement}.', { settings:'Settings', advanced:'Advanced', placement:'Placement tools' }),
  ] : (floorOnly ? [
    'Check the placement under Plan → Edit placement. Compare the origin and direction to the drawing.',
    'Keep at least four measured tags in view on the same level floor. If any move, scan the floor again.',
    'Step sideways slowly. Hold still at each angle to calibrate. Stop if the guides drift.',
    'Use independent marks spread across the layout, including the far end. Record the miss at each location.',
    'In Save, choose Return field report. Import that file on the computer to review the job.'
  ] : profile.steps).map(guideText)
  return (
    <Dialog labelledBy="guide-title" className="modal" onClose={onClose}>
      <div>
        <div className="modal-head">
          <h2 id="guide-title" tabIndex={-1} data-autofocus className="text-[14px] font-semibold outline-none">{tr('Guide')} · {floorGuide?tr("Open camera"):floorOnly?tr("Floor placement"):tr(profile.name)}</h2>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose} ariaLabel={tr("Close")}><Close /></Button>
        </div>
        <div className="max-h-[70dvh] overflow-y-auto px-4 py-3">
          <p className="text-[13px] leading-[19px] text-[var(--text-2)]">{guideText(floorGuide?'Begin on a clear, level floor. No printing needed.':floorOnly?'The measured floor tags hold the layout in place.':profile.blurb)}</p>
          <ol className="mt-3 space-y-2">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-2 text-[13px] leading-[19px]">
                <span className="step-num">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <div className="sec-title mb-1">{floorGuide?tr('Advanced · Printed camera references'):tr('How to read the screen')}</div>
            <ul className="guide-list text-[13px] leading-[19px] text-[var(--text-2)]">
              <li>{tr('The status panel shows the alignment status and the next step. Select Details to see the alignment data.')}</li>
              <li>{tr('In Lines, check which side to use. Center the tape on a centered guide. For a side guide, place the tape edge on the solid line.')}</li>
              <li>{tr('Dashed outlines show the other tape edges.')}</li>
              <li>{tr('The label estimates alignment error. Green includes a margin. Check the source scale, floor height and tape marks independently.')}</li>
              <li>{tr('A pale line is not accurate yet. Move closer, or put floor tags near the work.')}</li>
              <li>{tr('Hold still. Tap a white ring on a line to capture the 95% error there. Measure the distance to an independent mark.')}</li>
            </ul>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
