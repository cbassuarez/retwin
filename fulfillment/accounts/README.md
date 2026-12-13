# Retwin accounts — activation pending

The account implementation can be committed, but its frontend is **off by default**.
Production builds must leave `VITE_RETWIN_ACCOUNTS` unset until the backend and real
authentication are verified. Merely serving the app at `retwin.app` does not enable it.

On December 12, 2026 the Worker was deployed to `accounts.retwin.app` (version
`0a69fc83-8dbd-4dab-be5c-dc33c40bb40f`) and [schema.sql](schema.sql) and
[designs.sql](designs.sql) were applied to `retwin-licenses-live`, after checking that no
table names clash. The restore point from just before is D1 bookmark
`000000e0-00000000-00005140-060148dea7e6375f8b79157370f3bfae`. `/health`, the Apple
web credentials, origin checks and the Auth0 redirect answer as expected. The table of
sign-in methods also accepts `apple`, so Sign in with Apple needs no table rebuild; the
Worker itself still accepts only Google and password. Do not enable Auth0's Apple
connection for this application until the Worker handles `apple|` subjects. Auth0's
Google connection still uses Auth0 development keys.

Before activation:

1. Done: [schema.sql](schema.sql), then [designs.sql](designs.sql), applied as
   additive migrations. The configured `retwin-licenses-live` D1 database already
   contains live licensing orders. Preserve those tables and records; do not
   initialize, replace or reset the database.
2. Done: [worker.ts](worker.ts) deployed with [wrangler.toml](wrangler.toml) on
   `accounts.retwin.app`. After any change, verify HTTPS, `/health`, exact application
   CORS and the registered Auth0 callback/logout URLs again. The configuration
   disables workers.dev and preview URLs.
3. Replace Auth0's Google development keys with Retwin's production Google OAuth
   credentials. Keep all private credentials out of the frontend and repository.
4. Verify real email/password and Google sign-in, verified-email and paid-operator
   access, explicit linking with proof of both identities, logout, refunds, and
   saving/opening/deleting designs across devices. Preserve local unsaved work.
5. Build with `VITE_RETWIN_ACCOUNTS=1`, deploy, and verify that exact production
   build. Leave the flag unset to keep the account entry points off. The Pages
   workflow intentionally does not enable it yet.

Focused checks:

```sh
npx vitest run src/lib/accountAccess.test.ts src/lib/accountOidc.test.ts src/lib/accountDesigns.test.ts
```

For the isolated, simulated browser exercise, first build with
`VITE_RETWIN_ACCOUNTS=1`, then run `node training/account-browser.mjs` with the
existing Playwright configuration. This exercise does not contact live Auth0,
Cloudflare or Stripe and is separate from the real acceptance checks above.
