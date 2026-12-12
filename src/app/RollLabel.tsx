import { t as tr } from '../i18n'
import { useRef,useState } from 'react'
import { ScanLine } from 'lucide-react'
import { scanLabel } from '../lib/label'
import type { TapeStock } from '../lib/tape'

export function RollLabel({select}:{select:(stock:TapeStock)=>void}){
  const input=useRef<HTMLInputElement>(null)
  const [busy,setBusy]=useState(false)
  const [stock,suggest]=useState<TapeStock>()
  const [status,message]=useState('')
  async function read(file?:File){
    if(!file||busy)return
    setBusy(true);suggest(undefined);message('Reading the label on this device…')
    try{
      const st=await scanLabel(file)
      suggest(st);message(st?'Does this match your roll?':'Show the model and width in mm together, or choose a roll below.')
    }catch{message('Couldn’t read this label. Choose your roll below.')}
    finally{setBusy(false)}
  }
  return <div className="sp-ocr">
    <input ref={input} type="file" hidden capture="environment" accept="image/*" onChange={e=>{void read(e.target.files?.[0]);e.target.value=''}}/>
    <button disabled={busy} onClick={()=>input.current?.click()}><ScanLine size={19}/> {tr("Scan roll label")}</button>
    <span role="status">{tr(status)}</span>
    {stock&&<button onClick={()=>{select(stock);suggest(undefined);message('Roll selected.')}}>{tr('Use {name}', {name:stock.name})}</button>}
  </div>
}
