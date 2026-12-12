# Retwin Field v1 fulfillment

The [sandbox Worker](https://retwin-licenses-sandbox.cbassuarez.workers.dev/health) and its D1 database are named `retwin-licenses-sandbox`. The [configuration](wrangler.toml) targets only the Retwin test environment. The default web build remains a free preview. No browser or desktop process needs to stay running for Stripe events or retries.

## Try a test purchase

1. From the Retwin root with Node 22.22 or 24 and dependencies installed, run `npm run stripe:preview`. Open the printed About link. The script uses a temporary build and binds to loopback. The **Sandbox** label must be present.
2. Choose **Buy Field** or open [the test Payment Link](https://buy.stripe.com/test_7sY14oaNW326dmbaWj0gw00?prefilled_email=delivered%40resend.dev). Confirm **Sandbox**, **Retwin Field v1**, one unit and **US$99**. Use only `delivered@resend.dev`, a [Stripe test card](https://docs.stripe.com/testing#cards), fictitious details and no Link saving. A purchase from another address won't create a hosted test order.
3. In [Resend Emails](https://resend.com/emails) open the latest **[Test] Retwin · Choose your field operator** for the [delivery simulator](https://resend.com/docs/dashboard/emails/send-test-emails). Open **Choose operator** in the email preview. Confirm the same simulator address. Open **Confirm your operator email** and explicitly confirm. The code appears on the private page and in **Your Field activation code**.
4. Use **Enter code** in the test app, reload and check activation. Request **Recover code**, open the recovery email and confirm the recovered code is identical. A second use of the link must fail. All test purchases share one simulator address. Use the timestamps and Resend IDs to distinguish orders.
5. On that exact payment in the **Retwin sandbox**, simulate a full refund. Use **Replace code** to check the original code again online. Expect a refund message. Request recovery again and confirm no further mail for that order. Stripe event resends must leave one order. Close the preview with Ctrl+C.

The simulator has no personal inbox. Delivery status in Resend shows the simulator outcome. The optional [local Stripe listener](../README.md) has a separate local test signer and database. Leave it off for this check.

## Verification record

On December 12, 2026, Stripe sent a signed sandbox checkout directly to Cloudflare. After fixing the Worker's [redirect handling](https://developers.cloudflare.com/workers/runtime-apis/request/), retrying the saved event produced one paid order. Resend marked four messages delivered to its simulator. The activation email contained the same code as the confirmation page. The browser accepted it, retained it on reload and recovered that exact code. Reusing the assignment and recovery links failed.

A simulated US$99 full refund blocked activation online and after reload. One sequential and two concurrent checkout resends plus a post-refund recovery request left one refunded order, four messages and no unused links. The scheduled Worker reconciled two overlapping refund events and cleared expired rate limits. All four distinct Stripe events finished with no outstanding errors.

Run `node fulfillment/check-products.mjs` from the Retwin root for the offline cross-product check. It requires both projects' dependencies, a sibling `../dmosh` checkout with its fulfillment changes, and a debug build from `cargo build -p licctl` there. Both handlers receive both products with repeated, concurrent and delayed events. The check uses simulated Stripe and Resend responses, separate in-memory ledgers and temporary keys. Across 24 deliveries there was one purchase email per product and no cross-fulfillment. Each verifier rejected the other product's license. This check cannot establish which code runs at the dmosh production endpoint.

## What the service does

| Step | Behavior |
| --- | --- |
| Payment | [Stripe webhook](stripe.ts) verifies the signature over raw bytes, checks mode and Payment Link, and stores an event reference before acknowledging. It fetches the current session, exact line item, payment, charge and refund list from Stripe. Duplicate and delayed success notifications share one order per session and payment. |
| Assignment | The buyer gets a 24-hour single-use link. They can name themselves or a different operator in production. A 15-minute confirmation goes to the chosen operator. No license exists until confirmation. |
| Activation | [One atomic claim](claims.ts) consumes the token, stores a signed Ed25519 code and queues the activation email. The code contains opaque IDs, environment and product scope. The signing key never leaves the Worker. The public verification key ships only in a configured build. |
| Recovery | The app sends an email address and receives a generic response. Unassigned purchases can restart assignment. Pending operators can get a fresh confirmation. Confirmed operators get their original code through a 15-minute link. After assignment the buyer cannot recover another person's code. Requests cover up to five recent matching paid orders. |
| Delivery | [Outbox](mail.ts) checks the current order, recipient and link before sending. Leased attempts retry with the same [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). Ambiguous attempts stop before the 24-hour window closes. Expired links require a new request. |
| Refunds | A human decides eligibility and initiates the refund in Stripe. The restricted Worker key cannot issue refunds. Successful full refunds invalidate outstanding links, cancel pending mail and block reissue. Partial or pending refunds pause issuance and recovery. Failed or canceled refunds can restore paid status after reconciliation. Disputes stay under manual review, including closed disputes. |

The browser checks the signed code locally and sends only the license ID on activation or a new paid start. Only a known full refund is cached as a permanent block on new jobs. Network failure leaves an offline code usable. Previously started work, the first free plan, reports and exports remain accessible. The first plan and most recent paid plan are remembered locally. Clearing site storage removes local history. First-job confirmation uses Web Locks. The optional checkout controls are in English. The native companions have no new purchase flow.

Claim pages remove the fragment before any network request for the token. Previewing a link does not consume it. Rate limits use keyed hashes and 15-minute windows. Never log codes, tokens or email bodies. D1 contains email addresses and activation codes. Limit access to D1, Resend, Cloudflare and their backups. Files, images, plans and measurements stay out of fulfillment.

## Operate the sandbox

The Worker starts processing immediately after accepting events and checks the inbox and outbox every five minutes. Failed Stripe requests retry with backoff. D1 leases expire after 90 seconds. A stale read racing a newer refund can report `Order changed` until the next retry. Check these summaries from the repository root with the correct Cloudflare account.

```sh
cfg=fulfillment/hosted/wrangler.toml
npx wrangler@4.112.0 d1 execute retwin-licenses-sandbox --remote -c "$cfg" \
  --command "SELECT type,status,last_error,count(*) AS n,max(attempts) AS attempts FROM webhook_events GROUP BY type,status,last_error"
npx wrangler@4.112.0 d1 execute retwin-licenses-sandbox --remote -c "$cfg" \
  --command "SELECT kind,status,count(*) AS n,max(attempts) AS attempts FROM outbox GROUP BY kind,status"
npx wrangler@4.112.0 d1 execute retwin-licenses-sandbox --remote -c "$cfg" \
  --command "SELECT status,count(*) AS n FROM orders GROUP BY status"
```

- Investigate repeated `queued` errors, expired processing leases, `review` mail and persistent holds. Verify Stripe's event history, the current payment and the Resend message status. `sent` means API acceptance. Check bounces separately. Repair configuration or use a fresh recovery request. Preserve deduplication records.
- A failed signature or database write before acceptance requires redelivery from Stripe. After acceptance, retries use the saved event. Duplicate events don't create another delivery. A price, currency, quantity or product mismatch fails the purchase check. Reconcile Stripe paid sessions against D1 before changing offers.
- For an incorrect address, unavailable inbox, more than five matching purchases, a partial refund or a dispute, verify the original purchase in Stripe before any manual intervention. Never send a code to an unverified replacement address.
- Run `npm run test:stripe` and `npm run typecheck` before redeploying. Preview the bundle with `npx wrangler@4.112.0 deploy -c fulfillment/hosted/wrangler.toml --dry-run`. Omit `--dry-run` only for this sandbox. Use a dedicated migration for changes to existing tables. [schema.sql](schema.sql) initializes an empty database.

## Before enabling sales

1. Confirm the seller and whether dmosh and Retwin share a business. Review [account separation and policies](../../docs/field-service.md#shared-stripe-account-before-launch). Set the support address, statement descriptor, refund process, privacy terms, tax and currency behavior. US$99 once per named operator and a 30-day full refund are proposed terms. The current checks require exactly 9,900 USD cents, including the final captured total. Verify that any tax, discount or currency settings match both [purchase](../checkout.ts) and [payment](stripe.ts) checks.
2. If sharing an account, deploy the dmosh guard first. Follow the dmosh repository's `fulfillment/README.md`, configure the dmosh IDs, D1 ledger and credentials, preserve its desktop signer, and reconcile historical orders. Confirm every legacy webhook has been updated or retired. Test both products through both hosted destinations using their own isolated credentials before accepting money.
3. Give production a separate Worker, D1 database, keys and reviewed configuration. Keep the sandbox file unchanged. Use the ignored `wrangler.live.toml`, `workers_dev = false`, the custom domain `licenses.retwin.app`, `ORIGIN = "https://licenses.retwin.app"`, `APP_ORIGIN = "https://retwin.app"`, `ENVIRONMENT = "live"` and initially `MAIL_MODE = "off"`. Remove `TEST_RECIPIENT`. Apply the schema to the new database. Pin the live product, one-time price, link and verification key. Leave checkout unavailable until ready.
4. Store new secrets directly in the production Worker. Use a Stripe restricted read key for Checkout Sessions, Payment Intents and Charges & Refunds (`STRIPE_SECRET_KEY`), a unique destination secret (`STRIPE_WEBHOOK_SECRET`), a sending-only key for retwin.app (`RESEND_API_KEY`), an independent random 32-byte base64url `TOKEN_SECRET` and a separate Ed25519 PKCS#8 DER base64url `SIGNING_KEY`. Keep a protected recovery copy of the production signer before use. `VERIFY_KEY` is the matching raw public key in unpadded base64url. Plan key rotation before issuing perpetual licenses. A new key alone would invalidate existing codes.
5. Configure a direct-account [Stripe snapshot destination](https://docs.stripe.com/webhooks) at `/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed`. Set monitoring for failed events, held orders and failed mail. Keep email link tracking off. Verify the sending identity and an approved real inbox separately before switching to `MAIL_MODE = "live"`. A verified sending domain alone does not provide a support inbox.
6. Build the release only with the matching public settings `VITE_FIELD_ENV=live`, `VITE_FIELD_API=https://licenses.retwin.app`, `VITE_FIELD_CHECKOUT` (the live buy.stripe.com URL) and `VITE_FIELD_PUBLIC_KEY`. Test supported devices, offline use, storage resets, updates and the first-job alignment flow. Publish only after launch approval. To pause new sales disable the Payment Link and return to a free preview build. Keep fulfillment and refund processing available for existing buyers.
