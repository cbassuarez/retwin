import { validRoom, type RoomOutline } from '../../src/lib/roomDrawing'
import { witnessIndices } from '../../src/lib/roomControl'
import { deriveBaseline } from '../../src/lib/roomGuide'
import { planRevision, reportChecksum } from '../../src/lib/lineage'
import { validPlacement, type NativePlacement } from '../../src/lib/nativePlacement'
import { recommend as propose } from '../../src/lib/registration'
import { canReplaceLayoutStock, parseSession, replaceLayoutStock } from '../../src/lib/session'
import { planSafetyIssue } from '../../src/lib/planSafety'
import { clearsCameraRim } from '../../src/lib/cameraStock'
import { sourcePriority } from '../../src/lib/sourcePriority'
import { stockById, laneGeometry, tapeColorName } from '../../src/lib/tape'
import { catalogue, modelFor, nominalStock } from '../../src/lib/tapeCatalogue'

/** Every native entry point requires a current phone export. Backups, active
 * field jobs and reports can contain evidence for a different camera or site. */
function readPlan(text: string, rollId = '') {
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
  // Always start from the validated issued file. The empty identifier
  // restores the exact original, including any measured width. Only an ID
  // in our bundled catalogue can request a different material.
  if (rollId !== '') {
    const roll = catalogue.find(item=>item.id===rollId)
    if (!roll || !canReplaceLayoutStock(session)) throw Error()
    replaceLayoutStock(session,roll,{preserveReference:true})
    if (planSafetyIssue(session) || !clearsCameraRim(session)) throw Error()
  }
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
  return { session, lanes, binding, handoff: h, reportRevision:rollId ? planRevision(session) : h.revision }
}

export function planBinding(text: string) {
  try { return readPlan(text).binding } catch { return '' }
}

export function validPlan(text: string) {
  return !!planBinding(text)
}

// Both native pickers group variants by model, then width and ink. Widths
// stay in meters until display, and colors are the same sRGB bytes as web.
export function nativeTapeOptions(text:string) {
  try {
    const { session, lanes } = readPlan(text)
    const { units } = session.attributes
    if (!canReplaceLayoutStock(session)) return JSON.stringify({units,options:[]})
    const site = session.features.site.properties
    const stock = stockById(site.tapeStockId,site.customStock)
    const base = nominalStock(stock)
    const origin = base && modelFor(base)
    const options = [{
      id:'',model:'original',brand:origin?.brand ?? '',name:origin?.name ?? stock.name,
      width:lanes[0].width,colorName:tapeColorName(stock),color:stock.color,preferred:true,
    }, ...catalogue.map(roll=>{
      const model = modelFor(roll)!
      return {id:roll.id,model:model.id,brand:model.brand,name:model.name,width:roll.width,
        colorName:tapeColorName(roll),color:roll.color,preferred:roll.colorName===model.preferred}
    })]
    return JSON.stringify({units,options})
  } catch { return '{"units":"mm","options":[]}' }
}

export function nativeLanes(text: string, rollId = '') {
  try {
    const { lanes, session, reportRevision } = readPlan(text,rollId)
    if (rollId) Object.assign(lanes[0], {reportRevision})
    const reviewNote = sourcePriority(session.features.twin.properties.scans)?.note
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

export function nativeReport(planText:string, observationText:string, expectedBinding:string, rollId = '') {
  try {
    const { session: s, binding, reportRevision, handoff: { planId, revision } } = readPlan(planText,rollId)
    if (binding !== expectedBinding) return ''
    const p:NativePlacement & {room?:RoomOutline} = JSON.parse(observationText)
    const f = s.features
    if (!validPlacement(p,f.layout.properties.lines)) return ''
    const {platform,x,z,angle,floorY,count,method} = p
    const issued = p.marks.some(m=>m.rollId === '') ? readPlan(planText) : undefined
    f.site.properties.nativePlacement = {platform,x,z,angle,floorY,count,method,
      marks:p.marks.map(({lineId,index,missMm,rollId:markRoll})=>{
        const mark = {lineId,index,missMm}
        // Legacy clients did not identify each measurement's roll. Preserve
        // those marks without guessing; new clients bind every mark explicitly.
        if (markRoll === undefined) return mark
        if (markRoll !== '') {
          const stock = catalogue.find(r=>r.id===markRoll)!
          return {...mark,rollId:markRoll,tapeStockId:stock.id,tapeWidth:stock.width}
        }
        const lane = issued!.lanes.find(l=>l.id===lineId)!
        const source = issued!.session.features
        const line = source.layout.properties.lines.find(l=>l.id===lineId)!
        return {...mark,rollId:'',tapeStockId:stockById(line.lane?.stockId ?? source.site.properties.tapeStockId,
          source.site.properties.customStock).id,tapeWidth:lane.width}
      })}
    if (p.room !== undefined) {
      if (!validRoom(p.room)) return ''
      const {floors,walls} = p.room
      f.site.properties.roomDrawing = {floors,walls,revision:reportRevision}
    }
    f.checks.properties = {entries:[],trust:1}
    const jobId = s.thingId
    s.thingId = s.policyId = 'retwin:'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
    s.attributes.handoff = {kind:'report',planId,revision,reportRevision,
      jobId,reportedAt:new Date().toISOString(),checksum:''}
    s.attributes.handoff.checksum = reportChecksum(s)
    const text = JSON.stringify(s)
    parseSession(text)
    return text
  } catch { return '' }
}
