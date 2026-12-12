import { m3, v3, type Vec3 } from './linalg'
import { chainSegments, lineLength, sectionAtHeight, simplify } from './layout'
import type { RimFrame } from './preparation'
import type { LayoutLine, ScanMeta } from './session'
import { measure, regionalUnits, type Units } from './units'

/** A horizontal floor seam defines +x. Preserve Y up and a proper rotation.
 * The midpoint maps directly below the key, at the measured shop height. */
export function wallDatum(start: Vec3, end: Vec3, height: number, units?: Units) {
  const delta = v3.sub(end, start)
  const span = Math.hypot(delta[0], delta[2])
  const minSpan = .5, maxRise = .00635
  if (span < minSpan) throw new Error(`Select two points at least ${measure(minSpan, units ?? regionalUnits())} apart.`)
  if (Math.abs(delta[1]) > maxRise) throw new Error(`The points differ in height by more than ${measure(maxRise, units ?? regionalUnits())}. Select a level floor edge.`)
  const x = v3.normalize([delta[0], 0, delta[2]])
  const y: Vec3 = [0, 1, 0]
  const R = [...x, ...y, ...v3.cross(x, y)]
  const t = v3.sub([0, -height, 0], m3.mulVec(R, v3.lerp(start, end, 0.5)))
  return { R, t, span }
}

/** Work in metres. Keep the cut in the scan frame until the final vertical projection.
 * Do not consume most of the 6.35 mm field tolerance just simplifying the contour. */
export function floorContours(pos: Float32Array, scanY: number, shopY: number, height: number) {
  return chainSegments(sectionAtHeight(pos, scanY + height), 0.0005)
    .map((p) => simplify(p, 0.0005))
    .filter((p) => lineLength(p) > 0.15)
    .sort((a, b) => lineLength(b) - lineLength(a))
    .slice(0, 40)
    .map((p) => p.map(([x, , z]): Vec3 => [x, shopY, z]))
}

/** The wall midpoint is the floor in this particular transform. A raw file
 * frame may predate a change to the destination's reference height. */
export function sourceLevel(meta: Pick<ScanMeta, 'wallFit' | 'keyFit' | 'section' | 'toKey'>, shopY: number) {
  const { wallFit, toKey } = meta
  if (wallFit) {
    if (!toKey) return shopY
    const foot = v3.lerp(wallFit.start, wallFit.end, .5)
    return v3.dot(foot, [toKey[4], toKey[5], toKey[6]]) + toKey[7]
  }
  if (meta.section?.sourceHeight != null) return -meta.section.sourceHeight
  return meta.keyFit?.floorY ?? null
}

export function belongsTo(line: LayoutLine, scan: ScanMeta) {
  return line.source === 'twin-section' &&
    (line.scanId ? line.scanId === scan.id : line.label.startsWith(scan.name + ' at '))
}

/** A feature choice can prepare the first section. Never silently pick a side, assume a
 * missing floor or replace a section the operator has already edited. */
export function canPrepare(fit: NonNullable<ScanMeta['keyFit']>, diameter?: number) {
  return !!diameter && fit.floorY != null && (fit.sideBalance ?? 0) >= 0.3 &&
    Math.abs(2 * (fit.radius ?? 0) - diameter) <= 0.01 * diameter &&
    fit.coverageDeg >= 120 && fit.rmsM <= 0.008 && Math.abs(fit.normal[1]) < 0.1
}

/** Scale around the face origin. Rebuild from the raw frame every time.
 * The shop height, section cut and any explicit plumb distance stay physical.
 * A discrepancy over 5% needs a new reference or corrected unit export. */
export function scaleByFace(face: RimFrame, diameter: number): RimFrame {
  const { toKey, keyFit } = face
  const rawDiameter = 2 * (keyFit.radius ?? 0)
  const scale = diameter / rawDiameter
  if (keyFit.calibration || keyFit.floorY == null || !(rawDiameter > 0) ||
      !(Math.abs(scale - 1) <= .05)) throw Error('Check the face diameter. Scale correction is limited to 5%.')
  return {
    toKey: toKey.map((v, i) => i < 12 ? v * scale : v),
    keyFit: {
      ...keyFit, radius: diameter / 2, rmsM: keyFit.rmsM * scale,
      floorY: keyFit.floorY * scale,
      floorSpread: keyFit.floorSpread == null ? undefined : keyFit.floorSpread * scale,
      calibration: { rawDiameter, diameter, scale },
    },
  }
}
