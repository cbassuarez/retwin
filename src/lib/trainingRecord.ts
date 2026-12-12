import { checkResult } from './checks'
import { checkLocations, type SessionThing } from './session'

export type TrainingOutcome = 'survey' | 'independent-mark' | 'failed' | 'abstained'
export interface TrainingInput {
  site: string
  cameraFamily: string
  outcome: TrainingOutcome | ''
}
export interface TrainingPermission {
  authorized: boolean
  independent: boolean
  allowTraining: boolean
  reviewedText: string
}

function group(code: string) {
  if (typeof code !== 'string' || !/^[a-f0-9]{8}$/i.test(code))
    throw Error('Enter the eight hexadecimal digits for each study group.')
  return code.toLowerCase()
}

function mm(metres: number, zeroAllowed = false) {
  if (typeof metres !== 'number') throw Error('Check the saved distances.')
  const value = metres * 1000
  if (!Number.isFinite(value) || value < 0 || (!zeroAllowed && !value)) throw Error('Check the saved distances.')
  return value
}

/** Whitelist every exported value. A check's basis string includes spatial
 * geometry, identifiers and other sensitive fields. Never copy a check object. */
export function trainingPreview(session: SessionThing, input: TrainingInput) {
  const { outcome } = input
  if (!['survey', 'independent-mark', 'failed', 'abstained'].includes(outcome)) throw Error('Choose the outcome.')
  const measured = outcome === 'survey' || outcome === 'independent-mark'
  const groups = { site: group(input.site), cameraFamily: group(input.cameraFamily) }
  const mode = session.features.site.properties.floorMap?.method
  const current = measured ? checkResult(session).current : []
  if (measured && !current.length) throw Error('Record a check for the current setup first.')
  const locations = checkLocations(current).map(points => points.map(e => ({
    floor: e.plane === 'floor',
    predictedMm: mm(e.predicted),
    displayedMm: mm(e.displayed!),
    limitMm: mm(e.greenLimit!),
    missMm: mm(e.measured, true),
  })))
  return JSON.stringify({
    definition: 'retwin:training:1',
    purpose: 'field-error-training-and-evaluation',
    groups,
    setup: mode === 'camera' ? 'floor-camera' : mode === 'measured' ? 'floor-measured' : 'key',
    calibrated: session.features.camera.properties.calibrated === true,
    outcome: measured ? 'measured' : outcome,
    evidence: measured ? outcome : 'operator-report',
    locations,
  }, null, 2)
}

export function trainingFile(session: SessionThing, input: TrainingInput, permission: TrainingPermission) {
  const text = trainingPreview(session, input)
  const measured = input.outcome === 'survey' || input.outcome === 'independent-mark'
  if (permission.authorized !== true || permission.allowTraining !== true ||
      (measured && permission.independent !== true) || permission.reviewedText !== text)
    throw Error('Review the current example and confirm permission before downloading.')
  return new File([text], 'retwin.training.json', { type: 'application/json' })
}
