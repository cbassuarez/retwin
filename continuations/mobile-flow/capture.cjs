const {chromium}=require(process.env.PLAYWRIGHT_MODULE)
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE,args:['--enable-unsafe-swiftshader']})
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true,colorScheme:'light'})
 try{
 page.on('pageerror',e=>console.log(e.message))
 page.setDefaultTimeout(8500)
 const q=s=>page.locator('.rc-sim '+s)
 const save=async(name)=>{await page.waitForTimeout(1200);await page.screenshot({quality:93,path:'../mobile-flow/'+name+'.jpg'})}
 await page.goto(process.env.RETWIN_URL+'#start')
 await page.getByRole('button',{name:'Try an example'}).waitFor()
 await page.locator('input[type=file]').first().setInputFiles('../../outputs/Gallery-tape.glb')
 await page.getByRole('button',{name:'Choose tape'}).click()
 await page.getByRole('button',{name:'Preview placement'}).click()
 await q('.rc-tray:enabled').click()
 await q('.rc-accept:enabled').waitFor()

 await q('.rc-accept').click()
 await q('.rc-accept').click()
 await page.addStyleTag({content:'.rc-controls{visibility:hidden!important}'})
 await save('model')
 for(const n of [20,0]){
  await q('input.rc-visibility').evaluate((i,n)=>{i.value=n;i.dispatchEvent(new Event('input',{bubbles:true}))},n)
  await save('model'+n)
 }
 }catch(e){console.log(e.message,(await page.locator('body').innerText()).slice(0,1000)); process.exitCode=1}
 finally{await browser.close()}
})()
