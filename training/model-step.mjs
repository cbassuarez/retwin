// Open the most recent saved layout from Home the way a user does: the citron
// button, then the model step. A layout with floor lines opens at its tape
// picker. Close the picker to reach the workspace, as a user who only reviews.
export async function resumeLayout(page, translate = key => key) {
  await page.getByRole('link', { name: translate('Resume layout'), exact: true }).click()
  const step = page.locator('.model-gate')
  const go = step.locator('footer .mitre')
  await go.waitFor()
  const tape = (await go.innerText()).trim() === translate('Choose tape')
  await go.click()
  await step.waitFor({ state: 'detached' })
  if (!tape) return
  const picker = page.locator('.tape-gate:not(.model-gate)')
  await picker.waitFor()
  await picker.getByRole('button', { name: translate('Close'), exact: true }).click()
  await picker.waitFor({ state: 'detached' })
}
