// Local integration exercise. Serve the built site, real account handler and
// one synthetic order in memory. No requests to Auth0, Cloudflare or Stripe.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const site = resolve(process.env.RETWIN_SITE || 'dist')
const output = mkdtempSync(join(tmpdir(), 'retwin-accounts-'))
console.log('Screens', output)
const vite = await createServer({configFile:false, server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true}})
const { default:worker } = await vite.ssrLoadModule('/fulfillment/accounts/worker.ts')
const { testDb } = await vite.ssrLoadModule('/src/lib/test/fieldDb.ts')
const { db, sqlite } = testDb()
for (const file of ['schema','designs']) sqlite.exec(readFileSync('fulfillment/accounts/'+file+'.sql','utf8'))
sqlite.exec(`INSERT INTO orders VALUES('order','pi','buyer@example.test','studio@example.test',
  'paid','license','op','issued',0,1,1)`)
const env = {DB:db, APP_ORIGIN:'https://retwin.app', ORIGIN:'https://accounts.retwin.app',
  AUTH0_ISSUER:'https://retwin.us.auth0.com', AUTH0_CLIENT_ID:'local-client'}
const keys = await generateKeyPair('RS256')
const jwk = {...await exportJWK(keys.publicKey), alg:'RS256', use:'sig', kid:'fixture'}
const codes = new Map(), errors = []
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE,
  args:['--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND']})
const nativeFetch = globalThis.fetch
globalThis.fetch = async (url,init) => {
  if (url===env.AUTH0_ISSUER+'/.well-known/jwks.json') return Response.json({keys:[jwk]})
  assert.equal(url,env.AUTH0_ISSUER+'/oauth/token')
  const body = init.body, params = codes.get(body.get('code'))
  codes.delete(body.get('code'))
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),params.get('code_challenge'))
  const google = params.get('connection')==='google-oauth2'
  const id_token = await new SignJWT({email:'studio@example.test',email_verified:true,nonce:params.get('nonce'),
    auth_time:Math.floor(Date.now()/1000)}).setProtectedHeader({alg:'RS256',kid:jwk.kid})
    .setIssuer(env.AUTH0_ISSUER+'/').setAudience(env.AUTH0_CLIENT_ID).setIssuedAt().setExpirationTime('90s')
    .setSubject(google?'google-oauth2|operator':'auth0|operator').sign(keys.privateKey)
  return Response.json({id_token})
}
async function intercept(route) {
  const req=route.request(), url=new URL(req.url()), params=url.searchParams
  if (url.origin===env.APP_ORIGIN) {
    const path=resolve(site,'.'+(url.pathname==='/'?'/index.html':url.pathname))
    assert.ok(path.startsWith(site+sep))
    return route.fulfill({path})
  }
  if (url.origin===env.AUTH0_ISSUER) {
    const code=crypto.randomUUID()
    let target=env.APP_ORIGIN+'/'
    if (url.pathname==='/authorize') {
      assert.equal(params.get('redirect_uri'),env.ORIGIN+'/callback')
      assert.ok(['google-oauth2','Username-Password-Authentication'].includes(params.get('connection')))
      codes.set(code,params)
      target=env.ORIGIN+'/callback?'+new URLSearchParams({state:params.get('state'),code})
    } else assert.equal(url.pathname,'/v2/logout')
    return route.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(target)+')</script>'})
  }
  assert.equal(url.origin,env.ORIGIN)
  const response=await worker.fetch(new Request(url,{method:req.method(),headers:await req.allHeaders(),
    body:req.postDataBuffer()||undefined}),env)
  const headers=Object.fromEntries(response.headers)
  if (headers['set-cookie']) headers['set-cookie']=response.headers.getSetCookie().join('\n')
  // Playwright intercepts only the first URL of an HTTP redirect chain.
  // Follow each callback in a new navigation so no request can escape the fixture.
  if (response.status===303) {
    const target=headers.location
    assert.ok([env.APP_ORIGIN,env.AUTH0_ISSUER].includes(new URL(target).origin))
    delete headers.location
    delete headers['content-security-policy']
    return route.fulfill({headers,contentType:'text/html',body:'<script>location.replace('+JSON.stringify(target)+')</script>'})
  }
  return route.fulfill({status:response.status, headers,body:await response.text()})
}

const button=(p,name)=>p.getByRole('button',{name,exact:true})
async function shot(p,name) {
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(output,name+'.png'),animations:'disabled'})
  console.log(name)
}
async function open(mobile=false) {
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1320,height:864},
    locale:'en-US',hasTouch:mobile,isMobile:mobile,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>intercept(route).catch(e=>{errors.push(e.message);console.error(e.message);return route.abort()}))
  await page.goto(env.APP_ORIGIN)
  await button(page,'Account').waitFor()
  return page
}
let page
try {
  page=await open()
  await shot(page,'home')
  const pane=await page.locator('.phone-link').evaluate(el=> {
    const probe=document.createElement('span')
    probe.style.color='var(--retwin-citron)'
    el.append(probe)
    const result=getComputedStyle(el).backgroundColor===getComputedStyle(probe).color
    probe.remove()
    return result
  })
  assert.ok(pane,'The QR pane must retain the citron stock')
  await button(page,'Account').click()
  await button(page,'Continue with email').waitFor()
  await shot(page,'sign-in')
  await button(page,'Continue with email').click()
  await page.getByText('No saved designs yet.').waitFor()
  await button(page,'Back').click()
  await page.goto(env.APP_ORIGIN+'/#start')
  await button(page,'Try an example').click()
  await page.locator('.rc-sim .rc-exit').click()
  await button(page,'Open workspace').click()
  await button(page,'Settings').click()
  await button(page,'Account').click()
  await page.getByLabel('Design name').fill('Studio layout')
  await page.getByLabel('Design name').press('Enter')
  await page.getByText('Saved a copy to your account.').waitFor()
  await shot(page,'saved')
  await page.locator('.account-methods summary').click()
  await button(page,'Link Google').click()
  await page.getByText('Both sign-in methods now open the same designs.').waitFor()
  await page.getByText('Studio layout',{exact:true}).waitFor()
  assert.equal(new URL(page.url()).hash,'#work')
  await button(page,'Sign out').click()
  await page.waitForURL(env.APP_ORIGIN+'/')
  await button(page,'Account').click()
  await button(page,'Continue with email').waitFor()
  assert.equal(sqlite.prepare('SELECT count(*) n FROM account_sessions').get().n,0)

  page=await open(true)
  await shot(page,'mobile')
  await button(page,'Account').tap()
  await button(page,'Continue with Google').waitFor()
  await shot(page,'mobile-sign-in')
  await button(page,'Continue with Google').tap()
  await page.getByText('Studio layout',{exact:true}).waitFor()
  await shot(page,'mobile-library')
  for (const tag of ['de-DE','fr-FR','es-ES','ja-JP','pt-BR','en-US']) {
    const narrow = await page.context().newPage()
    narrow.setDefaultTimeout(12000)
    await narrow.route('**/*',route=>intercept(route).catch(e=>{errors.push(e.message);return route.abort()}))
    await narrow.setViewportSize({width:320,height:568})
    await narrow.goto(env.APP_ORIGIN+'/?lang='+tag)
    await narrow.locator('.account-action').first().click()
    await narrow.locator('.design-row').waitFor()
    await narrow.locator('.design-row button').last().click()
    await narrow.locator('.design-confirm').waitFor()
    await narrow.evaluate(()=>document.fonts.ready)
    const overflow = await narrow.locator('.account-page,.account-body,.design-row,.account-body button,.design-confirm')
      .evaluateAll(els=>els.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.textContent))
    assert.deepEqual(overflow,[],tag+' '+JSON.stringify(overflow))
    await shot(narrow,'library-'+tag)
    await narrow.close()
  }
  const download=page.waitForEvent('download')
  await button(page,'Download Studio layout').tap()
  assert.match((await download).suggestedFilename(),/\.retwin\.json$/)
  await page.getByText('Studio layout',{exact:true}).tap()
  await page.waitForURL('**/#work')
  await button(page,'Settings').tap()
  await button(page,'Account').tap()
  await button(page,'Delete Studio layout').tap()
  await button(page,'Delete copy').tap()
  await page.getByText('No saved designs yet.').waitFor()
  assert.equal(sqlite.prepare('SELECT count(*) n FROM account_designs').get().n,0)
  assert.deepEqual(errors,[])
  console.log('PASS email, save, link, logout, new Google session, download, open, delete')
} catch(e) {
  if (page) { await shot(page,'error'); console.log((await page.locator('body').innerText()).slice(-620)) }
  throw e
} finally {
  globalThis.fetch=nativeFetch
  await browser.close()
  sqlite.close()
  await vite.close()
}
