# Pricing, platforms and accounts

Proposal of December 12, 2026. When adopted, it replaces the one-time US$99 offer in [field service](field-service.md). Until then the live site still sells that offer (the `RETWIN_FIELD_LIVE` repository variable is set). The [terms](../public/terms.html) still say "There's no subscription".

## Decided

| Tier | Includes |
| --- | --- |
| **Free**, on every platform | One scan slot. A scan holds the slot for 30 days from import. Then the scan is removed and the slot is free again. Slots do not add up. Deleting a scan early does not free the slot. |
| **Pro**, per seat, monthly or yearly | Accounts, storage past 30 days, more than one file or layout, and the advanced tools (floor plan tools, manual placement, floor tags). |
| **Accounts** | For Pro only. Free use needs no sign-in (see Accounts). |

Independent checks, stops, warnings, reports and exports are never Pro. When a free scan expires, keep its report and offer the export first. Do not expire a scan while its camera session is open.

## What the stores allow

Checked on December 12, 2026 against the [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) of October 16, 2026.

| Rule | Effect on Retwin |
| --- | --- |
| 3.1.1: features unlocked in an app use in-app purchase (IAP). License keys, QR codes and AR markers may not unlock anything. Outside the US storefront, no buttons, links or calls to action toward other ways to pay. | Inside the App Clip and the app, the Stripe link is allowed only on the US storefront. Entering a license code is never allowed. |
| 3.1.3(b): an app may honor web purchases only if the same items are also IAP in the app. | Signed-in Pro in the app needs IAP in the app too. |
| 3.1.3(c): sales only to organizations for their staff can skip IAP. Single-user sales must use IAP. | Team seats bought by a company on the web are fine. A one-seat personal plan is not covered. |
| 3.1.2(a): an auto-renewable subscription lasts at least 7 days and works on all of the user's devices. | Fits the account model. |
| 4.8: Google sign-in needs a private option as well. | Sign in with Apple covers it (done). |
| 5.1.1(v): an app that creates accounts must also delete them. | Not built. A blocker for the app. |
| App Clips cannot use IAP ([Apple DTS answer](https://developer.apple.com/forums/thread/751765)). Use `SKOverlay` to suggest the full app. | The App Clip never sells. |
| US link-out fee: the Ninth Circuit [let Apple charge a cost-based commission](https://www.fenwick.com/insights/publications/ninth-circuit-largely-upholds-ruling-in-epic-v-apple) on linked purchases. The amount is not set, and Apple has applied to the Supreme Court. | Do not build the plan around fee-free US links. |
| IAP commission: 15% in the Small Business Program (under US$1M a year), and 15% on any subscription after its first year. | |
| IAP subscriptions have no quantity. | One seat per Apple purchase. Leave Family Sharing off. |

Apple's rules do not reach Safari or a Home Screen web app. Those are the web.

Google Play requires Play Billing. In the US, alternative billing and links are allowed, and Google has [charged fees on them since October 1, 2026](https://refundhalt.com/blog/google-play-us-alternative-billing-refunds). Check the Play Console before relying on a figure. The Mac App Store also requires IAP. The Microsoft Store lets apps other than games use their own payment.

## Where each platform sells

| Surface | Sells Pro | How |
| --- | --- | --- |
| retwin.app in any browser, including iPhone Safari and the Home Screen web app | Personal and team | Stripe. This is the main store. |
| iPhone App Clip | No | No prices, no buy link, no code entry. Shows Pro from the signed-in account. A link to retwin.app is optional on the US storefront only. |
| iPhone app (the App Clip's parent) | Personal only | StoreKit 2 IAP, monthly and yearly, one seat. Team members sign in. |
| `native/ios` (Retwin Field) | Do not ship | Keep one App Store app. Move anything it still needs into the parent app. |
| Android | Through the web | Chrome WebXR. No Play app. `native/android` stays a development build. |
| Desktop shell (planned, Tauri) | Through the web | Direct download from GitHub Releases. Not the Mac App Store. |

**Put the paywall on the web, before the camera.** The free slot is used at scan import, and import happens in a browser. So the decision to buy comes before the plan goes to the phone. On iPhone the camera is the App Clip, which cannot sell. Today the gate is **Start first job** after alignment (`FieldStart`), which on iPhone is inside the App Clip.

## Prices

**Set in App Store Connect on December 12, 2026: US$9.99 a month or US$109.99 a year, per seat** (`app.retwin.pro.monthly`, `app.retwin.pro.yearly`, group Pro). The same price applies on the web and to each team seat, with no volume discount at launch. A yearly plan paid monthly is left out for now: at $9.99 a month it would cost the same as the monthly plan with a 12-month commitment, and it needs the iOS 26.5 SDK.

The research below recommended $19.99 / $199.99. It stays as the evidence for a later price change.

| Evidence (December 12, 2026) | Figure |
| --- | --- |
| Live US App Store prices of the entry paid tier, per month and per year | magicplan Sketch $12.99 / $129.99 · Polycam Pro $26.99 / $199.99 · Twindo Essentials $29.00 · Shapr3D Solo $32.99 / $249.99 · SiteScape Pro $49.99 / $499.00 · Matterport sells no IAP |
| Yearly price as a multiple of monthly | magicplan and SiteScape 10 times · Polycam and Shapr3D 7.4 to 7.6 times |
| BLS OEWS May 2025 national median hourly wage | carpenters $29.12 · carpenter helpers $21.05 · set and exhibit designers $36.17 · construction supervisors $38.42 |
| Value of one job (stand-in until a real shop timing replaces it) | 1.5 crew-hours saved by a carpenter and a helper, wages only, = $75.25 |
| Net per seat at $9.99 / $109.99 (set) | Apple (15%) $8.49 / $93.49 · Stripe (2.9% + 30¢ + 3.5%, domestic card) $9.05 / $102.65 |
| Net per seat at $19.99 / $199.99 (researched) | Apple (15%) $16.99 / $169.99 · Stripe $18.41 / $186.89 |

The reasons:
- Retwin needs a scan from another app first, so it sits below the scanners and CAD tools and above magicplan's sketch tier.
- A paying operator runs 2 or more jobs a month, which is worth $150 or more. At 2 jobs, $19.99 keeps 13% of that value, inside the usual 10–20%. At more jobs it keeps less. $29.99 would be at the top of that range for a tool whose field accuracy is still being checked.
- The researched yearly price is 10 times monthly, which is about 2 months free, as magicplan and SiteScape do. The set yearly price is 11 times monthly, about 1 month free.
- A year costs twice the old US$99 license, so the lifetime seats of earlier buyers stay a clear gain for them.
- The fallback is $14.99 / $149.99 if the price survey puts the acceptable range lower.

**Checks:**
1. App Store Connect shows US proceeds of $8.49 / $93.49 at 15%, or $6.99 / $76.99 at 30% before the Small Business Program applies.
2. A Stripe sandbox subscription at $9.99 with a US test card shows a fee of $0.94 ($0.59 processing plus $0.35 Managed Payments). If test mode leaves out the Managed Payments part, check the first live charge.
3. A Van Westendorp survey of 10 or more fabricators or installers puts $9.99 between too cheap and too expensive. If $9.99 falls below that range, raise the price for new subscribers.
4. After launch, 5% or more of the people who use up the free slot subscribe within 60 days, and 30–50% of subscriptions are yearly.

The other rules:

- Use the same list price on every rail. Teams buy on the web, so Apple's share stays small. A different iOS price adds support work and copy that the app may not show outside the US.
- Yearly at 10 times monthly is the usual offer.
- Apple refunds IAP purchases itself. The 30-day refund is for direct purchases only, so the terms must say so.
- Buyers of the US$99 offer keep a lifetime seat. Their terms promise a perpetual license, and their codes carry no expiry.

## Accounts

Today an account is a verified email with a paid order (`accounts.email UNIQUE`). There are three sign-in methods. Apple can hide the email. An IAP subscription belongs to an Apple ID, not to an email. Team seats go to people by email. With email as the key, one person gets two or three accounts, and a purchase can match none of them.

1. **The account ID is the key.** Sign-in methods are ways into it. An email is a contact address and an invitation target, never a login key.
2. **Never merge by email.** If a new sign-in has the same verified email as an account, ask the user to sign in with the existing method and add the new one. This is the current proof-of-both flow.
3. **Merge two existing accounts only with proof of both.** The account that pays survives. Methods, designs and seats move to it. If both pay, merge and keep both bills. Tell the user which bill to cancel. An Apple bill can only be canceled in iOS Settings.
4. **Entitlements belong to the account.** Each row has a source (a Stripe subscription, an Apple `originalTransactionId` or a legacy order), a seat count and a period end. Pro means the account holds an active seat.
5. **Seats.** An owner buys N seats on the web and invites people by email. An invitee accepts through the link while signed in with any method. This also works for hidden Apple emails. The owner does not need a seat.
6. **IAP.** Set `appAccountToken` to the account ID (already a UUID). Verify with the App Store Server API and Server Notifications V2. If **Restore purchases** runs in another account, the Apple seat moves to the signed-in account.
7. **Hidden Apple emails.** Register `licenses@retwin.app` for Apple's Private Email Relay. Without it, mail to relay addresses is not delivered.
8. **Deletion.** Delete the account in the app and revoke the Sign in with Apple tokens. Tell the user that an Apple bill continues until they cancel it in Settings.

**Decided on December 12, 2026: accounts are for Pro only.** Free use needs no account and no sign-in. An account exists only while it holds, or once held, a seat. How the problems of that rule are handled:

- **A web purchase before the account exists.** Stripe Checkout collects an email. A verified sign-in with that email claims the seat once. This is the current flow for the US$99 license. An Apple sign-in with a hidden email cannot match, so checkout says to share the real email.
- **An App Store purchase before the account exists.** No email match: at sign-in, the app sends the purchase's signed transaction (`jwsRepresentation`) to the Worker. The Worker verifies it against Apple's certificate chain, then attaches its `originalTransactionId` to the new account. A purchase made while signed in also carries `appAccountToken`. This works with a hidden email.
- **A team invitation.** The invitation is the seat. Accepting it with any sign-in method creates the account.
- **The free slot.** It stays on each device (`freeSlot.ts`). Clearing the app's data, or switching between Safari, the Home Screen web app and the App Clip, starts a new slot. This is accepted.
- **When Pro ends.** The account stays, read-only: sign in, open and delete saved designs, delete the account. Nothing new saves to it, and no new sign-in method links to it. Apple's deletion rule still applies.
- **Merging** stays proof-of-both, as in rules 2 and 3.

If accounts stay Pro only, each purchase must create the account: Stripe from the checkout email, and Apple through Sign in with Apple in the same flow. The free slot is then counted in each browser's storage only.

## Work in order

1. Done (3c731c3): the App Clip and the app show no **Buy Pro**, US$99 text or **Enter code** (`webSales()` in `appClip.ts`).
2. Account deletion in the app: built (`AccountDelete.tsx`, `DELETE /account` in the account Worker, `plans.sql`). It deletes the account at once and queues its Auth0 users for the Management API. Deleting the Auth0 user also revokes its Apple tokens ([Auth0 support](https://support.auth0.com/center/s/article/deleted-apple-users-receive-email-service-id-has-revoked-your-sign-in-with-apple-account)), so Apple's revocation rule is met once the Worker has its Management API credentials. Accounts must not launch without them.
3. Schema: account emails, entitlements, seats and slots. `accounts.email` stops being the key.
4. Stripe subscriptions with quantity as seats, the `customer.subscription.*` and `invoice.*` events, and the customer portal. Take the one-time Payment Link down at the switch.
5. Signed offline codes get an expiry (period end plus a grace period). Legacy codes stay perpetual.
6. Replace the first-job record (`fieldAccess.ts`) with the 30-day slot, used at import.
7. Update the terms, privacy policy, About page and `FieldLicense` copy in all languages.
8. StoreKit 2 in the parent app only. Done on the `pro-subscriptions` branch:
   - `native/clip/Shared/Store.swift`: products, status, buy, restore and manage over the `retwinStore` bridge, and `Transaction.updates`. `Retwin.storekit` holds the same products for simulator runs.
   - `src/lib/nativeStore.ts` and `src/lib/pro.ts`: one Pro check. Gates apply only where `__retwinNative.store` is true, so the web and the App Clip keep the free preview until Stripe subscriptions launch.
   - `src/lib/freeSlot.ts`: one new scan each 30 days, per device until accounts count it.
   - `ProSheet.tsx`: the paywall, with prices from StoreKit, the renewal terms and links.
   - Still to do: pass the storefront country, and `appAccountToken` once accounts hold entitlements.

## Store setup

These steps are in the dashboards. The code steps are in the list above.

### App Store Connect

1. **Business → Agreements:** make sure the Paid Applications agreement is active, with bank, tax (W-9) and contacts. Without it, no IAP sells. Checked on December 13, 2026: the agreement, the bank account and the W-9 are active.
2. **[Small Business Program](https://developer.apple.com/app-store/small-business-program/):** the Account Holder enrolls and lists every associated developer account. The commission drops from 30% to 15% from the date Apple sets. Over US$1M of proceeds in a year ends it for that year and the next.
3. **App → Monetization → Subscriptions:** create the group **Pro**, with a display name in each app language. Done in English (U.S.) on December 13, 2026: **retwin Pro**. The other app languages are still to add.
4. In that group, create two subscriptions at the same level, so that a change between them is a crossgrade:
   - `app.retwin.pro.monthly`, 1 month
   - `app.retwin.pro.yearly`, 1 year

   A product ID cannot be used again, even after deletion.

   For each one:
   - Set the US price to the web price. Let Apple equalize the other storefronts, or set them by hand.
   - Add a display name and description in each language. Done in English (U.S.): **retwin Pro Monthly** and **retwin Pro Yearly**, "Pro tools and storage for one seat, monthly" (or "yearly").
   - Add a review screenshot of the app's paywall. Still to do, from a build with `Store.swift`.
   - Leave **Family Sharing** off. Once it is on, it cannot be turned off.
   - No introductory offer. The free slot is the trial.
5. **Billing Grace Period:** turn it on. On: 16 days, all renewals, production and sandbox.
6. **App Information → App Store Server Notifications:** enter version 2 URLs for production and sandbox. They point at an accounts Worker route that does not exist yet.
7. **Users and Access → Integrations → In-App Purchase:** generate a key. Store the key, its ID and the issuer ID as Worker secrets.
8. **Users and Access → Sandbox:** add test accounts.
9. **App Privacy:** add **Purchases → Purchase history**, linked to the user, once a retwin server receives purchases (a `jwsRepresentation` at sign-in, or the notifications in step 6). Until then the app collects nothing: the label **Data Not Collected** was published on December 13, 2026, with the privacy policy URL and `privacy.html#rights` as the privacy choices URL.
10. **Metadata:** add a Terms of Use (EULA) link next to the privacy policy. Done on December 13, 2026: the description ends with a Pro section and links to `terms.html` and `privacy.html`. The license agreement stays Apple's standard one, which `terms.html#pro` names. The paywall links to both pages.
11. **Submit:** the first subscriptions must go with a new app version. Add them in the version's **In-App Purchases and Subscriptions** section. That section appears once both subscriptions have their review screenshots. Build 1 has no `Store.swift`, so a new build is needed first.

Apple sells no seats, so team licenses need nothing here. Team members sign in to the app.

### Stripe (the Retwin sandbox first, then live)

1. **Product:** create **Retwin Pro** with a SaaS tax code. Add two recurring prices, monthly and yearly, in USD per unit, where one unit is one seat. Turn on Managed Payments for both (`managed_payments.enabled`), as for the US$99 offer.
2. **Settings → Billing → Customer portal:** allow:
   - cancel at period end
   - change between monthly and yearly
   - change the seat count
   - update the card
   - see invoices
3. **Settings → Billing → Subscriptions and emails:**
   - Turn on Smart Retries, and cancel the subscription after the last failed retry.
   - Email failed payments and the yearly renewal reminder. Some US state auto-renewal laws require that reminder.
4. **Restricted key:**
   - write: Checkout Sessions, Customers, Customer portal sessions, Subscriptions
   - read: Invoices, Charges, Refunds
5. **Webhook destination:** a new one, apart from the one-time offer. Send these events:
   - `checkout.session.completed`
   - `customer.subscription.created`, `.updated` and `.deleted`
   - `invoice.paid` and `invoice.payment_failed`
   - `charge.refunded`
   - `charge.dispute.*`
6. **Test:** use test clocks to run renewals, failed cards, seat changes and cancellations.
7. **Launch:**
   - Turn off the US$99 Payment Link.
   - Replace `RETWIN_FIELD_LIVE` with the subscription configuration.
   - Publish the new terms.

## Open decisions

1. Decided: accounts for Pro only (see Accounts).
2. Does Pro storage include the scan files? Today the account copy excludes them, and the privacy policy says so.
3. Decided: IAP in the parent app (`Store.swift`).
4. A US-only retwin.app link in the App Clip and the app.
5. Decided: $9.99 / $109.99 (see Prices).
6. How long a read-only account keeps its layouts after Pro ends.
