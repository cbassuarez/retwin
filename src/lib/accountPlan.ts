import { checkResult } from './checks'
import { planId, planRevision } from './lineage'
import { newSession, parseSession, type ScanMeta, type SessionThing } from './session'
import { sourcePriority } from './sourcePriority'
import { measuredStock, TAPE_STOCKS, type TapeStock } from './tape'

// Only pick validated scalar and fixed numeric array fields. In particular,
// neither a spread nor fieldCopy alone removes unknown keys from old imports.
function pick<T extends object, K extends keyof T>(record: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map(key => [key, record[key]])) as Pick<T, K>
}

function roll(stock: TapeStock): TapeStock {
  const base = TAPE_STOCKS.find(item => item.id === stock.basedOn)
  const { name, label } = measuredStock(stock.width * 1000)
  return {
    ...pick(stock, 'id', 'family', 'width', 'widthSigma', 'edgeRag', 'thickness', 'color',
      'finish', 'coreId', 'rollOd', 'uses'),
    basedOn: base?.id, modelId: base?.modelId, name, label, examples: base?.examples ?? '',
    colorName: base?.colorName ?? 'Custom',
  }
}

function scanGeometry(scan: ScanMeta, index: number): ScanMeta {
  const { keyFit, section, wallFit, sourceDimensions, sourceScale } = scan
  const warning = sourcePriority([scan])
  // Only the bundled exhibit can be reconstructed locally from a portable plan.
  const exhibit = /^scan-exhibit-v1-[a-f0-9]{16}$/.test(scan.id) && scan.name === 'Example exhibit'
  return {
    ...pick(scan, 'id', 'triangles', 'toKey', 'visible'),
    name: exhibit ? 'Example exhibit' : 'Scan ' + (index + 1), blobs: [],
    // Never turn a warning into a clean review, even for older custom text.
    reviewNote: warning && (warning.known ? warning.note :
      'The original floor or edges need a separate check. Preview only.'),
    wallFit: wallFit && pick(wallFit, 'start', 'end', 'span'),
    section: section && pick(section, 'cut', 'sourceHeight', 'contact'),
    keyFit: keyFit && {
      ...pick(keyFit, 'feature', 'center', 'normal', 'radius', 'rmsM', 'coverageDeg', 'points',
        'floorY', 'floorSpread', 'sideBalance'),
      calibration: keyFit.calibration && pick(keyFit.calibration, 'rawDiameter', 'diameter', 'scale'),
    },
    sourceDimensions: sourceDimensions && pick(sourceDimensions, 'points', 'measured'),
    sourceScale: sourceScale && {
      ...pick(sourceScale, 'factor', 'after', 'cut'),
      before: pick(sourceScale.before, 'points', 'measured'),
      previous: sourceScale.previous?.map(span => pick(span, 'points', 'measured')),
      extra: sourceScale.extra && pick(sourceScale.extra, 'points', 'measured'),
    },
  }
}

/** Project onto a fresh, importable plan both before upload and before storage.
 * Never send notes, recording names, field observations or source files. */
export function portableDesign(session: SessionThing): SessionThing {
  const result = checkResult(session)
  const { key, site, twin, layout } = session.features
  const lines = layout.properties.lines
  if (result.issue || result.fail || !lines.length || session.attributes.handoff?.kind === 'report')
    throw Error('Choose a valid layout with no failed checks.')
  const title = session.attributes.name.trim()
  if (title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) throw Error('Invalid design name.')
  const scans = twin.properties.scans
  // Setup seeds both the project title and the line labels with the source filename.
  const name = !title || scans.some(scan => scan.name.trim() === title) ? 'Untitled layout' : title
  const plan = newSession(session.attributes.profileId, name)
  plan.attributes.units = session.attributes.units
  const f = plan.features
  const { scene, tolerance } = key.properties
  const references = f.key.properties.scene.shapes
  const tags = scene.tags.map(tag => pick(tag, 'id', 'size', 'plane', 'center', 'angle', 'status',
    'sigma', 'measuredSize', 'measuredSizeSigma', 'centerSource'))
  f.key.properties = {
    tolerance: pick(tolerance, 'green', 'yellow'),
    scene: {
      ...pick(scene, 'floorToCenter', 'floorOnly'), tags,
      shapes: scene.shapes.map((shape, i) => ({
        ...pick(shape, 'id', 'kind', 'center', 'size', 'size2', 'rotation', 'tapeWidth', 'edge',
          'key', 'color', 'style', 'tapeWidthSigma', 'handSigma', 'edgeRag', 'contrast',
          'exactPolarity', 'twinSize', 'twinSizeSigma', 'stockId'),
        label: references.find(ref => ref.id === shape.id && ref.kind === shape.kind)?.label ?? 'Reference ' + (i + 1),
      })),
    },
  }
  f.tagMap.properties = { tags }
  const { diameters, customStock } = site.properties
  f.site.properties = {
    ...pick(site.properties, 'tapeWidth', 'floorToCenter', 'roomSide', 'tapeStockId', 'measuredTapeWidth'),
    diameters: pick(diameters, 'deg0', 'deg45', 'deg90'),
    customStock: customStock && roll(customStock),
  }
  f.twin.properties = { scans: scans.map(scanGeometry), datumToKey: twin.properties.datumToKey }
  f.layout.properties.lines = lines.map((line, i) => ({
    ...pick(line, 'id', 'plane', 'pts', 'scanId', 'source'),
    label: 'Line ' + (i + 1),
    lane: line.lane && { side: line.lane.side, stockId: line.lane.stockId, towards: line.lane.towards },
  }))
  plan.attributes.handoff = { kind: 'plan', planId: planId(session), revision: planRevision(plan) }
  return parseSession(JSON.stringify(plan))
}
