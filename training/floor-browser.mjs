// Exercise the optional floor check without a private scan or survey.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const url = new URL(process.env.RETWIN_URL || 'http://127.0.0.1:4173/')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
url.hash = 'start'

// Three vertical walls. The same 50.8 mm cut crosses them on a flat
// floor or a floor with a 36 mm step covering the rightmost meter.
function room(rise) {
  const vertices = [[-2,0,0],[2,0,0],[2,0,2],[-2,0,2],
    [-2,2.7,0],[2,2.7,0],[2,2.7,2],[-2,2.7,2],
    [1,0,0],[1,0,2],[1,rise,0],[2,rise,0],[2,rise,2],[1,rise,2]]
  const faces = [[1,2,6,5],[2,3,7,6],[4,1,5,8],[1,9,10,4],[11,12,13,14]]
  return { name: 'floor.obj', mimeType:'text/plain',
    buffer: Buffer.from(['# units: meters', ...vertices.map(v=>'v '+v.join(' ')), ...faces.map(f=>'f '+f.join(' '))].join('\n')) }
}

const browser = await chromium.launch({ headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE })
try {
  for (const rise of [0,.036]) {
    const page = await browser.newPage({ locale:'en-GB', viewport:{ width:390, height:820 }, reducedMotion:'reduce', serviceWorkers:'block' })
    page.setDefaultTimeout(12000)
    const errors = [], workers = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('worker', worker => workers.push(worker.url()))
    await page.goto(url.href)
    await page.locator('.setup input[type=file][accept*=".obj"]').setInputFiles(room(rise))
    const tape = page.getByRole('button',{name:'Choose tape', exact:true})
    const field = page.getByRole('button',{name:'Use Retwin Field'})
    await tape.or(field).first().waitFor()
    const panel = page.locator('.floor-check')
    assert.equal(await panel.count(), rise ? 1 : 0)
    assert.ok(!workers.some(name=>name.includes('floorHeights')))
    if (rise) {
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
    if (await tape.isVisible()) await tape.click()
    await field.waitFor()
    if (rise) await page.locator('.setup-preview-only').waitFor()
    const download = page.waitForEvent('download')
    await field.click()
    const { features } = JSON.parse(await readFile(await (await download).path(),'utf8'))
    const scan = features.twin.properties.scans[0]
    assert.equal(scan.blobs.length,0)
    assert.equal(scan.reviewNote, rise ? 'The original floor or edges need a separate check. Preview only.' : undefined)
    assert.deepEqual(errors,[])
    await page.close()
  }
  console.log('Passed flat and stepped floor imports, optional inspection, moving a point and phone plan warnings')
} finally { await browser.close() }
