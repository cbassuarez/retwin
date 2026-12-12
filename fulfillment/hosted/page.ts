import type { Env } from './types.ts'

/** Serve the claim flow without the planner, cookies, remote assets or third-party scripts. */
export function claimPage(env: Env): Response {
  const test = env.ENVIRONMENT === 'test'
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
  const app = new URL(env.APP_ORIGIN)
  const local = test && app.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(app.hostname)
  if ((!local && app.protocol !== 'https:') || !/^[a-z0-9.-]+$/.test(app.hostname))
    throw new Error('Invalid Retwin app origin')

  const page = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Field v1 · Retwin</title>
<script nonce="${nonce}">
(() => {
  let token = location.hash.slice(1)
  try { history.replaceState(null, '', '/claim') } catch { token = '' }

  addEventListener('DOMContentLoaded', () => {
    const get = id => document.getElementById(id)
    const form = get('form'), email = get('email'), submit = get('submit')
    const error = get('error'), retry = get('retry'), code = get('code'), status = get('status')
    const test = ${test}
    const sink = 'delivered@resend.dev'
    let kind
    function show(title, detail) {
      get('title').textContent = title
      get('detail').textContent = detail
      error.textContent = ''
      form.hidden = retry.hidden = get('result').hidden = true
    }
    function clear() {
      token = email.value = code.textContent = status.textContent = ''
      show('Open your private link', 'Use the link in your latest email from Retwin to continue.')
    }
    addEventListener('pagehide', clear)

    async function post(path, fields = {}) {
      const response = await fetch(path, {
        method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...fields }),
      })
      if (!response.ok) throw response.status
      return response.json()
    }
    function invalidEmail() {
      error.textContent = test ? 'Use delivered@resend.dev in test mode.' : 'Enter a valid email address for the operator.'
      email.setAttribute('aria-invalid', 'true')
      email.focus()
    }
    function failure(reason) {
      if (reason === 410) {
        token = email.value = ''
        show('This link is unavailable', 'It may have expired or already been used. Open the most recent link from Retwin.')
      } else if (reason === 400 && kind === 'assign') {
        invalidEmail()
      } else {
        if (!kind) {
          show('We couldn’t check this link', 'Keep this page open while you try again.')
          retry.hidden = false
        }
        error.textContent = reason === 429 ? 'Too many attempts. Wait a few minutes and try again.' :
          'We couldn’t reach Retwin. Check your connection and try again.'
      }
    }

    async function inspect() {
      if (!token) return clear()
      show('Checking your link…', '')
      try {
        const data = await post('/inspect')
        if (!token) return
        if (data.kind === 'assign') {
          show('Choose your field operator', 'One person can use Field v1 across their devices. Enter your own email or the email of the person who will run the tape-outs.')
          submit.textContent = 'Send confirmation'
          get('operator').hidden = email.disabled = false
          if (test) email.value = sink
        } else if (data.kind === 'confirm') {
          show('Confirm your email', 'Confirm that you’re the field operator. You’ll get a private activation code for your devices.')
          submit.textContent = 'Confirm email'
        } else if (data.kind === 'recover') {
          show('Recover your activation code', 'Get your existing Field v1 code to activate Retwin on another device.')
          submit.textContent = 'Recover code'
        } else throw 410
        kind = data.kind
        form.hidden = false
      } catch (reason) { failure(reason) }
    }
    retry.addEventListener('click', inspect)
    email.addEventListener('input', () => {
      error.textContent = ''
      email.removeAttribute('aria-invalid')
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (submit.disabled || !token || !kind) return
      const assign = kind === 'assign'
      const address = email.value.trim()
      if (assign && test && address !== sink) return invalidEmail()
      const label = submit.textContent
      submit.disabled = email.readOnly = true
      submit.textContent = 'Working…'
      error.textContent = ''
      try {
        const result = await post('/claim', assign ? { email: address } : {})
        if (!token) return
        if (assign && result.sent === true) {
          show('Confirmation queued', test ? 'The test address accepts mail without delivering it to a personal inbox.' :
            'The operator will receive a private link to confirm their email and get their activation code.')
        } else if (!assign && typeof result.code === 'string' && result.code) {
          show('Your activation code', 'Copy the full code into Retwin Field on each device you use. Keep it private.')
          code.textContent = result.code
          get('result').hidden = false
        } else throw new Error()
        token = email.value = ''
        get('title').focus()
      } catch (reason) { failure(reason) }
      finally {
        submit.disabled = email.readOnly = false
        submit.textContent = label
      }
    })
    get('copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent)
        status.textContent = 'Code copied.'
      } catch {
        code.focus()
        window.getSelection()?.selectAllChildren(code)
        status.textContent = 'Use the Copy command on your device to copy the selected code.'
      }
    })
    inspect()
  }, { once: true })
})()
</script>
<link rel="icon" href="data:,">
<style nonce="${nonce}">
  * { box-sizing: border-box }
  [hidden], p:empty { display: none }
  body {
    margin: 0; min-height: 100vh; min-height: 100dvh; padding: 32px 20px;
    display: grid; grid-template-columns: minmax(0,1fr); place-items: center; color: #152e45;
    background: linear-gradient(#f8f7f110 1px, transparent 1px), linear-gradient(90deg,#f8f7f110 1px,transparent 1px), #0059bd;
    background-size: 32px 32px; font: 16px/1.52 "IBM Plex Sans", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main { width: min(100%, 560px); min-width: 0 }
  header { display: flex; align-items: center; gap: 16px; color: #f8f7f1; margin-bottom: 22px; font-weight: 500 }
  svg { width: 116px }
  header i { height: 1px; background: #f8f7f18c; flex: 1; display: flex; justify-content: space-between; align-items: center }
  header i::before, header i::after { content: ""; height: 13px; width: 1px; background: #f8f7f1; transform: skew(-36deg) }
  section { background: #f8f7f1; padding: clamp(24px, 6vw, 44px); overflow-wrap: anywhere }
  strong { display: inline-block; font-size: 13px; font-weight: 600; color: #152e45; background: #bef21a; padding: 3px 9px; margin-bottom: 16px }
  h1 { margin: 0; font-size: clamp(32px, 6vw, 42px); font-weight: 500; line-height: 1.08; letter-spacing: -.046em; text-wrap: balance }
  h1:focus { outline: none }
  p { margin: 16px 0 0; text-wrap: pretty }
  form, #result, #retry { margin-top: 26px }
  #operator { margin-bottom: 16px }
  label { font-weight: 600; font-size: 14px }
  input, button, a { font: inherit; border-radius: 0; min-height: 48px; padding: 10px 16px }
  input { display: block; width: 100%; margin-top: 6px; background: white; color: #152e45; border: 1px solid #64798b }
  button, a { display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-weight: 500 }
  button { background: #0059bd; color: white; border: none }
  button:hover { background: #154a99 }
  button:disabled { background: #50555a; cursor: progress }
  a { color: #0059bd; text-underline-offset: 4px }
  :focus-visible { outline: 2px solid #0059bd; outline-offset: 3px }
  code { display: block; user-select: all; background: white; border: 1px solid #b8bdc2; font: 14px/1.5 "IBM Plex Mono", ui-monospace, monospace; padding: 14px; margin-bottom: 16px }
  small, #status, #error { display: block; font-size: 14px; margin-top: 8px }
  #error { color: #a02622 }
  #error:empty, #status:empty { display: none }
  @media (max-width: 420px) { button, a { width: 100% } a { margin-top: 8px } }
</style>
</head>
<body><main>
  <header><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 128" role="img" aria-label="retwin"><path fill="#F8F7F1" transform="scale(2)" d="M0 64V18L18 0H64L50 14H14V50Z M24 64V24H64L50 38H38V50Z"/><g fill="#F8F7F1" transform="translate(155 18)"><path transform="translate(0 0)" d="M0 100V26H17V40C21 31 29 25 41 25H49L42 41H39C25 41 18 49 18 64V100Z" fill-rule="evenodd"/><path transform="translate(46 0)" d="M73 69H18C20 81 27 87 39 87C48 87 54 83 58 77L72 84C65 96 54 102 38 102C15 102 0 86 0 63C0 40 16 24 38 24C60 24 74 40 74 63C74 65 74 67 73 69ZM18 56H56C55 45 48 38 38 38C27 38 20 45 18 56Z" fill-rule="evenodd"/><path transform="translate(124 0)" d="M13 26V8L31 1V26H53L46 41H31V76Q31 85 40 85H49V100H37Q13 100 13 78V41H0V26Z" fill-rule="evenodd"/><path transform="translate(185 0)" d="M0 26H18.5L31 78L46 26H62L77 78L89.5 26H108L86 100H68L54 51L40 100H22Z" fill-rule="evenodd"/><path transform="translate(303 0)" d="M0 26H18V100H0ZM0 0H18V17H0Z" fill-rule="evenodd"/><path transform="translate(335 0)" d="M0 100V26H17V37C22 29 31 24 42 24C59 24 70 35 70 54V100H52V57C52 45 47 39.5 37 39.5C26 39.5 18 47 18 60V100Z" fill-rule="evenodd"/></g></svg><i aria-hidden="true"></i>Field v1</header>
  <section aria-labelledby="title">
    ${test ? '<strong>Test mode</strong>' : ''}
    <div aria-live="polite">
      <h1 id="title" tabindex="-1">Checking your link…</h1>
      <p id="detail"></p>
    </div>
    <noscript><p>Turn on JavaScript and reopen the link in your email to continue.</p></noscript>
    <form id="form" hidden autocomplete="off">
      <div id="operator" hidden>
        <label for="email">Operator email</label>
        <input type="email" id="email" required disabled maxlength="254" autocapitalize="none" spellcheck="false" aria-describedby="hint error">
        <small id="hint">${test ? 'Test mode accepts only delivered@resend.dev.' : 'Check the address before sending. The operator will use it to recover access.'}</small>
      </div>
      <button id="submit" type="submit"></button>
    </form>
    <button id="retry" hidden>Try again</button>
    <p id="error" role="alert"></p>
    <div id="result" hidden>
      <code id="code" tabindex="0" aria-label="Activation code"></code>
      <button id="copy">Copy code</button>
      ${test ? '<small>Use this code in a Retwin sandbox build. The public preview remains free.</small>' :
        `<a href="${app.origin}/about.html#files" id="open" rel="noreferrer noopener">Open Retwin</a>`}
      <p id="status" role="status"></p>
    </div>
  </section>
</main></body></html>`
  return new Response(page, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src data:`,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  })
}
