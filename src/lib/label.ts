import { TAPE_STOCKS, measureRoll, stockById, type TapeStock } from './tape'
import { tapeModels } from './tapeCatalogue'

const key='retwin.remembered-roll.v1'
export function rememberRoll(stock:TapeStock){
  try{localStorage.setItem(key,JSON.stringify({id:stock.basedOn??stock.id,width:stock.basedOn?stock.width:undefined}))}catch{/* Storage is optional. */}
}
export function lastRoll(){
  try{
    const saved=JSON.parse(localStorage.getItem(key)??'null')
    const st=TAPE_STOCKS.find(s=>s.id===saved?.id)
    if(st)return saved.width && Number.isFinite(saved.width) ? measureRoll(st,saved.width) : st
  }catch{/* Use the catalogue default on first use or invalid data. */}
  return stockById(undefined)
}

// Only offer a single compatible product and nominal width. In particular,
// "2 in" on a US roll could mean 48 or 50.8 mm. Never choose between them here.
export function readLabel(text:string){
  const id=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
  const compact=id(text)
  const matches=tapeModels.filter(m=>compact.includes(id(m.brand+m.name)) ||
    (m.brand!=='Unbranded' && compact.includes(id(m.name)) && id(m.name).length>=6) ||
    (m.id==='scotchblue' && /scotchblue|3m2090/.test(compact)) ||
    (m.id==='frogtape'&&compact.includes('frogtape')) ||
    (m.id==='p665'&&/shurtapep?665/.test(compact)))
  if(matches.length!==1)return
  const widths=[...text.matchAll(/\b(\d{1,3}(?:[.,]\d+)?)\s*mm\b/gi)].map(m=>Number(m[1].replace(',','.')))
  if(new Set(widths).size!==1)return
  const candidates=TAPE_STOCKS.filter(s=>s.modelId===matches[0].id&&Math.abs(s.width*1000-widths[0])<.01)
  if(candidates.length===1)return candidates[0]
  const inks=candidates.filter(s=>compact.includes(id(s.colorName)))
  if(inks.length===1)return inks[0]
}

export async function scanLabel(photo:File){
  const {createWorker,OEM,PSM}=await import('tesseract.js')
  const base=new URL('./roll-reader/',location.href).href
  const worker=await createWorker('eng',OEM.LSTM_ONLY,{workerPath:base+'worker.min.js',corePath:base+'core.js',langPath:base,workerBlobURL:false,cacheMethod:'none', errorHandler:()=>{}})
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT})
    const image=await createImageBitmap(photo)
    const canvas=document.createElement('canvas')
    try{
      const scale=Math.min(1,1900/Math.max(image.width,image.height))
      canvas.width=image.width*scale; canvas.height=image.height*scale
      canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
    }finally{image.close()}
    const {data}=await worker.recognize(canvas)
    return data.confidence>=55 ? readLabel(data.text) : undefined
  }finally{await worker.terminate()}
}
