import { useState } from 'react'
import { checkMark } from '../lib/roomControl'
import type { RoomGuide } from '../lib/roomGuide'
import { measure, metres, type Units } from '../lib/units'
import { ChevronLeft, ChevronRight } from './icons'

type Reading = { fromA:string; fromB:string; positive?:boolean }
const blank = ():Reading => ({fromA:'',fromB:''})

function Diamond({double}:{double:boolean}) {
  return <svg width="23" height="23" viewBox="-12 -12 24 24" aria-hidden="true" fill="none" stroke="#ac4708" strokeWidth="1.8">
    <path d="M0 -10 L10 0 0 10 -10 0 Z"/>
    {double && <path d="M0 -5 L5 0 0 5 -5 0 Z"/>}
  </svg>
}

export function RoomChecks({plan,spots,unit,limit,back,diagram}:{
  plan:RoomGuide; spots:number[]; unit:Units; limit:number; back:()=>void
  diagram:(active:number,select:(n:number)=>void)=>React.ReactNode
}) {
  const [span,setSpan] = useState('')
  const [active,select] = useState(0)
  const [readings,record] = useState(()=>spots.map(blank))
  const reading = readings[active]
  const edit = (patch:Partial<Reading>) => record(old=>old.map((r,i)=>i===active ? {...r,...patch} : r))
  const len = (v:number) => measure(v,unit,unit==='mm'?1:3)
  const convert = (s:string) => metres(Number(s),unit)
  const measured = convert(span)
  const threshold = measure(limit,unit,unit==='mm'?2:3)
  const spanOff = !!span && (!(measured>0) || Math.abs(measured-plan.span)>limit)
  const checks = readings.map((r,i)=>!span || spanOff || !r.fromA || !r.fromB || r.positive===undefined ? null :
    checkMark(plan,plan.corners[spots[i]],measured,convert(r.fromA),convert(r.fromB),r.positive))
  const result = checks[active]
  const complete = checks.every(c=>c?.ok)
  const warning = checks.some(c=>c?.ok && c.error>limit)
  const choices = plan.tall ? ['Left of A–B','Right of A–B'] : ['Above A–B','Below A–B']
  const reversed = (plan.tall ? plan.corners[spots[active]].x<plan.a.x : plan.corners[spots[active]].z<plan.a.z) === reading.positive
  const direction = (v:number, negative:string, positive:string) =>
    Math.abs(v)<.0001 ? '' : len(Math.abs(v))+' '+(v<0 ? negative : positive)
  return <div className="rg-verify">
    <div className="rg-row">
      <button className="rg-back" onClick={back}><ChevronLeft/>Back to layout</button>
      <button className="rg-back" onClick={()=>{setSpan('');record(spots.map(blank));select(0)}}>Clear readings</button>
    </div>
    <h3>Check placement</h3>
    <p>Set A and B with a tape measure, independently of AR. Measure to the centre of each projected diamond.</p>
    <label className="rg-span">
      <span>A to B <small>Plan {len(plan.span)}</small></span>
      <input className="num" aria-label={'Measured A to B in '+unit} type="number" min="0" step="any" inputMode="decimal"
        value={span} placeholder={unit} onChange={e=>{
          if (readings.some(r=>r.fromA || r.fromB)) record(spots.map(blank))
          setSpan(e.target.value)
        }}/>
    </label>
    {spanOff && <p className="rg-issue" role="alert">A–B is off by {len(Math.abs(measured-plan.span))}. Reset both marks and take fresh readings.</p>}
    <div className="rg-select" role="group" aria-label="Checkpoint">
      {spots.map((n,i)=><button key={n} aria-pressed={active===i} onClick={()=>select(i)}>
        <Diamond double={!!i}/>{i?'Double':'Single'} · {n+1}
      </button>)}
    </div>
    {diagram(active,select)}
    <p>Which side is the mark on in this view?</p>
    <div className="rg-select" role="group" aria-label="Side of the physical mark">
      {choices.map((label,i)=><button key={label} aria-pressed={reading.positive===!!i} onClick={()=>edit({positive:!!i})}>{label}</button>)}
    </div>
    <div className="rg-pair" key={active}>
      {(['fromA','fromB'] as const).map((key,i)=><label key={key}>From {i?'B':'A'} · {unit}
        <input className="num" type="number" min="0" step="any" inputMode="decimal" disabled={!span || spanOff} placeholder="Measured"
          value={reading[key]} onChange={e=>edit({[key]:e.target.value})}/>
      </label>)}
    </div>
    <div aria-live="polite">
      {result && (!result.ok ? <p className="rg-issue">{result.reason}</p> : reversed ?
        <p className="rg-issue">The mark is on the opposite side of A–B. Check the orientation before moving it.</p> :
        <div className="rg-move" data-warning={result.error>limit}>
          <svg viewBox="-23 -23 46 46" width="46" height="46" aria-hidden="true">
            <circle r="21" fill="white" stroke="currentColor" opacity=".6"/>
            {result.error>.00015 ? <path d="M-14 0 H14 M6 -8 L14 0 6 8" strokeWidth="2.5" fill="none" stroke="currentColor"
              transform={'rotate('+Math.atan2(result.dz,result.dx)*180/Math.PI+')'}/> : <circle r="3" fill="currentColor"/>}
          </svg>
          <div><strong>{len(result.error)} from target</strong>
            <p>{result.error<=limit ? 'Within '+threshold+' at this point.' :
              'On the plan, move '+[direction(result.dx,'left','right'),direction(result.dz,'up','down')].filter(Boolean).join(' and ')+'.'}</p>
          </div>
        </div>)}
      {complete && <p>{warning ? 'Recheck both spots before taping. Treat any disagreement as a reason to inspect the placement.' :
        'These readings cover only the measured spots. Check other corners as you go.'}</p>}
    </div>
    {spots.length>1 && <button className="rg-launch" onClick={()=>select(1-active)}>
      {active?'Review single diamond':'Check double diamond'} <ChevronRight/>
    </button>}
  </div>
}
