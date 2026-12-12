import { witnessIndices } from '../../src/lib/roomControl'
import { deriveBaseline } from '../../src/lib/roomGuide'
import { reportChecksum } from '../../src/lib/lineage'
import { validPlacement, type NativePlacement } from '../../src/lib/nativePlacement'
import { recommend as propose } from '../../src/lib/registration'
import { parseSession } from '../../src/lib/session'
import { stockById, laneGeometry } from '../../src/lib/tape'

/** Every native entry point requires a current phone export. Backups, active
 * field jobs and reports can contain evidence for a different camera or site. */
function readPlan(text: string) {
  if (typeof text !== 'string' || text.length > 8 * 1024 * 1024) throw Error()
  const session = parseSession(text)
  const { features: f, attributes: { handoff: h }, thingId } = session
  if (h?.kind !== 'plan' || !thingId.trim() || thingId.length > 256 || session.policyId !== thingId ||
      thingId === h.planId || f.tagMap.properties.surveyedAt !== undefined ||
      f.camera.properties.calibrated || f.camera.properties.principal !== undefined ||
      f.checks.properties.trust !== 1) throw Error()
  const lines = f.layout.properties.lines
  if (!lines.some(l => l.plane === 'floor') || lines.length > 2048 ||
      lines.reduce((size, l) => size + l.pts.length, 0) > 100000) throw Error()
  const site = f.site.properties
  const stock = stockById(site.tapeStockId, site.customStock)
  const lanes = lines.map(({ id, label, plane, pts, lane }) => {
    const width = lane?.stockId && lane.stockId !== stock.id ? stockById(lane.stockId, site.customStock).width :
      site.measuredTapeWidth ?? site.tapeWidth ?? stock.width
    const side = lane?.side ?? 'center'
    if (!Number.isFinite(width) || width <= 0 || width > 1 || !['inside','outside','left','right','center'].includes(side)) throw Error()
    const { band } = laneGeometry(pts, plane, side, width, lane?.towards)
    for (const path of [pts, ...band]) {
      if (path.length !== pts.length || path.some(p => !p.every(v => Number.isFinite(v) && Math.abs(v) < 1000) ||
          (plane === 'floor' && Math.abs(p[1] + site.floorToCenter) > 1e-6))) throw Error()
    }
    const color = (lane?.stockId ? stockById(lane.stockId, site.customStock) : stock).color
    return { id, label, plane, pts, band, width, side, color }
  })
  // Capture this once at import. Identical geometry can belong to different jobs.
  const binding = JSON.stringify([h.planId, h.revision, thingId])
  return { session, lanes, binding, handoff: h }
}

export function planBinding(text: string) {
  try { return readPlan(text).binding } catch { return '' }
}

export function validPlan(text: string) {
  return !!planBinding(text)
}

export function nativeLanes(text: string) {
  try {
    const { lanes, session } = readPlan(text)
    const reviewNote = session.features.twin.properties.scans.find(scan => scan.reviewNote)?.reviewNote
    if (reviewNote) Object.assign(lanes[0], { reviewNote })
    const points = lanes.filter(l=>l.plane==='floor').flatMap(l=>{
      const start = l.pts[0], end = l.pts[l.pts.length-1]
      const closed = l.pts.length > 3 && Math.hypot(start[0]-end[0],start[1]-end[1],start[2]-end[2]) < .001
      return (closed ? l.pts.slice(0,-1) : l.pts).map(([x,,z])=>({x,z}))
    })
    const frame = deriveBaseline(points)
    if (frame) {
      const {a,b,span,tall,clearance} = frame
      const spots = witnessIndices({...frame,corners:points}).map(i=>points[i])
      Object.assign(lanes[0], {baseline:{a,b,span,tall,clearance,spots}})
    }
    return JSON.stringify(lanes)
  } catch { return '[]' }
}

export function recommend(text: string, observations: string) {
  if (validPlan(text)) return propose(text, observations)
  return JSON.stringify({state:'no-match', reason:'Open a fresh phone plan.', count:0, errorMm:0, x:0, z:0, angle:0})
}

export function nativeReport(planText:string, observationText:string, expectedBinding:string) {
  try {
    const { session: s, binding, handoff: { planId, revision } } = readPlan(planText)
    if (binding !== expectedBinding) return ''
    const p:NativePlacement = JSON.parse(observationText)
    const f = s.features
    if (!validPlacement(p,f.layout.properties.lines)) return ''
    const {platform,x,z,angle,floorY,count,method} = p
    f.site.properties.nativePlacement = {platform,x,z,angle,floorY,count,method,
      marks:p.marks.map(({lineId,index,missMm})=>({lineId,index,missMm}))}
    f.checks.properties = {entries:[],trust:1}
    const jobId = s.thingId
    s.thingId = s.policyId = 'retwin:'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
    s.attributes.handoff = {kind:'report',planId,revision,reportRevision:revision,
      jobId,reportedAt:new Date().toISOString(),checksum:''}
    s.attributes.handoff.checksum = reportChecksum(s)
    const text = JSON.stringify(s)
    parseSession(text)
    return text
  } catch { return '' }
}
