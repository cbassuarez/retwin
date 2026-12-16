// Home and Change model use the existing full model page on every platform.
// Open its recent layout, then close an optional tape picker for review.
export async function resumeLayout(page, translate = key => key) {
  const library = page.locator('.installed-home')
  if (!await library.isVisible())
    await page.getByRole('link', { name: translate('Resume layout'), exact: true }).click()
  await library.waitFor()
  await library.getByRole('button', { name: translate('Resume layout'), exact: true }).click()
  await library.waitFor({ state: 'detached' })
  await page.locator('.app-shell').waitFor()
  const picker = page.locator('dialog.tape-gate[open]')
  // Older non-floor sessions have no tape step. Floor sessions load this
  // lazy camera entry before their tape picker can be shown.
  if (await picker.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await picker.getByRole('button', { name: translate('Close'), exact: true }).click()
    await picker.waitFor({ state: 'detached' })
  }
}
