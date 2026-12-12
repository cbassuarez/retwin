import { t as tr } from '../i18n'
import { useSelectionStrip } from './selectionStrip'
import { X } from 'lucide-react'
import type { LaneSide } from '../lib/tape'

export function EdgeTools({side='center',onClose,onEdge,toggle,excluded=false}:{
  side?:LaneSide;onClose:()=>void;onEdge:(s:LaneSide)=>void;toggle?:()=>void;excluded?:boolean
}){
  const strip = useSelectionStrip(side)
  return <section className="sp-edge">
    <header><strong>{excluded?tr("Hidden tape"):tr("Follow this edge")}</strong>
      <button aria-label={tr("Done editing edge")} onClick={onClose}><X size={19}/></button></header>
    {!excluded&&<div role="group" aria-label={tr("Tape position")}>
      {(['left','center','right'] as const).map((s,i)=>
        <button key={s} aria-pressed={s===side} onClick={()=>onEdge(s)}>
          <svg viewBox="0 0 50 22" width="44" height="22" aria-hidden>
            <path d={'M'+(9+8*i)+' 1h16v20h-16Z'} fill="currentColor" opacity=".28"/>
            <path d="M25 0v22" stroke="currentColor" strokeWidth="1.8"/>
          </svg>{[tr("Left"),tr("Center"),tr("Right")][i]}{side === s && strip}</button>)}
    </div>}
    {toggle&&<button className="sp-link" onClick={toggle}>{excluded?tr("Restore tape"):tr("Leave out this line")}</button>}
  </section>
}
