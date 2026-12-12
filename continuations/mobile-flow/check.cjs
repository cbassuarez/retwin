
const {chromium}=require(process.env.PLAYWRIGHT_MODULE)
const path=require('node:path'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict')
const out=path.resolve(__dirname,'../../outputs')
const src=process.env.MOCK_URL||pathToFileURL(path.join(out,'Retwin-mobile.html')).href
async function main(){
 const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
 try {
 const p=await b.newPage({viewport:{width:1350,height:950},colorScheme:'light',reducedMotion:'reduce',hasTouch:true})
 p.setDefaultTimeout(3000)
 const errors=[]
 p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
 p.on('requestfailed',r=>{errors.push(r.url().slice(0,100));console.error('Failed request',r.url().slice(0,180),r.failure()?.errorText)})
 p.on('console',m=>{if(m.type()==='error'){errors.push(m.text().slice(0,110));console.error(m.text().slice(0,110),m.location().url?.slice(0,140))}})
 await p.goto(src)
 await p.waitForSelector('.wash')
 await p.evaluate(()=>document.fonts.ready)
 const capture=async (title,ids,theme='light')=>{
  await p.emulateMedia({colorScheme:theme})
  await p.evaluate(()=>document.querySelectorAll('#stage>section').forEach(el=>el.remove()))
  await p.evaluate(ids=>{document.getElementById('stage').insertAdjacentHTML('beforeend',ids.map(s=>'<section class="shell">'+renderView(s)+'</section>').join(''))},ids)
  await p.addStyleTag({content:'#stage>aside,#stage>main{display:none}#stage{gap:52px;padding:0;min-width:1350px}.shell{height:844px}'})
  await p.waitForTimeout(320)
  await p.screenshot({path:path.join(out,title+'.png'),animations:'disabled'})
 }
 await capture('Retwin-mobile',['saved','share','field'])
 await capture('Retwin-access',['settings','code','active'],'dark')
 await p.goto('about:blank')
 const go=async s=>{
   await p.locator('#phone [data-go="'+s+'"]').first().tap()
   if(s!=='eye')await p.waitForFunction(s=>current===s,s==='renameSave'?'saved':s)
 }
 for(const [w,h,theme] of [[390,844,'light'],[320,568,'dark'],[1100,780,'light']]){
  await p.emulateMedia({colorScheme:theme,reducedMotion:w===320?'reduce':'no-preference'})
  await p.setViewportSize({width:w,height:h})
  await p.goto(src)
  await p.waitForSelector('.wash')
  await p.evaluate(()=>document.fonts.ready)
  const results=await p.evaluate(()=>{
   const failures=[],scroll=[],short=[]
   for(const s of screens){
    show(s)
    document.querySelectorAll("#phone .screen *").forEach(el=>el.style.animation="none")
    for(const el of [document.querySelector('.screen'),...document.querySelectorAll('.screen .scroll')]){
      if(el.scrollWidth-el.clientWidth>1)failures.push([s,el.scrollWidth-el.clientWidth])
      if(el.scrollHeight-el.clientHeight>1)scroll.push([s,el.className,el.scrollHeight-el.clientHeight])
    }
    for(const el of document.querySelectorAll('#phone button')){
     if(Math.min(el.offsetWidth,el.offsetHeight)<44)short.push([s,el.innerText,el.offsetWidth,el.offsetHeight])
    }
   }
   active=false;nextJob=false;show('saved')
   return {failures,scroll,short}
  })
  console.log(w,JSON.stringify(results))
  assert.equal(results.failures.length,0)
  assert.equal(results.short.length,0)
  assert(results.scroll.every(([s,cls])=>cls==='scroll'&&!['field','print','pay'].includes(s)))
  if(w===1100) {await p.waitForTimeout(500); await p.screenshot({path:path.join(__dirname,'desktop.png')})}
  await go('camera')
  await p.evaluate(async()=>{
    for (const n of ['--photo','--grain','--bare','--soft']){
      const img=new Image()
      img.src=getComputedStyle(document.documentElement).getPropertyValue(n).match(/url\(['"]?([^'")]+)/)[1]
      await img.decode()
      if(!img.naturalWidth)throw Error('Missing '+n)
    }
  })
  if(w===390){await p.waitForTimeout(500);await p.screenshot({path:path.join(__dirname,'camera.png')})}
  await go('eye')
  assert.equal(await p.locator('.vision input').inputValue(),'0')
  await go('eye')
  await go('saved')
  if(w===320){await p.waitForTimeout(500);await p.screenshot({path:path.join(__dirname,'small.png')})}
  await go('rename');await p.locator('input#name').fill('Studio & <sample>');await go('renameSave')
  assert.equal(await p.locator('#phone h1').innerText(),'Studio & <sample>')
  await go('checks');await go('saved');await go('share')
  for (const f of ['report','plan','print','backup']){await go(f);if(f==='print'){
    if(w===320)await p.screenshot({path:path.join(__dirname,'small-print.png')})
    assert.equal(await p.locator('.sample-link').getAttribute('href'),'./Retwin-field-sheet.pdf')}await go('handoff');await go('share')}
  await go('projects');await go('second');await go('field');await go('terms');await go('field')
  if(w===320)await p.screenshot({path:path.join(__dirname,'small-field.png')})
  await go('pay');await go('operator');await go('assigned');await go('code');await go('active');await go('second');await go('camera2');await go('projects')
  await go('settings');await go('recover');await go('email');await go('code');await go('active');await go('projects')
  if(w>749){await p.locator('.theme').click();assert.equal(await p.evaluate(()=>isDark()),true)}
  await p.goto('about:blank')
 }
 assert.equal(errors.length,0)
 console.log('All interaction paths passed')
 }finally{await b.close()}
}
main().catch(e=>{console.error(String(e).slice(0,400));process.exitCode=1})

