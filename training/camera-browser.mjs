// Run against a local production preview with Playwright installed. Optionally
// point RETWIN_TEST_PLY at the same Open3D PCL fragment as pointImport.test.ts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname), 'Use a loopback preview')
url.hash='start'
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
const errors = []

// No fabricated tape or stored project from a preview, even after a simulated lock.
const counts = page => page.evaluate(async () => {
  if (!(await indexedDB.databases()).some(db => db.name==='retwin')) return {}
  const db = await new Promise((resolve,reject) => {
    const op=indexedDB.open('retwin')
    op.onsuccess=()=>resolve(op.result)
    op.onerror=()=>reject(op.error)
  })
  try {
    const entries=await Promise.all(['things','blobs'].map(store=>new Promise((resolve,reject)=>{
      const op=db.transaction(store).objectStore(store).count()
      op.onsuccess=()=>resolve([store,op.result])
      op.onerror=()=>reject(op.error)
    })))
    return Object.fromEntries(entries.filter(([,n])=>n))
  } finally {db.close()}
})

async function exercise(touch) {
  const name=touch?'390×844 touch, dark, reduced motion':'1320×940 mouse, light'
  const page=await browser.newPage({
    viewport:touch?{width:390,height:844}:{width:1320,height:940}, locale:'en-US',
    hasTouch:touch,isMobile:touch,colorScheme:touch?'dark':'light',reducedMotion:touch?'reduce':'no-preference',
  })
  const cdp=await page.context().newCDPSession(page)
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.location().url+' '+m.text())})
  page.on('download',()=>errors.push('Unexpected plan export'))
  await page.route('**/*',route=>{
    const req=route.request(),dst=new URL(req.url())
    if(/^https?:$/.test(dst.protocol)&&(dst.origin!==url.origin||!['GET','HEAD'].includes(req.method()))){
      errors.push('Unexpected request '+req.method()+' '+dst.origin)
      return route.abort()
    }
    return route.continue()
  })
  const root=page.locator('dialog.rc-preview[open] .rc-sim')
  const rc=key=>root.locator('.rc-'+key)
  const click=l=>touch?l.tap():l.click()
  const button=name=>page.getByRole('button',{name,exact:true})
  const press=key=>click(rc(key))
  const state=(key,value)=>root.and(page.locator('[data-'+key+'="'+value+'"]')).waitFor()
  const placed=async()=>{
    await state('tray',false)
    await state('blocked',false)
    await rc('ring').waitFor()
  }
  const ready=async(source)=>{
    await state('source',source)
    await state('tray',true)
    await rc('tray:enabled').waitFor()
    assert.match(await rc('simulation').innerText(),/Simulation only/)
    assert.equal(await rc('accept').innerText(),'Preview on grid')
    assert(await rc('slider').isHidden())
    assert(await rc('thumbnail').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((x,i)=>i%4===3&&x>0)))
  }
  const mid=async l=>{
    const b=await l.boundingBox()
    return [b.x+b.width/2,b.y+b.height/2]
  }
  let lastTouch
  const pointer=async (type,[x,y]=[])=>{
    if(touch){
      if(type==='End'){
        // Finish the drag at rest. A synthetic fling can consume the next button tap.
        await page.waitForTimeout(150)
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[lastTouch]})
      }else lastTouch={x,y,id:1}
      await cdp.send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:type==='End'?[]:[lastTouch]})
      return
    }
    if(type==='End')return page.mouse.up()
    await page.mouse.move(x,y)
    if(type==='Start')await page.mouse.down()
  }
  const close=async()=>{await press('exit');await root.waitFor({state:'detached'})}
  const location=()=>rc('ring').evaluate(el=>[el.style.left,el.style.top])
  // Inspect the rendered overlay within its frame before WebGL clears the
  // drawing buffer. This excludes DOM labels and the simulated backdrop.
  const pixels=()=>rc('scene').evaluate(c=>new Promise(resolve=>requestAnimationFrame(()=>{
    const copy=document.createElement('canvas')
    copy.width=c.width
    copy.height=c.height
    const ctx=copy.getContext('2d')
    ctx.drawImage(c,0,0)
    const bytes=ctx.getImageData(0,0,c.width,c.height).data
    let hash=0
    for(const byte of bytes)hash=Math.imul(hash,31)+byte|0
    resolve(hash)
  })))
  const fade=async()=>{
    const before=await location()
    const hashes=[]
    for(const n of ['0%','100%']){
      await press('eye')
      assert.equal(await rc('percent').innerText(),n)
      if(!touch)await page.waitForTimeout(300)
      hashes.push(await pixels())
      await rc('ring').waitFor()
      assert.deepEqual(await location(),before)
    }
    assert.notEqual(hashes[0],hashes[1],'Visibility must change the rendered camera overlay')
  }
  let stage='example'
  try {
    await page.goto(url.href)
    assert.equal(await page.locator('script[src*="@vite/client"]').count(),0,'Test the production build')
    await button('Try an example').waitFor()
    const stores=await counts(page)
    const example=new URL(url)
    example.searchParams.set('example','room')
    await page.goto(example.href)
    if(touch)await click(button('Choose tape'))
    await click(button('Preview placement'))
    await ready('mesh')
    stage='tray to grid'
    const b=await root.boundingBox(), scale=Math.max(b.width/390,b.height/845)
    const tray=await mid(rc('tray'))
    await pointer('Start',tray)
    await pointer('Move',[tray[0],tray[1]-45])
    await rc('lift').waitFor()
    await pointer('Move',[b.x+b.width/2,b.y+b.height/2+100*scale+66])
    await placed()
    await state('grab','offset')
    await rc('loupe').waitFor()
    assert(await rc('accept').isDisabled())
    await pointer('End')
    await rc('accept:enabled').waitFor()
    assert.equal(await rc('accept').innerText(),'Lock position')
    stage='appearance'
    const anchor=await location()
    const images=new Set()
    for(const style of ['surface','wireframe','splat']){
      await press('appearance')
      const choice=root.locator('button[data-style="'+style+'"]')
      await click(choice)
      await rc('shade').waitFor({state:'hidden'})
      assert.equal(await choice.getAttribute('aria-pressed'),'true')
      assert.deepEqual(await location(),anchor)
      images.add(await rc('thumbnail').evaluate(c=>c.toDataURL()))
    }
    assert.equal(images.size,3)
    stage='direct wall grab'
    const [x,y]=await mid(rc('ring'))
    await pointer('Start',[x,y-94*scale])
    await state('grab','direct')
    await pointer('Move',[x+39,y-94*scale])
    await placed()
    assert(await rc('loupe').isHidden())
    await pointer('End')
    await rc('accept:enabled').waitFor()
    assert.notDeepEqual(await location(),anchor)
    stage='offset target'
    const ring=await mid(rc('ring'))
    await pointer('Start',ring)
    await state('grab','offset')
    await pointer('Move',[ring[0]-36,ring[1]+2])
    await rc('loupe').waitFor()
    await pointer('End')
    await rc('accept:enabled').waitFor()
    stage='invalid drop'
    const prior=await location()
    await pointer('Start',await mid(rc('ring')))
    await pointer('Move',[b.x+b.width/2,b.y+b.height*.22])
    await state('blocked',true)
    assert(await rc('accept').isDisabled())
    assert(await rc('ring').isHidden())
    await pointer('End')
    await placed()
    await rc('accept:enabled').waitFor()
    assert.deepEqual(await location(),prior)
    assert.equal(await rc('accept').innerText(),'Lock position')
    stage='change the live roll'
    const beforeRoll=await location()
    const previousPixels=await pixels()
    await press('roll')
    const picker=page.locator('.tape-gate')
    await click(picker.locator('button.width-sample[aria-pressed="false"]').first())
    await click(button('Use this roll'))
    await picker.waitFor({state:'hidden'})
    await rc('accept:enabled').waitFor()
    await placed()
    assert.deepEqual(await location(),beforeRoll)
    assert.notEqual(await pixels(),previousPixels,'New tape width must redraw, preserving the snap')
    stage='visibility'
    await fade()
    stage='lock, tape and reset'
    await press('accept')
    await state('step','tape')
    assert(await rc('tray').isHidden())
    assert(await rc('slider').isHidden())
    await state('brief',true)
    assert.equal(await rc('accept').innerText(),'Start taping')
    assert.match(await rc('brief').innerText(),/tripod/)
    assert.equal(await rc('distance').innerText(),'—')
    assert.equal(await rc('verdict').innerText(),'Visual check only')
    await press('accept')
    await rc('slider').waitFor()
    assert.equal(await rc('percent').innerText(),'100%')
    const lockedHash=await pixels()
    await pointer('Start',[x,y])
    await pointer('Move',[x+80,y+70])
    await pointer('End')
    assert.equal(await pixels(),lockedHash,'Locked finger motion must leave all the guide pixels still')
    await press('eye')
    if(!touch)await page.waitForTimeout(350)
    assert.notEqual(await pixels(),lockedHash,'The twin must still be rendered after lock')
    await press('eye')
    if(!touch)await page.waitForTimeout(350)
    assert.equal(await pixels(),lockedHash)
    await press('accept')
    await state('step','check')
    await press('edit')
    await placed()
    assert.deepEqual(await location(),beforeRoll)
    assert.equal(await rc('percent').innerText(),'100%')
    await rc('accept:enabled').waitFor()
    await press('accept')
    await state('brief',true)
    await press('edit')
    await placed()
    await press('reset')
    await ready('mesh')
    await press('tray')
    await placed()
    await close()
    assert.deepEqual(await counts(page),stores)
    console.log('Passed mesh',name)
    stage='point-only file'
    await click(button('Change scan').first())
    const cloud={name:'actual-points.ply',mimeType:'application/octet-stream',buffer:Buffer.from(
      'ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\n'+
      'property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n'+
      '-1 0 -1 255 0 0\n1 1 1 0 255 0\n1 0 -1 0 0 255\n-1 1 1 128 128 128\n')}
    const bytes=Buffer.alloc(4*32)
    for(let i=0;i<4;i++){
      const v=[i%2,Math.floor(i/2),i%2,.012,.025,.018]
      v.forEach((x,k)=>bytes.writeFloatLE(x,i*32+4*k))
      bytes.set([88,145,225,255,255,128,128,128],i*32+24)
    }
    const splat={name:'shapes.splat',mimeType:'application/octet-stream',buffer:bytes}
    const files=[[cloud,'cloud'],[splat,'gaussian']]
    if(!touch && process.env.RETWIN_TEST_PLY)files.push([process.env.RETWIN_TEST_PLY,'cloud'])
    for(const [file,source] of files){
      stage=source+' only'
      await page.locator('.setup input[type=file][accept*=".ply"]').first().setInputFiles(file)
      await ready(source)
      assert.match(await rc('warning').innerText(),/No tape plan/i)
      await press('tray')
      await placed()
      assert(await rc('appearance').isHidden())
      assert.equal(await rc('accept').innerText(),'Pin preview')
      assert(await rc('next').isHidden())
      await fade()
      await press('accept')
      await state('step','view')
      assert(await rc('reading').isHidden())
      assert(await rc('accept').isHidden())
      assert(await rc('slider').isVisible())
      await press('edit')
      await placed()
      await press('reset')
      await ready(source)
      await close()
      assert.deepEqual(await counts(page),stores)
      assert.equal(await button('Open workspace').count(),0)
    }
    console.log('Passed',files.length,'point imports',name)
  } catch (error) {
    const report=await root.count()?await root.evaluate(e=>[e.dataset,e.innerText]):await page.locator('body').innerText()
    console.error(name,stage,report,errors)
    throw error
  } finally {await page.close()}
}
try {
  await exercise(false)
  await exercise(true)
  assert.deepEqual(errors,[])
} finally {await browser.close()}
