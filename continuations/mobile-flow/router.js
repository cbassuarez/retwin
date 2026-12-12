
const phone=document.getElementById('phone')
const tabs=[
 ['camera','In the room',['camera']],
 ['saved','Job saved',['saved','checks','rename']],
 ['share','Share or export',['share','handoff',...Object.keys(files)]],
 ['projects','Saved jobs',['projects','second','camera2']],
 ['field','Get Field',['field','pay','operator','assigned','terms']],
 ['settings','Activate & recover',['settings','code','email','recover','active']]
]
const screens=tabs.flatMap(t=>t[2])
const over=s=>['camera','saved','second','camera2'].includes(s)
const renderView=s=>status(over(s))+`<div class="screen ${s==='field'?'pay':s==='second'||s==='camera2'?'saved':s}">${page(s)}</div>`
let current='',lastOpacity=100
const esc=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function show(s){
 if(!screens.includes(s)) s='saved'
 if (s==='field'&&current!=='pay'&&current!=='terms'&&current!=='code'&&current!=='field')from=['second','settings'].includes(current)?current:'projects'
 if (s==='code') prev=['operator','assigned','field','settings','email'].includes(current)?current:'settings'
 if (Object.hasOwn(files,s)) file=s
 if(s==='second'||s==='camera2')nextJob=true
 if(s==='projects')nextJob=false
 if(s==='active')active=true
 current=s
 document.getElementById('index').innerHTML=tabs.map(([to,label,ids],i)=>`<button type="button" data-go="${to}" aria-current="${ids.includes(s)}"><span>0${i+1}</span>${label}${icon('arrow-right')}</button>`).join('')
 phone.innerHTML=renderView(s)
 const screen=phone.querySelector('.screen')
 screen.tabIndex=-1
 screen.focus({preventScroll:true})
 if(s==='rename')document.getElementById('name').select()
 if(s==='camera'){
  const art=phone.querySelector('.art')
  art.style.backgroundImage='var(--bare)'
  art.innerHTML='<div class="layer"></div>'
  fade(shown)
 }
}
function fade(v){
 shown=Number(v)
 if(shown)lastOpacity=shown
 const box=phone.querySelector('.vision')
 box.querySelector('input').value=shown
 box.querySelector('span').textContent=shown+'%'
 box.querySelector('button').innerHTML=icon(shown?'eye':'eye-off')
 box.querySelector('button').setAttribute('aria-label',shown?'Hide twin':'Show twin')
 phone.querySelector('.layer').style.opacity=shown/100
}
function go(s){
 if(s==='eye'){fade(shown?0:lastOpacity);return}
 if(s==='renameSave'){
  const input=document.getElementById('name')
  if(!input.value.trim()){input.focus();return}
  name=esc(input.value.trim())
  s='saved'
 }
 if(location.hash==='#'+s)show(s)
 else location.hash=s
}
const prefers=matchMedia('(prefers-color-scheme: dark)')
const isDark=()=>document.documentElement.className==='isdark'||(document.documentElement.className!=='islight'&&prefers.matches)
function reflect(){document.querySelector('.theme').innerHTML=isDark()?icon('sun')+'Use light appearance':icon('moon')+'Use dark appearance'}
document.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!b)return
 if(b.dataset.go)go(b.dataset.go)
 if(b.dataset.action==='theme'){
  document.documentElement.className=isDark()?'islight':'isdark'
  reflect()
 }
})
phone.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='name'&&!e.isComposing)go('renameSave')})
phone.addEventListener('input',e=>{if(e.target.type==='range')fade(e.target.value)})
prefers.addEventListener('change',reflect)
reflect()
window.addEventListener('hashchange',()=>show(location.hash.slice(1)))
show(location.hash.slice(1))

