import type { LayoutLine } from './session'
import { planCorners, type Transform } from './registration'

export interface NativePlacement extends Transform {
  platform:'ios'|'android'
  floorY:number
  method:'match'|'manual'
  count:number
  marks:{lineId:string;index:number;missMm:number}[]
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
      m.index < (floor.get(m.lineId) ?? 0))
}
