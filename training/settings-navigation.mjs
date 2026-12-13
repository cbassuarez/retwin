import assert from 'node:assert/strict'

// Pro floor plan tools. They appear only after the switch in Advanced is on.
const PRO = new Set(['Floor plan', 'Placement tools'])

// Exercise the same menu a user opens. A direct link left in the workspace
// must not let a test pass when the Settings route is broken.
export async function openAdvancedTool(page, tool, translate = key => key) {
  const action = { name: translate(tool), exact: true }
  const settings = page.locator('.app-header').getByRole('button', { name: translate('Settings'), exact: true })
  await settings.waitFor()
  assert.equal(await page.locator('.sp-work').getByRole('button', action).count(), 0)
  await settings.click()
  const screen = page.locator('.settings-page')
  await screen.getByRole('heading', {name: translate('Settings'), exact: true}).waitFor()
  assert.equal(await page.locator('dialog[open], .sp-work, .desk').count(), 0)
  const advanced = screen.locator('.settings-tools')
  if (PRO.has(tool)) {
    // The default path never shows a floor plan tool. The operator turns them on.
    const pro = advanced.getByRole('switch', { name: translate('Floor plan tools') })
    if (!await pro.isChecked()) {
      assert.equal(await advanced.getByRole('button', action).count(), 0, tool + ' stays hidden until Floor plan tools is on')
      await pro.check()
    }
  }
  await advanced.getByRole('button', action).click()
  await screen.waitFor({ state: 'hidden' })
}
