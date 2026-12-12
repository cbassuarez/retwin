// Exercise WebGL rasterization without an XR device. This checks the visible
// footprint of the grid independently from placement and physical accuracy.
import { build } from 'esbuild'
import assert from 'node:assert/strict'

function render() {
  const {THREE:T, XRGrid} = window.testGrid
  const size = 1536, half = 3, pixel = 2*half/size
  const scene = new T.Scene(), grid = new XRGrid()
  const camera = new T.OrthographicCamera(-half,half,half,-half,.01,12)
  camera.position.set(0,5,0); camera.up.set(0,0,-1); camera.lookAt(0,0,0)
  const renderer = new T.WebGLRenderer({alpha:true,antialias:false,preserveDrawingBuffer:true})
  renderer.setSize(size,size)
  renderer.setClearColor(0x000000,0)
  scene.add(grid,new T.HemisphereLight(0xffffff,0xffffff,3.14))
  const gl=renderer.getContext()
  const errors=[],results=[]
  const check=(ok,text)=>{if(!ok)errors.push(text)}
  check(grid.name==='Floor grid'&&grid.children.length===3,'Expected fine lines, major lines and crosses')
  const mask=grid.children[0].material.alphaMap
  check(mask && grid.children.every(m=>m.material.alphaMap===mask),'Each grid layer needs the same alpha map')
  // The camera leaves the cells transparent. A second pass on a test-only
  // plane lets us probe the entire mask, including points between strokes.
  const probe=new T.Mesh(new T.PlaneGeometry(16,16).rotateX(Math.PI/2),
    new T.MeshBasicMaterial({side:T.DoubleSide,alphaMap:mask,transparent:true}))
  const maskScene=new T.Scene()
  maskScene.add(probe)
  const point=(x,z)=>({x,z}), pose=(x,z,yaw)=>({x,z,yaw})
  const basis=pose(.182,-.253,.521)
  const bytes=new Uint8Array(size*size*4), ink=new Uint8Array(bytes.length)
  const draw=(base,floors,walls,time,hit)=>{
    grid.position.set(base.x,0,base.z);grid.rotation.y=base.yaw;grid.visible=true
    grid.update(base,floors,walls,time,hit)
    renderer.render(scene,camera)
    gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,ink)
    probe.position.copy(grid.position)
    probe.rotation.copy(grid.rotation)
    renderer.render(maskScene,camera)
    gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
    check(gl.getError()===gl.NO_ERROR,'GL errors on '+time)
  }
  const alpha=(x,z)=>bytes[4*(Math.floor((half-z)/pixel)*size+Math.floor((x+half)/pixel))+3]
  // Independent expected shape in world coordinates, no mask, inverse pose or UVs reused.
  const patches=[[point(-1.6,-1.4),point(1.2,-1.4),point(1.2,.22),point(.35,.22),point(.35,1.8),point(-1.6,1.8)],
    [point(.8,.88),point(1.5,.88),point(1.5,1.2),point(.8,1.2)]]
  const partition={a:point(-.67,-1.3),b:point(-.67,.67),normal:point(1,0)}
  const obstacle=[point(-.46,-1.09),point(.38,-1.09),point(.38,-.48),point(-.46,-.48)]
  const table={a:obstacle[0],b:obstacle[1],normal:point(0,1),obstacle}
  const xs=[-1.6,1.2,.35,.8,1.5,-.67,-.46,.38],zs=[-1.4,.22,1.8,.88,1.2,-1.3,.67,-1.09,-.48]
  const clipped=(x,z)=>(
      (x>-1.6&&x<1.2&&z>-1.4&&z<1.8&&(x<.35||z<.22))||(x>.8&&x<1.5&&z>.88&&z<1.2)
    )&&!(x<-.67&&z>-1.3&&z<.67)&&!(x>-.46&&x<.38&&z>-1.09&&z<-.48)
  function classify(name,expected,boundary){
    let painted=0,empty=0,leaks=0,missed=0,bright=0,wrongInk=0
    const c=Math.cos(grid.rotation.y),s=Math.sin(grid.rotation.y)
    const marks=[0,0,0,0]
    const distance=(p,step)=>Math.abs(p-step*Math.round(p/step))
    for(let j=0;j<size;j+=3) for(let i=0;i<size;i+=3) {
      const x=(i+.5)*pixel-half,z=half-(j+.5)*pixel
      if(boundary(x,z))continue
      const k=4*(j*size+i)+3,a=bytes[k]
      if(expected(x,z)){
        painted++
        if(a<20)missed++
        // Predict the actual visible strokes at the pixel center independently
        // of the scene geometry. Skip only pixels grazing a stroke edge.
        const dx=x-grid.position.x,dz=z-grid.position.z
        const u=c*dx-s*dz,v=s*dx+c*dz
        const fine=Math.min(distance(u,.25),distance(v,.25))-.0038
        const major=Math.min(distance(u,1),distance(v,1))-.007
        const du=distance(u,.5),dv=distance(v,.5)
        const cross=Math.max(Math.min(du,dv)-.005,Math.max(du,dv)-.024)
        if(Math.min(Math.abs(fine),Math.abs(major),Math.abs(cross))<.0001)continue
        const kind=cross<0?3:major<0?2:fine<0?1:0
        marks[kind]++
        if(ink[k]>120)bright++
        if(kind===0?ink[k]!==0:ink[k]<[0,75,160,235][kind])wrongInk++
      } else {empty++;if(a>0||ink[k]>0)leaks++}
    }
    results.push({name,painted,empty,leaks,missed,bright,marks,wrongInk})
    check(painted>3000&&empty>50000&&bright>40&&leaks===0&&missed===0,'wrong mask '+name)
    check(marks.every(n=>n>0)&&wrongInk===0,'wrong grid strokes '+name)
  }
  // Omit samples within 45 mm of an edge for anti-aliasing. Measure the
  // transition itself below against its 20.83 mm texture pitch.
  const margin=(x,z)=>xs.some(t=>Math.abs(t-x)<.045)||zs.some(t=>Math.abs(t-z)<.045)
  for(const [name,base,time] of [['zero',pose(0,0,0),0],['yaw',basis,100],['reverse',pose(-.35,.64,-1.8),200]]){
    draw(base,patches,[partition,table],time)
    classify(name,clipped,margin)
    check(alpha(-1,0)===0 && alpha(-1,.95)>0, 'partition and doorway '+name)
    check(alpha(.04,-.84)===0 && alpha(.52,-.84)>0, 'table cut-out '+name)
    check(alpha(.95,.58)===0 && alpha(1.29,1)>0,'concavity and separate island '+name)
  }
  const first=point(.46,-.51), second=point(-.75,.53)
  draw(basis,[],[],300,first)
  const distance=(x,z)=>Math.hypot(x-first.x,z-first.z)
  classify('hit',(x,z)=>distance(x,z)<2,(x,z)=>Math.abs(distance(x,z)-2)<.045)
  const radii=[]
  for(let i=0;i<36;i++){
    const u=Math.cos(i*Math.PI/18),v=Math.sin(i*Math.PI/18)
    let r=1.93
    while(r<2.07 && alpha(first.x+u*r,first.z+v*r)>=14)r+=.002
    radii.push(r)
  }
  results.push({name:'radius',min:Math.min(...radii),max:Math.max(...radii)})
  check(radii.every(r=>Math.abs(r-2)<.025),'hit-only radius exceeded one mask texel + screen raster tolerance')
  const version=mask.version
  for(const time of [310,329,349,367,383,399])grid.update(basis,[],[],time,second)
  check(mask.version===version,'more than 10 Hz')
  draw(basis,[],[],399.999,undefined)
  check(alpha(2,-.5)>0 && alpha(-2,.5)===0,'new hit visible too soon')
  draw(basis,[],[],400,undefined)
  check(mask.version===version+1 && alpha(2,-.5)===0 && alpha(-2,.5)>0,'cached hit failed to update at 100ms')
  const updates=[]
  let prior=mask.version
  for(let t=401;t<=1400;t++){
    grid.update(basis,patches,[partition,table],t)
    if(prior!==mask.version){updates.push(t);prior=mask.version}
  }
  results.push({name:'refresh_ms',updates})
  check(updates.length===10 && updates.every((t,i)=>t===500+i*100),'incorrect refresh limit')
  draw(basis,patches,[partition,table],1400)
  classify('hit-to-planes',clipped,margin)
  grid.reset()
  check(!grid.visible,'grid did not hide on reset')
  draw(basis,[],[],0,undefined)
  check(alpha(basis.x+1.85,basis.z)>0&&alpha(basis.x-2.12,basis.z)===0,'stale fallback survived reset')
  grid.dispose()
  probe.geometry.dispose();probe.material.dispose()
  for(const m of grid.children){m.geometry.dispose();m.material.dispose()}
  renderer.dispose()
  return {results,errors}
}

export async function checkGrid(browser){
  const source=await build({
    stdin:{contents:"export * as THREE from 'three'; export {XRGrid} from './src/lib/xrGrid'",resolveDir:process.cwd()},
    bundle:true,write:false,format:'iife',globalName:'testGrid',platform:'browser',target:'es2022',
  })
  const page=await browser.newPage()
  try{
    const messages=[]
    page.on('pageerror',e=>messages.push(e.message))
    await page.addScriptTag({content:source.outputFiles[0].text})
    const {results,errors}=await page.evaluate(render)
    assert.deepEqual([...errors,...messages],[],JSON.stringify({results,errors,messages}))
    console.log('Passed WebGL grid coverage, wall and obstacle clipping, hit radius and refresh checks')
  }finally{await page.close()}
}
