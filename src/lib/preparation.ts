import { floorContours, wallDatum } from './footprint'
import { groupReferences, sameFootprint, type SourceReview } from './sourceReview'
import { reviewGeometry } from './sourceGeometry'
import { unitlessOBJ } from './sourceFile'
import { discoverRims } from './discoverRims'
import { m3, v3, type Vec3 } from './linalg'
import { profileById } from './profiles'
import { rank } from './rank'
import model from './wall-model.json'
import { wallCandidates, type Wall } from './walls'
import {
  datumFromCircle,
  floorFromTriangles,
  massSideOf,
  type CircleFit,
  type MeshSamples,
} from './twinfit'
import type { ScanMeta } from './session'

export type RimFrame = { toKey: number[]; keyFit: NonNullable<ScanMeta['keyFit']> }

export type Placement = Pick<ScanMeta, 'wallFit' | 'keyFit'> & {
  toKey: number[]
  contours: Vec3[][]
  warning?: string
  /** Area-weighted floor variation in the wall scan's original units. */
  wallFloorSpread?: number
  source?: SourceReview
  edge?: 'face' | 'rim'
  /** Optional independent face fit, always in the file's unscaled units. */
  face?: RimFrame
}

function project(pos: Float32Array, R: number[], t: Vec3) {
  const out = new Float32Array(pos.length)
  for (let i = 0; i < pos.length; i += 3) {
    const p: Vec3 = [pos[i], pos[i + 1], pos[i + 2]]
    out.set(v3.add(m3.mulVec(R, p), t), i)
  }
  const toKey = [...R.slice(0, 3), t[0], ...R.slice(3, 6), t[1], ...R.slice(6), t[2], 0, 0, 0, 1]
  return { out, toKey }
}

function alignRim(pos: Float32Array, mesh: MeshSamples, c: CircleFit) {
  const ms = massSideOf(mesh, c.center, c.normal)
  const normal = v3.scale(c.normal, ms.side)
  const { R, t } = datumFromCircle(c, normal)
  const { out, toKey } = project(pos, R, t)
  const floor = floorFromTriangles(out)
  const keyFit = {
    feature: 'rim:' + c.center.map(x => x.toFixed(4)).join(','), center: c.center, normal, radius: c.radius, rmsM: c.rms,
    coverageDeg: c.coverageDeg, points: c.points, floorY: floor?.y ?? null,
    floorSpread: floor?.spread, sideBalance: ms.balance,
  }
  return { out, frame: { toKey, keyFit } }
}

function findRims(pos: Float32Array, mesh: MeshSamples, unitless: boolean): Placement[] {
  const placements: Placement[] = []
  const candidates = discoverRims(pos, mesh)
  for (const { rim, face } of candidates.slice(0, 3)) {
    const { out, frame } = alignRim(pos, mesh, rim)
    const { keyFit } = frame
    if (keyFit.floorY == null || keyFit.sideBalance < .3) continue
    const contours = floorContours(out, keyFit.floorY, -profileById('rim').scene.floorToCenter, .0508)
    if (!contours.length) continue
    let reference: RimFrame | undefined, extra: Placement | undefined
    if (face === rim) reference = frame
    else if (face) {
      const { frame: fitted, out: other } = alignRim(pos, mesh, face)
      if (fitted.keyFit.floorY != null && fitted.keyFit.sideBalance >= .3 &&
        v3.dot(keyFit.normal, fitted.keyFit.normal) > .999) {
        fitted.keyFit.feature = fitted.keyFit.feature.replace(/^rim:/, 'face:')
        reference = fitted
        const lines = floorContours(other, fitted.keyFit.floorY, -profileById('rim').scene.floorToCenter, .0508)
        const alternative: Placement = { ...fitted, face: fitted, edge: 'face', contours: lines }
        if (lines.length && !sameFootprint({ ...frame, contours }, alternative)) {
          extra = alternative
          extra.source = reviewGeometry(other, extra, fitted.keyFit.floorY, false, unitless, fitted.keyFit.floorSpread)
        }
      }
    }
    const warnings = []
    if (candidates.length > 1) warnings.push('Several rims fit. Check the selected reference in Advanced settings.')
    if (reference && Math.abs(reference.keyFit.radius! / rim.radius - 1) > .01)
      warnings.push('The rim and the face edge differ in size. Check which edge you are measuring.')
    warnings.push('Confirm the diameter and the room-facing side. The scan floor is an estimate.')
    const plan: Placement = { ...frame, face: reference, edge: 'rim', contours, warning: warnings.join(' ') }
    plan.source = reviewGeometry(out, plan, keyFit.floorY, false, unitless, keyFit.floorSpread)
    placements.push(plan)
    if (extra) placements.push({ ...extra, warning: plan.warning })
  }
  return placements
}

// Rank first, then independently inspect physical support. A high relative
// score cannot turn a missing floor or an equally good alternative into a fact.
export type SourceOptions = { format?: string; header?: string }
export function prepare(pos: Float32Array, mesh?: MeshSamples, options: SourceOptions = {}): Placement[] {
  const unitless = options.format === 'obj' && unitlessOBJ(options.header ?? '')
  const { walls, floorMeasured, floorSpread } = wallCandidates(pos)
  const placements = mesh ? findRims(pos, mesh, unitless) : []
  const eligible = (w: Wall) => w.features[4] >= 0.55 && w.features[5] >= 0.55 && w.span >= 0.9
  const ordered = rank(model, walls.filter(eligible))
  const height = profileById('wall').scene.floorToCenter
  for (const [i, w] of ordered.slice(0, 4).entries()) {
    const { start, end, span } = w
    const { R, t } = wallDatum(start, end, height)
    const { out, toKey } = project(pos, R, t)
    const contours = floorContours(out, -height, -height, 0.0508)
    if (!contours.length) continue
    const warnings = []
    if (!floorMeasured) warnings.push('No floor surface found. Check the lowest edge against the floor.')
    if (w.features[2] < 0.3) warnings.push('The room side is unclear. Check which way the plan faces.')
    if (i === 0 && ordered[1] && w.score - ordered[1].score < 0.55)
      warnings.push('Several walls fit. Check the highlighted side or change it in Advanced settings.')
    const plan: Placement = { wallFit: { start, end, span }, wallFloorSpread: floorSpread, toKey, contours, warning: warnings.join(' ') || undefined }
    plan.source = reviewGeometry(out, plan, -height, !floorMeasured, unitless, floorSpread)
    placements.push(plan)
  }
  groupReferences(placements)
  return placements
}
