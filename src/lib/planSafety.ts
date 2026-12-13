import { validRoom } from './roomDrawing'
import { mapIssue } from './floorMap'
import { sourceWarning, validSourceDimensions } from './sourceDimensions'
import { validScaleNote, validSourceScale } from './sourceScale'
import { v3, type Vec3 } from './linalg'
import { validPlacement } from './nativePlacement'
import { profileById } from './profiles'
import { EDGE_KAPPA, shapeTester, type TagPlacement, type TapeShape } from './scene'
import type { LayoutLine, ScanMeta, SessionThing, TapeCheck } from './session'
import { MAX_CENTER_SHIFT, MIN_CENTER_SIGMA } from './tagCenter'
import { planeNormal, signedArea, TAPE_STOCKS, type TapeStock } from './tape'

type Camera = SessionThing['features']['camera']['properties']
type Site = SessionThing['features']['site']['properties']

// Coordinates in the file are always metres, including when the UI displays
// inches. Match registration's coordinate bounds and the roll picker limits.
const metric = (n: number) => Number.isFinite(n) && Math.abs(n) < 1000
const positive = (n: number) => metric(n) && n > 0
const nonnegative = (n: number) => metric(n) && n >= 0
const width = (n: number) => Number.isFinite(n) && n > .001 && n < .3
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6
const date = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const id = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 256
const plane = (value: string) => value === 'wall' || value === 'floor'
function vector(p: number[], n: number) {
  if (!Array.isArray(p) || p.length !== n) return false
  for (const value of p) if (!metric(value)) return false
  return true
}
const color = (p: number[]) => vector(p, 3) && p.every(n => n >= 0 && n <= 255)
const onPlane = (p: Vec3, surface: string, height: number) =>
  vector(p, 3) && (surface === 'wall' ? close(p[2], 0) : close(p[1], -height))

function unique(rows: {id: string}[]) {
  if (!Array.isArray(rows)) return false
  const seen = new Set<string>()
  for (const row of rows) {
    if (!id(row?.id) || seen.has(row.id)) return false
    seen.add(row.id)
  }
  return true
}

function customStock(s: TapeStock) {
  return s && s.id === 'measured' && s.family === 'Measured' && width(s.width) &&
    nonnegative(s.widthSigma) && nonnegative(s.edgeRag) && positive(s.thickness) &&
    positive(s.coreId) && positive(s.rollOd) && s.rollOd > s.coreId && color(s.color) &&
    ['crepe', 'cloth', 'scrim', 'vinyl', 'film'].includes(s.finish) &&
    [s.name, s.label, s.colorName, s.examples].every(v => typeof v === 'string') &&
    Array.isArray(s.uses) && s.uses.every(v => ['key', 'layout', 'floor', 'detail'].includes(v))
}

// stockById falls back for an absent choice. An explicit, unknown ID must
// never quietly change the width of a key or the side offset of a guide.
function knownStock(stock: string | undefined, site: Site, nominal?: number) {
  if (stock === undefined) return true
  if (stock === 'measured') return !!site.customStock && (nominal === undefined || close(site.customStock.width, nominal))
  const item = TAPE_STOCKS.find(s => s.id === stock)
  // A legacy 1.88 inch label is slightly narrower than the 48 mm catalogue
  // entry. Allow its documented width uncertainty, or a separate caliper value.
  return !!item && (nominal === undefined || Math.abs(item.width - nominal) <= item.widthSigma ||
    (stock === site.tapeStockId && site.measuredTapeWidth !== undefined && close(site.measuredTapeWidth, nominal)))
}

function validStock(site: Site) {
  if (!width(site.tapeWidth) || (site.measuredTapeWidth !== undefined && !width(site.measuredTapeWidth)) ||
      (site.customStock !== undefined && !customStock(site.customStock)) ||
      !knownStock(site.tapeStockId, site, site.tapeWidth)) return false
  // Older files store a caliper reading independently from the nominal width.
  if (site.tapeStockId === 'measured') return close(site.customStock!.width, site.measuredTapeWidth ?? site.tapeWidth)
  return true
}

function validShape(s: TapeShape, site: Site) {
  if (typeof s.label !== 'string' || !['square', 'rect', 'circle', 'triangle'].includes(s.kind) ||
      !vector(s.center, 2) || !positive(s.size) || (s.size2 !== undefined && !positive(s.size2)) ||
      !Number.isFinite(s.rotation) || !width(s.tapeWidth) || !knownStock(s.stockId, site, s.tapeWidth) ||
      !['outer', 'inner', 'center'].includes(s.edge) || typeof s.key !== 'boolean' || !color(s.color) ||
      (s.style !== undefined && !['taped', 'exact'].includes(s.style)) ||
      (s.contrast !== undefined && !['darker', 'lighter'].includes(s.contrast)) ||
      (s.exactPolarity !== undefined && !['darker-inside', 'lighter-inside', 'unknown'].includes(s.exactPolarity)) ||
      (s.twinSize !== undefined && !positive(s.twinSize)) ||
      ![s.twinSizeSigma, s.handSigma, s.tapeWidthSigma, s.edgeRag].every(v => v === undefined || nonnegative(v))) return false
  // A band on the inside needs a positive inner radius on every edge.
  const radius = s.kind === 'triangle' ? s.size / (2 * Math.sqrt(3)) :
    s.kind === 'rect' ? Math.min(s.size, s.size2 ?? s.size) / 2 : s.size / 2
  if (s.style !== 'exact' && radius + EDGE_KAPPA[s.edge] * s.tapeWidth <= 0) return false
  const bounds = shapeTester(s).bounds
  return bounds.every(metric) && bounds[1] >= -site.floorToCenter - 1e-6
}

function validTags(tags: TagPlacement[], height: number) {
  if (!Array.isArray(tags)) return false
  const seen = new Set<number>()
  for (const tag of tags) {
    if (!tag || !Number.isInteger(tag.id) || tag.id < 0 || tag.id >= 250 || seen.has(tag.id) ||
        !plane(tag.plane) || !onPlane(tag.center, tag.plane, height) || !Number.isFinite(tag.angle) ||
        !positive(tag.size) || tag.size >= 1 || !positive(tag.sigma) ||
        !['approx', 'surveyed'].includes(tag.status) ||
        (tag.measuredSize !== undefined && (!positive(tag.measuredSize) || tag.measuredSize >= 1)) ||
        (tag.measuredSizeSigma !== undefined && (!positive(tag.measuredSizeSigma) || tag.measuredSize === undefined))) return false
    if (tag.centerSource !== undefined) {
      const half = tag.size * (Math.abs(Math.cos(tag.angle)) + Math.abs(Math.sin(tag.angle))) / 2
      if (tag.centerSource !== 'manual' || tag.status !== 'surveyed' ||
          tag.sigma < MIN_CENTER_SIGMA || tag.sigma > MAX_CENTER_SHIFT ||
          (tag.plane === 'wall' ? height + tag.center[1] : tag.center[2]) < half) return false
    }
    seen.add(tag.id)
  }
  return true
}

function validCamera(c: Camera) {
  if (!c || !Number.isFinite(c.hfovDeg) || c.hfovDeg <= 0 || c.hfovDeg >= 180 ||
      typeof c.calibrated !== 'boolean' || !nonnegative(c.focalSigma)) return false
  const p = c.principal, k = c.intrinsics
  if (p !== undefined && (!p || !metric(p.dx) || !metric(p.dy) || !nonnegative(p.sigma) ||
      !Number.isFinite(p.angle) || typeof p.calibrated !== 'boolean' ||
      (p.origin !== undefined && p.origin !== 'image-center'))) return false
  return k === undefined || (k && [k.fx, k.fy, k.cx, k.cy, k.k1, k.k2].every(Number.isFinite) &&
    k.fx > 0 && k.fy > 0 && Number.isSafeInteger(k.width) && k.width > 0 &&
    Number.isSafeInteger(k.height) && k.height > 0)
}

/** Orthonormal rows and the right-handed cross product rule out shear,
 * mirroring and hidden scale. A scale change requires a face or A–B record. */
function rotation(r: number[], scale = 1) {
  if (!vector(r, 9)) return false
  const row = (i: number): Vec3 => [r[i] / scale, r[i + 1] / scale, r[i + 2] / scale]
  const x = row(0), y = row(3), z = row(6)
  return close(v3.norm(x), 1) && close(v3.norm(y), 1) && close(v3.dot(x, y), 0) &&
    close(v3.norm(v3.sub(v3.cross(x, y), z)), 0)
}

function validScan(scan: ScanMeta) {
  const { wallFit: wall, keyFit: fit, section, toKey: m } = scan
  if (typeof scan.name !== 'string' || typeof scan.visible !== 'boolean' ||
      !Number.isSafeInteger(scan.triangles) || scan.triangles < 0 ||
      !Array.isArray(scan.blobs) || scan.blobs.some(b => !b || typeof b.name !== 'string' || typeof b.type !== 'string' ||
        !Number.isSafeInteger(b.size) || b.size < 0)) return false
  if (scan.reviewNote!==undefined && (typeof scan.reviewNote!=='string'||scan.reviewNote.length>200))return false
  if (scan.sourceDimensions !== undefined && (!validSourceDimensions(scan.sourceDimensions) ||
      sourceWarning(scan.sourceDimensions, scan.reviewNote) !== scan.reviewNote)) return false
  if (section !== undefined && (!section || !nonnegative(section.cut) ||
      (section.contact!==undefined&&typeof section.contact!=='boolean') ||
      (section.sourceHeight !== undefined && !positive(section.sourceHeight)))) return false
  if (wall !== undefined && (!wall || fit !== undefined || !vector(wall.start, 3) || !vector(wall.end, 3) ||
      !positive(wall.span) || wall.span < .5 || Math.abs(wall.end[1] - wall.start[1]) > .00635 ||
      !close(wall.span, Math.hypot(wall.end[0] - wall.start[0], wall.end[2] - wall.start[2])))) return false
  if (fit !== undefined) {
    if (!fit || !id(fit.feature) || !vector(fit.center, 3) || !vector(fit.normal, 3) ||
        !close(v3.norm(fit.normal), 1) || !nonnegative(fit.rmsM) || !nonnegative(fit.coverageDeg) ||
        fit.coverageDeg > 360 || !Number.isSafeInteger(fit.points) || fit.points < 0 ||
        (fit.radius !== undefined && !positive(fit.radius)) ||
        (fit.floorY != null && (!metric(fit.floorY) || fit.floorY >= 0)) ||
        (fit.floorSpread !== undefined && !nonnegative(fit.floorSpread)) ||
        (fit.sideBalance !== undefined && (!nonnegative(fit.sideBalance) || fit.sideBalance > 1))) return false
    const c = fit.calibration
    if (c !== undefined && (!c || !positive(c.diameter) || !positive(c.rawDiameter) || !positive(c.scale) ||
        Math.abs(c.scale - 1) > .05 || Math.abs(c.scale * c.rawDiameter - c.diameter) >= 1e-8 ||
        fit.radius !== c.diameter / 2)) return false
  }
  const correction = scan.sourceScale
  if (correction !== undefined && (!m || !section || (!wall && !fit) || fit?.calibration ||
      scan.sourceDimensions !== undefined || !validSourceScale(correction) ||
      !validScaleNote(correction, scan.reviewNote))) return false
  if (m === undefined) return true // Unaligned scans and older fit records have no matrix.
  const scale = fit?.calibration?.scale ?? correction?.factor ?? 1
  return vector(m, 16) && m[12] === 0 && m[13] === 0 && m[14] === 0 && m[15] === 1 &&
    close(m[4], 0) && close(m[5], scale) && close(m[6], 0) &&
    rotation([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], scale)
}

function validLine(line: LayoutLine, site: Site, scans: Set<string>) {
  const { pts, lane } = line
  if (line.id === '__proto__' || typeof line.label !== 'string' || !plane(line.plane) ||
      !['manual', 'profile', 'twin-section'].includes(line.source) ||
      (line.scanId !== undefined && !scans.has(line.scanId)) ||
      !Array.isArray(pts) || pts.length < 2) return false
  for (let i = 0; i < pts.length; i++) {
    if (!onPlane(pts[i], line.plane, site.floorToCenter) ||
        (i && v3.norm(v3.sub(pts[i], pts[i - 1])) < 1e-6)) return false
  }
  const loop = v3.norm(v3.sub(pts[0], pts[pts.length - 1])) < .001
  const normal = planeNormal(line.plane)
  if (loop && (pts.length < 4 || Math.abs(signedArea(pts.slice(0, -1), normal)) < 1e-9)) return false
  if (lane === undefined) return true
  if (!lane || !['left', 'right', 'center', 'inside', 'outside'].includes(lane.side) ||
      !knownStock(lane.stockId, site) || (lane.towards !== undefined && !vector(lane.towards, 3))) return false
  // Match laneGeometry's middle segment. A point on its axis cannot tell
  // left from right, even when the point is well beyond the end of the line.
  if (!loop && (lane.side === 'inside' || lane.side === 'outside')) {
    if (!lane.towards) return false
    const middle = Math.floor(pts.length / 2), a = pts[middle - 1]
    const left = v3.cross(normal, v3.normalize(v3.sub(pts[middle], a)))
    if (Math.abs(v3.dot(v3.sub(lane.towards, a), left)) < 1e-6) return false
  }
  return true
}

function validChecks(entries: TapeCheck[]) {
  if (!Array.isArray(entries)) return false
  const seen = new Set<string>()
  for (const c of entries) {
    // History can outlive a guide, calibration or floor height. Old checks
    // without an identity and basis are history only and never gain one here.
    if (!c || typeof c.label !== 'string' || !date(c.at) || !plane(c.plane) || !vector(c.X, 3) ||
        !nonnegative(c.measured) || !nonnegative(c.predicted) ||
        (c.displayed !== undefined && (!nonnegative(c.displayed) || c.displayed < c.predicted)) ||
        (c.greenLimit !== undefined && !positive(c.greenLimit)) ||
        (c.lineId !== undefined && !id(c.lineId)) ||
        (c.basis !== undefined && (typeof c.basis !== 'string' || !c.basis.trim() || !id(c.id) || !id(c.lineId))) ||
        (c.independent !== undefined && typeof c.independent !== 'boolean') ||
        (c.independent && (!c.basis || !c.calibration || !c.greenLimit || !c.displayed || !c.predicted)) ||
        (c.calibration !== undefined && !validCamera(c.calibration))) return false
    if (c.id !== undefined) {
      if (!id(c.id) || seen.has(c.id)) return false
      seen.add(c.id)
    }
  }
  return true
}

/** Pure validation shared by imports, active browser projects and native
 * plans. It never repairs a coordinate, invents a measurement or selects a
 * default for an invalid value. File handoff integrity is checked separately. */
export function planSafetyIssue(session: unknown): string | undefined {
  const t = session as SessionThing
  const a = t?.attributes, f = t?.features
  if (t?.definition !== 'retwin:session:1.0.0' || !id(t.thingId) || !id(t.policyId) ||
      typeof a?.name !== 'string' || typeof a.notes !== 'string' || !date(a.createdAt) || !date(a.updatedAt) ||
      profileById(a.profileId).id !== a.profileId || !['in', 'mm'].includes(a.units) || !f)
    return 'Check the project identity, profile and units.'
  const site = f.site?.properties, key = f.key?.properties, scene = key?.scene
  if (!positive(site?.floorToCenter) || !positive(scene?.floorToCenter) ||
      !close(site.floorToCenter, scene.floorToCenter) || !['cave', 'gallery', 'n/a'].includes(site.roomSide) ||
      !site.diameters || typeof site.diameters !== 'object' || Array.isArray(site.diameters) ||
      !Object.values(site.diameters).every(d => d === undefined || positive(d)))
    return 'Check the floor height, room side and reference dimensions.'
  if (!positive(key.tolerance?.green) || !positive(key.tolerance.yellow) || key.tolerance.yellow < key.tolerance.green)
    return 'Use positive tolerances and keep the yellow limit at least as large as the green target.'
  if (!validStock(site)) return 'Check the tape stock and measured roll width.'
  if (!unique(scene.shapes) || !scene.shapes.length || !scene.shapes.every(s => validShape(s, site)) ||
      (scene.floorOnly !== undefined && typeof scene.floorOnly !== 'boolean'))
    return 'Check the key dimensions, tape edge and clearance above the floor. Each shape needs a unique ID.'
  const map = f.tagMap?.properties
  if (!validTags(scene.tags, site.floorToCenter) || !validTags(map?.tags, site.floorToCenter) ||
      (map.surveyedAt !== undefined && !date(map.surveyedAt)))
    return 'Check the printed tag sizes, unique numbers and surveyed positions.'
  if (!validCamera(f.camera?.properties)) return 'Check the camera calibration.'
  const twin = f.twin?.properties
  if (!unique(twin?.scans) || !twin.scans.every(validScan) || !unique(twin.scans.flatMap(scan => scan.blobs)) ||
      (twin.datumToKey !== undefined && !rotation(twin.datumToKey)))
    return 'Check scan IDs, dimensions, calibration and alignment with the key.'
  const lines = f.layout?.properties?.lines, scans = new Set(twin.scans.map(m => m.id))
  if (!unique(lines)) return 'Each tape guide needs a unique ID.'
  for (let i = 0; i < lines.length; i++) if (!validLine(lines[i], site, scans))
    return 'Check guide ' + (i + 1) + '. Verify its points, surface, scan, tape width and side.'
  const checks = f.checks?.properties
  if (!Number.isFinite(checks?.trust) || checks.trust < 1 || checks.trust > 10 ||
      (checks.cycle !== undefined && !id(checks.cycle)) || !validChecks(checks.entries))
    return 'Check the measurement records, check IDs and calibration at capture.'
  if (a.handoff?.kind === 'plan') {
    // fieldCopy seeds a new room from scene.tags. A transferred seed must
    // never become a trusted survey just because its status was edited.
    const camera = f.camera.properties
    if (map.surveyedAt !== undefined || [...scene.tags, ...map.tags].some(tag => tag.status !== 'approx') ||
        camera.calibrated || camera.intrinsics !== undefined || camera.principal !== undefined ||
        checks.trust !== 1 || checks.entries.length || site.floorMap !== undefined || site.roomDrawing !== undefined)
      return 'A phone plan contains field observations. Export a fresh plan from the original project.'
  }
  const room = site.roomDrawing
  if (room !== undefined && (!validRoom(room) || typeof room.revision !== 'string' ||
    !/^[a-f0-9]{16}$/.test(room.revision))) return 'Invalid AR field record.'
  if (site.nativePlacement !== undefined && (a.handoff?.kind !== 'report' || site.floorMap ||
      checks.entries.length || !validPlacement(site.nativePlacement, lines))) return 'Invalid AR field record.'
  if (site.floorMap !== undefined) return mapIssue(site.floorMap, key.tolerance.green)
}
