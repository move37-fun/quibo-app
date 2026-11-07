# £49 / £149 ad offer launch

The code supports live Stripe Checkout, but production entry is closed while
`AD_CHECKOUT_LIVE_ENABLED` is `false`. The Campaign 3 n8n workflow is a separate
switch and stays inactive until the production payment path has been checked.

## Before opening checkout

1. Have the business and legal reviewer approve the updated `/terms` wording,
   especially the 14-day full-refund promise, the extra cancellation period,
   the ineligibility promise and the HMRC-outcome fee-back promise. Confirm the
   support team can honour these promises. The fee-back offer depends on the
   customer supplying HMRC's final decision; Quibo does not receive that data
   automatically. Before launch, agree how to send every buyer a durable copy
   of the contract terms and cancellation instructions after payment. The
   current Stripe receipt confirms the charge but does not contain the Quibo
   contract; a link to a changeable web page is not a substitute for a saved
   copy. The launch owner must verify this confirmation is actually delivered.
2. Confirm the production Stripe account's Quibo destination at
   `https://quibo.co.uk/api/stripe/webhook` remains active and listens to
   `payment_intent.succeeded`, `payment_intent.payment_failed`,
   `checkout.session.completed`, `refund.created` and `refund.updated`.
   These five events were read back from the live Stripe API on 6 Nov 2026.
3. Verify the production Worker secret values by a controlled live purchase.
   Cloudflare's secret list proves names exist, not that values are nonempty.
   Use one authorised card for a £49 purchase, verify a single Stripe charge,
   `payments.status=succeeded`, account creation, the private Documents link,
   and that the final return step asks for no second charge. Check the buyer
   receives the agreed durable contract confirmation. Then test £149:
   one charge, account creation, guided thank-you, and staff follow-up queue.
4. Refund the controlled purchases using the procedure below and confirm the
   Stripe webhook changes each ad payment record to `refunded`. The £49
   document and question access must close after that status change. A return
   guide already issued before a later refund may remain accessible as a
   customer record; do not describe a refund as erasing it.
5. Only after these checks, set production `AD_CHECKOUT_LIVE_ENABLED` to `true`
   and deploy. Check the public paid pages, checkout start, completion and
   webhook event deliveries. Keep the Campaign 3 n8n workflow off until the
   first whole-row Sheet trigger, ad-specific WhatsApp button and destination
   are verified with a controlled lead.

## Cancelling and refunding an ad purchase

The customer can email `hello@quibo.co.uk` from the address used for the case.
The Terms promise a full refund during the first 14 days, before the guide is
opened on the £49 journey, or before completed figures and guidance are shared
on the £149 journey. Ineligibility after examining records and an HMRC decision
showing no refund or less than the Quibo fee also qualify. These promises do
not replace statutory rights. For an HMRC outcome request, ask for the decision
showing the amount; identifiers may be redacted. Record the reason and decision
in the lead's admin notes without copying unnecessary tax identifiers.

1. In Quibo admin, open the lead's Payments tab and copy the matching
   `stripe_payment_intent_id`. Check the offer cohort and exact £49 or £149
   amount. The Stripe account is shared with other businesses, so match the ID
   before acting.
2. In the **live** Stripe Dashboard, issue a **full** refund for that PaymentIntent
   to the original method. Do not mark the request complete on a merely pending
   or failed Stripe refund.
3. Check the Quibo Stripe destination's `refund.created` or `refund.updated`
   delivery. After Stripe reports `succeeded`, the signed webhook changes that
   matching ad payment from `succeeded` to `refunded`. The £49 access predicate
   then refuses the £49 document and question journey, and a £149 refund leaves the paid follow-up
   queue. A partial refund does not close access; escalate it for review.
4. If Stripe succeeded but the Quibo record still says `succeeded`, inspect the
   failed webhook delivery and retry it. Keep the case out of further work
   until the payment state agrees. Stripe retries a 503 from Quibo.
5. Confirm the outcome to the customer and record the refund in the lead notes.
   For cancellation within 14 days, issue the refund without undue delay and
   within 14 days of receiving the notice.

The current refund operation is intentionally staff-run in Stripe; there is no
public refund endpoint. The signed refund webhook maintains the app's access
state after the money movement.
