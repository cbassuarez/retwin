// Exercise the optional floor check without a private scan or survey.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
url.hash = 'start'

// Three vertical walls over a flat floor, a 36 mm step or a 16 mm ramp.
function room(scenario) {
  const rise = scenario === 'step' ? .036 : 0
  const vertices = [[-2,0,0],[2,0,0],[2,0,2],[-2,0,2],
    [-2,2.7,0],[2,2.7,0],[2,2.7,2],[-2,2.7,2],
    [1,0,0],[1,0,2],[1,rise,0],[2,rise,0],[2,rise,2],[1,rise,2]]
  const faces = [[1,2,6,5],[2,3,7,6],[4,1,5,8],[1,9,10,4],[11,12,13,14]]
  if (scenario === 'ramp') {
    vertices[1][1] = vertices[2][1] = .016
    faces.splice(3,2,[1,2,3,4])
  }
  if (scenario === 'restore' || scenario === 'missing corner') {
    // A separate short partition inside the room, away from the A/B/C points.
    vertices.push([0,0,1],[.35,0,1],[.35,.5,1],[0,.5,1])
    faces.push([15,16,17,18])
  }
  return { name: 'floor.obj', mimeType:'text/plain',
    buffer: Buffer.from(['# units: meters', ...vertices.map(v=>'v '+v.join(' ')), ...faces.map(f=>'f '+f.join(' '))].join('\n')) }
}

const browser = await chromium.launch({ headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE })
try {
  for (const scenario of ['clean','step','ramp','restore','missing corner']) {
    const variable = scenario === 'step' || scenario === 'ramp'
    const edited = ['restore','missing corner'].includes(scenario)
    const page = await browser.newPage({ locale:'en-GB', viewport:{ width:390, height:820 }, reducedMotion:'reduce', serviceWorkers:'block' })
    page.setDefaultTimeout(12000)
    const errors = [], workers = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('worker', worker => workers.push(worker.url()))
    // The 2D drawing in Setup is a Pro floor plan tool. This test inspects the drawing.
    await page.addInitScript(() => localStorage.setItem('retwin.floorPlanTools', 'on'))
    await page.goto(url.href)
    await page.locator('.setup input[type=file][accept*=".obj"]').setInputFiles(room(scenario))
    const tape = page.getByRole('button',{name:'Choose tape', exact:true})
    const field = page.getByRole('button',{name:'Send to phone', exact:true}).filter({visible:true})
    await tape.or(field).first().waitFor()
    const panel = page.locator('.floor-check')
    assert.equal(await panel.count(), variable ? 1 : 0, scenario)
    assert.ok(!workers.some(name=>name.includes('floorHeights')))
    if (scenario === 'ramp') {
      await page.locator('.setup-preview-only').waitFor()
      await panel.locator('summary').click()
      // The two most widely separated center samples span 3.5 of 4 m.
      await panel.getByText('The scan puts B 14 mm higher than A.').waitFor()
    }
    if (scenario === 'step') {
      await page.locator('.setup-preview-only').waitFor()
      await panel.locator('summary').click()
      await panel.getByText('The scan puts B 36 mm higher than A.').waitFor()
      assert.equal(await panel.locator('rect').count(),32)
      const drops = panel.locator('input')
      await drops.first().fill('1000')
      await drops.last().fill('1000')
      assert.match(await panel.locator('.sp-notice').innerText(), /differ by 36 mm/)
      await drops.last().fill('964')
      await panel.getByText(/These two areas agree within 6.35 mm/).waitFor()
      await panel.getByRole('button',{name:/Floor point A/}).press('ArrowRight')
      assert.equal(await drops.first().inputValue(),'')
      assert.equal(await drops.last().inputValue(),'964')
      await drops.first().fill('0')
      assert.equal(await drops.first().getAttribute('aria-invalid'),'true')
      await panel.getByRole('button',{name:'Clear floor readings'}).click()
      await panel.locator('summary').click()
      await page.locator('.setup-preview-only').waitFor()
    }
    if (edited) {
      const badge = page.locator('.setup-preview-only')
      assert.equal(await badge.count(),0)
      await page.locator('.source-check summary').click()
      const first = page.locator('.source-values input').first()
      await first.fill('1000')
      await badge.waitFor()
      await page.locator('.setup-advanced summary').click()
      await page.locator('.setup-advanced').getByRole('button',{name:'Floor plan',exact:true}).click()
      const select = page.getByLabel('Inspect a line',{exact:true})
      const include = page.getByLabel('Include in plan',{exact:true})
      await select.selectOption('1')
      await include.uncheck()
      assert.equal(await first.inputValue(),'1000')
      await badge.waitFor()
      await page.getByRole('button',{name:'Restore hidden tape'}).click()
      assert.equal(await first.inputValue(),'1000')
      await select.selectOption('0')
      await include.uncheck()
      assert.equal(await first.count(),0)
      await badge.waitFor()
      if (scenario === 'restore') {
        await page.getByRole('button',{name:'Restore hidden tape'}).click()
        await page.locator('.source-check summary').click()
        assert.equal(await first.inputValue(),'1000')
        await badge.waitFor()
      }
    }
    if (await tape.isVisible()) await tape.click()
    await field.waitFor()
    if (variable || edited) await page.locator('.setup-preview-only').waitFor()
    await field.click()
    await page.locator('dialog.phone-handoff[open]').waitFor()
    const download = page.waitForEvent('download')
    await page.getByRole('button',{name:'Download plan', exact:true}).click()
    const { features } = JSON.parse(await readFile(await (await download).path(),'utf8'))
    const scan = features.twin.properties.scans[0]
    assert.equal(scan.blobs.length,0)
    const restored = scenario === 'restore'
    assert.equal(scan.reviewNote, restored ? 'Source measurements disagree. Preview only.' :
      variable || edited ? 'The original floor or edges need a separate check. Preview only.' : undefined)
    assert.deepEqual(scan.sourceDimensions?.measured, restored ? [1,null,null] : undefined)
    assert.deepEqual(errors,[])
    await page.close()
  }
  console.log('Passed flat, ramp and step imports, optional inspection, point changes, hidden lines and phone plan warnings')
} finally { await browser.close() }
