# Retwin accounts — activation pending

The account implementation can be committed, but its frontend is **off by default**.
Production builds must leave `VITE_RETWIN_ACCOUNTS` unset until the backend and real
authentication are verified. Merely serving the app at `retwin.app` does not enable it.

As checked on December 12, 2026, the accounts Worker and `accounts.retwin.app` do not
exist, and the configured database has no account tables. Auth0 has email/password
and Google enabled, but Google still uses Auth0 development keys. Local focused
tests and simulated authentication do not establish production acceptance.

Before activation:

1. Review and apply [schema.sql](schema.sql), then [designs.sql](designs.sql), as
   additive migrations. The configured `retwin-licenses-live` D1 database already
   contains live licensing orders. Preserve those tables and records; do not
   initialize, replace or reset the database.
2. Deploy [worker.ts](worker.ts) using the reviewed [wrangler.toml](wrangler.toml),
   configure `accounts.retwin.app`, and verify HTTPS, `/health`, exact application
   CORS and the registered Auth0 callback/logout URLs. The current configuration
   disables workers.dev and preview URLs; domain permissions may be needed.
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
