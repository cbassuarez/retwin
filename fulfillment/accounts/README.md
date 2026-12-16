# Retwin accounts — activation pending

The account implementation can be committed, but its frontend is **off by default**.
Production builds must leave `VITE_RETWIN_ACCOUNTS` unset until the backend and real
authentication are verified. Merely serving the app at `retwin.app` does not enable it.

On December 12, 2026 the Worker was deployed to `accounts.retwin.app` (now version
`2ac9d9d8-cdaa-463b-816a-9b769d6fc879`, from commit `29b127b`), and [schema.sql](schema.sql),
[designs.sql](designs.sql) and [link-target.sql](link-target.sql) were applied to
`retwin-licenses-live`, after checking that no table names clash. The restore point from
before the first change is D1 bookmark
`000000e0-00000000-00005140-060148dea7e6375f8b79157370f3bfae`. `/health`, the Apple
web credentials, origin checks and the Auth0 redirect answer as expected.

Sign-in methods are email and password, Google and Apple. Auth0's `apple` connection
uses Services ID `app.retwin.signin` (return URL
`https://retwin.us.auth0.com/login/callback`), team `S74572Q65M` and Sign in with Apple
key `S57PVZNPBW`; the key itself stays in Auth0 only. Apple can hide the user's email,
and a hidden address never matches a license. Auth0's Google connection still uses Auth0
development keys.

Before activation:

Existing identities now return through their bound provider subject and account
ID, even when a provider changes the verified email. The proof-of-both linking
flow also accepts a different verified address, including Apple's private relay.
A matching email never authenticates or merges an existing account, and linking
does not move another account's identity or legacy license. This correction does
not add Apple purchase claims or enable the production account UI.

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

Pro plans and account deletion ([plans.sql](plans.sql)):

1. Done on December 13, 2026: [plans.sql](plans.sql) applied to `retwin-licenses-live`
   as an additive migration, before the Worker that reads it (`/health` fails without
   it). The restore point from before it is D1 bookmark
   `00000147-00000000-00005140-181a20f908a2a5236e4502635f9b0ab4`.
2. In Auth0, create a machine-to-machine application for the Auth0 Management API with
   only the `delete:users` scope. Store its ID and secret as Worker secrets
   `AUTH0_MGMT_CLIENT_ID` and `AUTH0_MGMT_CLIENT_SECRET`. Without them, deleted accounts
   leave their Auth0 users in `provider_deletions` until the hourly job can delete them.
3. Apple asks for its sign-in tokens to be revoked when an account is deleted. Auth0 does
   this: deleting a user through `DELETE /api/v2/users/{id}` revokes the user's Apple
   refresh tokens, with the connection's own Services ID and key, and Apple emails the
   user that the app's Sign in with Apple access was revoked
   ([Auth0 support](https://support.auth0.com/center/s/article/deleted-apple-users-receive-email-service-id-has-revoked-your-sign-in-with-apple-account)).
   So step 2 also covers Apple. To check it, delete a test account that signed in with
   Apple: the Apple email arrives, and Retwin leaves the iPhone's Settings → Apple
   Account → Sign in with Apple list.

Focused checks:

```sh
npx vitest run src/lib/accountAccess.test.ts src/lib/accountOidc.test.ts src/lib/accountDesigns.test.ts
```

For the isolated, simulated browser exercise, first build with
`VITE_RETWIN_ACCOUNTS=1`, then run `node training/account-browser.mjs` with the
existing Playwright configuration. This exercise does not contact live Auth0,
Cloudflare or Stripe and is separate from the real acceptance checks above.
