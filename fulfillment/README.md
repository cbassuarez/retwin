# Retwin Field checkout testing

The **Retwin** Stripe sandbox has one Field v1 product, a US$99 one-time price and a Payment Link for one operator. [The listener](listen.ts) pins their test IDs and checks the active account and offer before listening. Use only `delivered@resend.dev` and a Stripe test card.

**For the hosted service**, run `npm run stripe:preview` and open the printed About link. The [sandbox and launch guide](hosted/README.md) covers the deployed Worker, operator assignment, Resend, recovery, refunds and product isolation. No local Stripe login or listener is needed for that flow.

## Run locally

1. Use Node 22.22 or 24, the repository dependencies and [Stripe CLI](https://docs.stripe.com/stripe-cli) 1.56.3. The script uses `~/.local/share/retwin/bin/stripe` if installed there, otherwise `stripe` on the path.
2. If the profile needs authorization, use the command below. Select **Sandboxes → Retwin** only. Keep the other accounts unchecked and leave `STRIPE_API_KEY` unset.

   ```sh
   mkdir -p -m 700 "$HOME/.config/retwin/stripe-test"
   cli="$HOME/.local/share/retwin/bin/stripe"
   if [ ! -x "$cli" ]; then cli=stripe; fi
   "$cli" login --config "$HOME/.config/retwin/stripe-test/retwin.toml"
   ```

3. From the repository root run `npm run stripe:listen`. Wait for the listening message. In the Retwin sandbox open **Payment Links → Retwin Field v1**, follow the link, verify the Sandbox label and use a [Stripe test card](https://docs.stripe.com/testing#cards). Leave Link saving off.
4. Look for `Test license queued locally.` in the terminal. Check the completed session in Stripe. Stop the listener with Ctrl+C. The link still accepts test checkouts while the listener is offline. Start it before testing because it does not fetch past events.

## What happens

The Stripe CLI forwards only this account's `checkout.session.completed` and `checkout.session.async_payment_succeeded` snapshots to an ephemeral loopback port. [The handler](webhook.ts) checks the raw signature, retrieves the current session with expanded line items and applies [the purchase checks](checkout.ts). A failed lookup or write returns HTTP 503. Check the session and queue before repeating a test. A fresh checkout creates a new order.

The local folder `~/.config/retwin/stripe-test/` holds the CLI profile, the generated Ed25519 test key and `orders.sqlite`. [One SQLite row](orders.ts) holds the test email, signed code and queued delivery per Checkout Session. Keep these files private and outside web assets, reports and source control. The listener itself sends no mail. The same purchase also reaches the hosted sandbox independently. Only the hosted signing key works with the opt-in sandbox build. The public preview has no test key or activation form.

## Evidence and limits

Run `npm run test:stripe` for local signature, order, retry and offline policy tests. They use synthetic data, loopback HTTP and SQLite without Stripe access.

On December 12, 2026, one hosted sandbox card checkout reached the local listener. Stripe showed one completed, paid US$99 session. Retwin verified the saved code on offline reload and rejected it with the live environment selected. Two sequential and three concurrent local replays of that event, signed again for the test and checked against Stripe, left the single original code and delivery intact.

The listener runs only on this machine. GitHub Pages serves static files. See the [launch checks](../docs/field-service.md#shared-stripe-account-before-launch) before enabling any live sales.
