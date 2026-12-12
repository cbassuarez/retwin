import type { LayoutLine } from './session'
import { planCorners, type Transform } from './registration'
import { catalogue } from './tapeCatalogue'

export interface NativeMark {
  lineId:string
  index:number
  missMm:number
  // Absent on legacy reports. An empty roll ID identifies the exact issued
  // roll, including its caliper width; later rolls use catalogue IDs.
  rollId?:string
  tapeStockId?:string
  tapeWidth?:number
}

function validMarkTape(m:NativeMark) {
  const roll = m.rollId === undefined || m.rollId === '' ? undefined : catalogue.find(r=>r.id===m.rollId)
  if (m.rollId !== undefined && (typeof m.rollId !== 'string' || (m.rollId !== '' && !roll))) return false
  // Native inputs provide just rollId. Saved reports additionally retain the
  // width and stock actually used, rather than attributing old marks to a new roll.
  if (m.tapeStockId === undefined && m.tapeWidth === undefined) return true
  if (m.rollId === undefined || typeof m.tapeStockId !== 'string' ||
      !Number.isFinite(m.tapeWidth) || m.tapeWidth! <= 0 || m.tapeWidth! > 1) return false
  if (roll) return m.tapeStockId === roll.id && Math.abs(m.tapeWidth! - roll.width) < 1e-9
  return m.tapeStockId === 'measured' || catalogue.some(r=>r.id===m.tapeStockId)
}

export interface NativePlacement extends Transform {
  platform:'ios'|'android'
  floorY:number
  method:'match'|'manual'
  count:number
  marks:NativeMark[]
}

/** AR observations lack a frozen error prediction. They can record independent
 * misses for review, never mint a passing browser tape check. */
export function validPlacement(p:NativePlacement, lines:LayoutLine[]) {
  const floor = new Map<string, number>()
  for (const { id, plane, pts } of lines) {
    if (floor.has(id)) return false
    floor.set(id, plane === 'floor' ? pts.length : 0)
  }
  return !!p && ['ios','android'].includes(p.platform) && ['match','manual'].includes(p.method) &&
    [p.x,p.z,p.angle,p.floorY].every(v=>Number.isFinite(v)&&Math.abs(v)<1000) &&
    Math.abs(p.angle) <= Math.PI + 1e-6 &&
    Number.isInteger(p.count) && (p.method==='match'
      ? p.count>=3 && p.count<=planCorners(lines).source.length : p.count===0) &&
    Array.isArray(p.marks) && p.marks.length<=500 &&
    p.marks.every(m=>m && typeof m.lineId==='string' && Number.isInteger(m.index) && m.index>=0 &&
      Number.isFinite(m.missMm) && m.missMm>=0 && m.missMm<=1e6 &&
      m.index < (floor.get(m.lineId) ?? 0) && validMarkTape(m))
}
