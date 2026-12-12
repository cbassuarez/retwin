import assert from 'node:assert/strict'

// Exercise the same menu a user opens. A direct link left in the workspace
// must not let a test pass when the Settings route is broken.
export async function openAdvancedTool(page, tool, translate = key => key) {
  const action = { name: translate(tool), exact: true }
  const settings = page.locator('.app-header').getByRole('button', { name: translate('Settings'), exact: true })
  await settings.waitFor()
  assert.equal(await page.locator('.sp-work').getByRole('button', action).count(), 0)
  await settings.click()
  const dialog = page.locator('dialog.settings-panel[open]')
  const advanced = dialog.locator('details.settings-advanced')
  const summary = advanced.locator('summary').first()
  await summary.waitFor()
  assert.ok((await summary.innerText()).includes(translate('Advanced')))
  if (await advanced.getAttribute('open') === null) await summary.click()
  await advanced.getByRole('button', action).click()
  await dialog.waitFor({ state: 'hidden' })
}
