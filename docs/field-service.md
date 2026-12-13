# Retwin field service

The default browser preview is open. Only an explicitly configured test build connects to the sandbox. The approved offer is US$99 once per named operator, plus applicable tax. Checkout stays hidden until the production configuration is complete.

A per-seat subscription with a free scan slot replaces this offer when it is adopted. See [pricing, platforms and accounts](pricing.md).

## Where the work happens

| Device | Start here | Boundary |
| --- | --- | --- |
| Phone or tablet browser | Import or start a layout. Preview on a supported phone and mark the floor using two distances. Advanced printed references support camera checks and reports. | The floor scan and live view use the camera on request. Video, printed tags and optional motion work without LiDAR. |
| Computer | Prepare scans, inspect the floor and tape sides, print tags, send a plan and open the returned report. | The file carries the job. The QR opens the public site. The browser supports drop, local projects and install where available. |
| Public web | Open the planner, read limits and review the [terms](../public/terms.html) and [privacy policy](../public/privacy.html). | No account or purchase is required. A deployed build may differ from this checkout. |
| Native companions | Open the plan on [iOS](../native/ios/README.md) or [Android](../native/android/README.md). Compare projected guides with independent marks and return a report. | Development builds. Tracked placement and measured misses remain ungraded. Hardware validation is open. |

Use the browser as the desktop companion. The [desktop shell proposal](desktop-plan.md) covers future large-file and fixed-rig work. Compare the same measured route across camera, motion and depth before attributing a precision gain to a sensor. See [registration](registration.md) for current evidence.

## One field license

**Preview today.** All jobs remain free. Opening Field, using a camera or finishing the preview never consumes the first free job. The default build has no checkout, production verification key or activation screen.

**Direct offer.** Sebastian Suarez-Solis licenses Retwin Field v1 for US$99 once per named field operator, plus applicable tax. Unlimited personal and commercial jobs across the operator’s devices, v1 fixes and model updates are included permanently. Optional major upgrades may cost extra. Preserve access to v1 when the web app updates. For a full refund, the buyer can email support@retwin.app within 30 days of a direct purchase. A full refund ends the right to start new paid work and disables reissue. An offline copy cannot be remotely revoked. The [terms](../public/terms.html) and [privacy policy](../public/privacy.html) cover use, delivery and refunds.

An office planner and a field operator need one license between them. Two operators independently running tape-outs each need a license. Plan, print, practice, try photo or live alignment, review warnings and checks, recover records and export files for free.

**Floor plan tools (Pro).** The camera builds the room, and most jobs never need a floor plan. A few operators need to refine what the camera saw: the 2D drawing, the printed field sheet, manual placement (aim center, two marks, match shared walls) and printed floor tags. These are Pro. They stay off until the operator turns on **Settings → Advanced → Floor plan tools** on the web, iOS or Android. They are free in the preview. The price is not set. A paid build checks its entitlement in one place on each platform: `src/lib/proFeatures.ts`, the `floorPlanTools` setting in `RetwinApp.swift` and `FieldActivity.java`. Independent checks, stops and warnings are never Pro. A purchase confers no model-training rights. Seek separate opt-in permission before collecting any field examples. Verify critical distances independently on site. The [shop test](shop-test.md) is a prerequisite for accuracy claims.

1. Allow one complete real job free. After usable alignment the operator would select **Start first job**. No timer runs during setup. Retries, revisions, repeat visits and the report remain part of the same job. The original plan ID survives new field session IDs and report copies.
2. Check access only when starting another job. Leave work in progress open through tracking loss and recovery. Never suppress an accuracy warning, failure or previous result. An operator should be able to activate before leaving the office and test the downloaded job offline.
3. Keep the purchaser's receipt separate from operator activation. Issue a signed code for the operator and let them recover it by verified email when they replace a phone or lose storage. Reuse it on their companion. Never put the code in a QR link, plan, report or backup.

The [offline policy](../src/lib/fieldAccess.ts) and [tests](../src/lib/fieldAccess.test.ts) use a local first-plan record and reverify the signed activation on load. The code format is unpadded base64url of UTF-8 JSON, a dot and unpadded base64url of the Ed25519 signature over those exact JSON bytes. The claims are `scope` (`retwin.field.v1`), `environment` (`test` or `live`), `operatorId` and `licenseId`. The last two are opaque identifiers. The app must supply its own trusted verification key. See [Web Crypto signature verification](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/verify).

The local first-job record is a convenience. A cleared browser or another device can start fresh. The preview does not write this record. The opt-in browser build uses Web Locks for first-job confirmation, verifies signed codes locally and supports recovery by email. Check interrupted sessions, restricted storage, updates and reinstalls on real devices before enabling commercial use. Review each native store's distribution rules separately.

## Retwin Stripe sandbox

The separate **Retwin** sandbox has a one-time US$99 Field v1 price and a test Payment Link for one operator. It started blank with no inherited event destinations. The public preview has no buy button. Use `npm run stripe:preview` to test the [hosted sandbox](../fulfillment/hosted/README.md) with Resend’s simulator. The [local checkout listener](../fulfillment/README.md) is a separate development tool.

## Shared Stripe account before launch

The owner confirmed that dmosh and Retwin operate under the same name. [Stripe requires separate accounts for independently operated projects](https://docs.stripe.com/get-started/account/multiple-accounts). [Payment Link terms and privacy links](https://docs.stripe.com/payment-links/customize) use the account's public details. Confirm that customers of both products see the correct seller, policies, support details and statement description.

**Release blocker.** The inspected dmosh source at `ed5631a`, `fulfillment/src/worker.mjs`, accepts any completed Checkout Session with an email. A second webhook will not stop that handler from receiving Retwin purchases. A separate local change in the dmosh checkout now validates its own link, price, product, quantity and payment and deduplicates deliveries. Configure, deploy and verify that change on every receiving route before sharing live events. No production dmosh or Stripe routes changed during sandbox testing.

1. On the same Stripe account, create separate Retwin test and live products, prices and one-time Payment Links. Keep test and live identifiers separate. Do not reuse dmosh's license seed, product, link or webhook signing secret.
2. Use a separate server endpoint. Verify the [Stripe signature on the raw request](https://docs.stripe.com/webhooks) before any fulfillment. Handle completed and asynchronous success events. Retrieve the session with expanded line items from Stripe. Normalize expanded product and payment link objects to IDs.
3. Use [the decision function](../fulfillment/checkout.ts) only on those trusted inputs. Check mode, price, product, payment link, quantity, paid status and environment. Neither a success redirect nor user-supplied metadata can unlock a license.
4. Follow [Stripe's fulfillment guidance](https://docs.stripe.com/checkout/fulfillment). In one transaction persist the license and delivery job under the unique order ID. Retry delivery of that same license. Keep secrets on the server. No scans, images, session notes, or measurements enter Stripe or the email service.
5. Before launch, run one test purchase for each product through both endpoints. Replay each event twice, then concurrently. Verify exactly one matching email, no cross-product email, no license for unpaid or cancelled sessions, offline activation and recovery. Test that a dmosh key fails in Retwin and vice versa. Record refund handling and confirm purchase descriptors with the owner.

The hosted sandbox covered purchase, operator assignment, confirmation, activation, recovery of the same code and a full refund. A second test order delivered approved one-time copies of all four messages to a real inbox. The [device check](../fulfillment/hosted/README.md#test-on-a-field-device) passed in a desktop browser. The two local handlers passed cross-product tests with simulated providers. Hosted cross-product verification, field-device acceptance, production setup and direct production delivery remain open. Production requires the exact US$99 subtotal and verifies the captured total including any Stripe tax. Confirm the final offer and local currency presentation before opening sales.
