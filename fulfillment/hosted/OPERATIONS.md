# Retwin Field v1 sales

Use [Field access](https://retwin.app/about.html#files) for sales, activation and recovery. The [terms](https://retwin.app/terms.html) cover the US$99 one-time operator license, applicable tax and the 30-day refund window. The [privacy policy](https://retwin.app/privacy.html) covers order and device data.

## Check the first real order

1. In [Stripe](https://dashboard.stripe.com/payments), find a successful **Retwin Field v1** payment. Check the item, quantity one, US$99 subtotal and tax. For delayed methods, wait for payment success. The customer can leave the success page without affecting delivery.
2. Check the Retwin destination in [Stripe Workbench](https://dashboard.stripe.com/workbench/webhooks). A successful webhook response means the service received the event. Confirm a paid order and a sent assignment in the counts below. A Retwin purchase should never cause a dmosh email.
3. In [Resend](https://resend.com/emails), check delivery of **Choose your field operator**. Only the buyer receives this step. The buyer has 24 hours to name an operator. The operator confirms their email within 15 minutes and receives the code. Until confirmation, a paid order without a code is expected.
4. For a missing or expired link, use **Recover code**. Enter the buyer address before assignment or the operator address after assignment. The operator can request a fresh confirmation or recover the existing code. Recovery links expire after 15 minutes. Keep codes and private links out of tickets and logs.

## Check live service and queues

Run from the Retwin repository root with the existing Cloudflare login and local production configuration. These queries return aggregate counts only. The health endpoint should report `live`. It does not test payment or email delivery.

```sh
curl -fsS https://licenses.retwin.app/health
npx wrangler@4.112.0 d1 execute retwin-licenses-live --remote \
  -c fulfillment/hosted/wrangler.live.toml --command "
    SELECT 'order' AS source, status, count(*) AS total FROM orders GROUP BY status
    UNION ALL SELECT 'paid with code', 'issued', count(*) FROM orders WHERE status='paid' AND code IS NOT NULL
    UNION ALL SELECT 'event', status, count(*) FROM webhook_events GROUP BY status
    UNION ALL SELECT 'event', 'with error', count(*) FROM webhook_events WHERE last_error IS NOT NULL
    UNION ALL SELECT 'mail ' || kind, status, count(*) FROM outbox GROUP BY kind,status
    ORDER BY 1,2"
```

The Worker retries every five minutes. Investigate persistent errors, stuck queues and mail in `review`. Compare the payment, the signed delivery and Resend history before replaying anything. Resend acceptance alone does not prove inbox delivery. Preserve the delivery records that prevent duplicates.

## Handle a refund

Requests go to **support@retwin.app**. Check the receipt reference, product, purchase date and checkout email. For an eligible direct purchase, issue a full refund on that payment in Stripe. Avoid a second refund if Link already handled it. The Worker has read-only Stripe access.

Confirm the refund succeeded and the order became `refunded`. New issuance and recovery stop. The app blocks new paid jobs when it learns of the refund online. Previously started work and exports remain available. A partial or pending refund can put the order on hold. Review disputes manually, including closed ones.

## Pause sales or maintain the service

- To stop new checkout, deactivate only the **Retwin Field v1** Payment Link in Stripe. Remove the GitHub repository variable `RETWIN_FIELD_LIVE` and rerun Pages to restore the free preview. Keep the license service and webhook available to existing buyers.
- The Pages variable holds only the public checkout URL and public verification key. Keep the production signing key and its protected backup. Replacing that key without preserving verification of older codes would strand perpetual licenses.
- Production uses the ignored `fulfillment/hosted/wrangler.live.toml`. The tracked `wrangler.toml` targets the sandbox. Keep dmosh on its own guarded Worker, database and signer. Preserve its original cutover timestamp on redeploy.
- Before changing the offer, update and test the matching rules for both purchases and later refunds. See the [fulfillment guide](README.md) for the sandbox, phone checks, cross-product tests and deployment configuration.
