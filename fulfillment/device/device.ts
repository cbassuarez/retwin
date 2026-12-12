import { installFieldCode, type FieldConfig } from '../../src/app/FieldLicenseClient'
import { fieldPublicKey, importFieldKey, operatorPolicy } from '../../src/lib/fieldAccess'

declare const __TEST_KEY__: string
const config: FieldConfig = {
  api: location.origin, environment: 'test', publicKey: fieldPublicKey(__TEST_KEY__)!, checkout: '',
}
const form = document.querySelector('form')!
const entry = document.querySelector('textarea')!
const submit = document.querySelector<HTMLButtonElement>('#activate')!
const status = document.querySelector<HTMLElement>('[role=status]')!
const stored = document.querySelector<HTMLElement>('#stored')!
const unavailable = 'This browser needs local storage and Ed25519 support. Try an updated browser outside private mode.'

async function check(message = '') {
  try {
    await importFieldKey(config)
    const policy = await operatorPolicy(config, localStorage)
    const active = !!policy.license && !policy.refunded
    form.hidden = active
    stored.hidden = !active
    status.textContent = active ? message || 'Saved test code verified on this device.' :
      policy.refunded ? 'This test license was refunded.' : message
    submit.disabled = false
  } catch { status.textContent = unavailable }
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled) return
  submit.disabled = true
  status.textContent = 'Checking code…'
  try {
    const result = await installFieldCode(config, localStorage, entry.value.trim())
    entry.value = ''
    if (result === 'active') await check('Test activation successful. Reload to check that the code was saved.')
    else status.textContent = result === 'invalid' ? 'Paste the full Retwin sandbox code from the activation email.' :
      'This test license was refunded.'
  } catch { status.textContent = unavailable }
  finally { submit.disabled = false }
})
document.querySelector('#check')!.addEventListener('click', () => void check())
document.querySelector('#remove')!.addEventListener('click', async () => {
  try {
    localStorage.removeItem('retwin.field.v1.activation.test')
    await check('Test code removed from this browser.')
  } catch { status.textContent = unavailable }
})
window.addEventListener('pagehide', () => { entry.value = '' })
window.addEventListener('storage', () => void check())
void check()
