# Ad payment entry design

## Intent

Give Facebook and Google visitors a paid entry into two ad offers while keeping the existing £99 pay-at-the-end journey separate. A £49 buyer pays before the Documents step and later receives the prepared return and filing guide without another charge. A £149 guided buyer pays before Quibo contacts them and lands on a thank-you page instead of Documents.

## Goals and limits

- Preserve the existing £99 offer and its payment at the end of the case journey.
- The unshipped local £99 *upfront* checkout prototype in this worktree is superseded by the £49 upfront offer. It must not redefine the separate £99 pay-at-the-end journey.
- Facebook £49 and £149 leads arrive through the authenticated n8n-to-Quibo lead-form API. Name, mobile, email and estimated monthly pay are already supplied. Quibo's existing intake creates the account; this remains best effort, as it is today.
- A new, validated `offer` field in the n8n payload selects `upfront_49` or `guided_149`. An absent field keeps the existing £99 journey. Unknown values fail before creating a lead. `formId` continues to select consent provenance independently.
- Facebook WhatsApp links open an offer page using an opaque payment-only token. The payment button reveals Stripe's embedded payment form within that page, with known contact details supplied to Stripe for prefill. The link may be revisited safely after interruption.
- Google ads open the corresponding public offer page with no token. Stripe collects full name, email and mobile; Quibo creates the lead and account only after verified payment. A Quibo consent checkbox is required before opening checkout and its wording/version/timestamp are stored with the eventual lead. The public page never claims a case exists before payment.
- The £49 completion mints an upload token and opens the normal Documents, Questions and return journey. The final guide requires no second card form or charge.
- The £149 completion shows a thank-you page saying Quibo will contact the buyer and guide them. It asks them to prepare bank, credit card and CIS statements and reuses the existing bank export help component and its maintained bank links. An operator can later send a document link for the guided case; the thank-you page does not automatically open Documents.
- The same fee-back offer currently stated on the ad pages remains, subject to approved customer terms before a live-money launch. No unverified average refund or timeline is added.

## Anti-goals

- A WhatsApp URL or a typed email alone must not let an unpaid buyer open Documents, Questions, a filing guide, or any supporting upload/read API.
- A duplicate n8n delivery must not create a second lead, payment link or WhatsApp send.
- Reloading a completion page or receiving Stripe webhooks out of order must not create a second charge, lead or upload token.
- A Google visitor must not gain access to another person's case by entering an existing email address at checkout.
- No real payment or unapproved refund/cancellation terms go to staging merely because the local flow works.

## Approaches

1. **Reuse the current upload token for the payment URL.** Fewer new records, but the unpaid visitor holds a token that currently opens the full case. Every route and API would need a perfect payment guard. Rejected because the credential has the wrong scope before payment.
2. **Use a payment-only token, then mint an upload token after payment.** Adds one token lifecycle and database record, but the unpaid token cannot satisfy existing upload-token resolvers. Selected by Gabriel. Lead-level guards still protect signed-in access and any stale or accidentally issued upload link.

## Flow and boundaries

### Facebook intake

The API authenticates n8n as it does now, validates the offer enum, and creates the account and lead through the existing consent and idempotency path. The new ad offers persist a write-once offer/cohort on the lead. After lead insertion, Quibo creates a 90-day payment-only link with a random token. The database stores only its hash, lead ID, offer, creation/expiry, and any revocation state. The link is audited before disclosure and becomes the single URL returned to n8n, written to the sheet, and passed to the shared WhatsApp sender. The existing £99 branch keeps its current upload/estimate URL and message behavior. The Facebook form's monthly-pay estimate remains available for carefully qualified copy after the payment landing, but is never presented as a guaranteed refund.

The payment page resolves the token server-side, confirms the stored offer, and reads only the contact data needed for Stripe prefill. It does not place name, email or mobile in the URL or browser logs. The server creates a Stripe Customer or Checkout Session with those details; the browser mounts Stripe's embedded checkout in the same page. If Stripe's embedded fields do not prefill one of the required details, the implementation must verify the current supported API and use Stripe's on-page Elements flow for that field, rather than claiming prefill from a Customer object without seeing it work. A separate Meta `leadgenId` already creates a separate lead even when the email matches an older case. Its offer belongs only to that new lead; the older case and price stay untouched. A repeat of the same `leadgenId` remains a duplicate and sends nothing.

### Google entry

The public £49 and £149 offer pages can start embedded checkout without a token. The server fixes the price from the route, not a browser parameter, and creates a durable pending checkout reference with consent evidence and attribution but no Quibo lead/account. Stripe collects required individual name, email and phone. The paid completion/webhook verifies the Checkout Session, exact price/currency/offer and customer details before creating one lead and one account. The pending reference and Stripe session/payment identifiers make this idempotent. If the email is already attached to an older Quibo case, create a **new** case for this purchase and never disclose or attach the older case's token. The account may already exist, so account creation is idempotent; later sign-in through the verified email may show both cases using the existing case picker. A buyer's typed email and payment alone do not grant access to the older case.

### Payment and completion

Stripe embedded Checkout uses GBP and the server-owned £49 or £149 price. A successful payment is recorded by unique PaymentIntent ID, with a distinct upfront cohort. Fulfillment runs from the signed `checkout.session.completed` webhook; the return page rechecks Stripe and can recover if it arrives first. A pending or failed payment never unlocks a case. Retry the same pending session after a cancelled or interrupted attempt without charging twice. A second paid session for the same case is flagged for manual refund/reconciliation, never treated as the first purchase.

For £49, fulfillment creates or reuses the buyer's upload token, then sends the browser to Documents. For Facebook, the prepayment link stays a payment link while it is valid; returning to it after purchase can resume at Documents without showing a new charge. For Google, completion creates the tokenized URL and opens it. For £149, fulfillment creates or confirms the case record, shows the thank-you page and records it for the team's guided follow-up. Facebook's paid link can reopen that thank-you page while valid. After payment-link expiry, buyers recover through the existing authenticated email or audited case-link path rather than using an expired token. Any later document link is minted and sent by the existing audited case-link path.

### Access control

A single server predicate reads the lead's write-once ad offer and verified upfront payment. For the £49 and £149 cohorts it refuses all case reads and writes until payment is persisted. It is enforced at the token and signed-in route boundaries and the shared case resolver, plus every direct upload, review, file, Questions, return and dashboard API that can bypass that resolver. It fails closed on database errors. The payment-only token is accepted by payment/thank-you routes only and never by upload-token resolution. Legacy £99 and non-ad cases bypass this new predicate and retain their current behavior.

For a paid £49 case, the existing return authorization binds to the already settled payment, so the final guide unlocks without creating a SetupIntent or charging again. The £149 guided journey does not enter the self-service return close as part of this ad flow.

## Product copy and design

Reuse the two existing Quibo ad pages and their components. The £99 page remains separate. The £49 page says payment opens the self-service document journey; the £149 page says payment starts guided help and the next screen is a thank-you message. Both retain Quibo's light brand styling. The payment button expands the embedded Stripe form in the page. Facebook visitors see known details prefilled; Google visitors enter them there. The thank-you page uses `BankStatementExportHelp` so its UK bank instructions remain in one maintained source.

## Verification and rollout

- Test the n8n payload with no offer, each new offer, an unknown offer, and a retried leadgen ID. Verify the returned URL and WhatsApp destination match.
- Test direct navigation and API calls with an unpaid Facebook payment token, a stale upload token, a paid token and an unrelated token. Include signed-in dashboard access.
- In Stripe test mode, exercise Facebook and Google checkout, interrupted and repeated sessions, webhook-before-return and return-before-webhook, exact £49/£149 charges, and no second charge at the £49 return close.
- Check the public and tokenized pages in Edge at desktop and mobile sizes and capture screenshots. Confirm the £149 thank-you bank help opens the same links as Documents.
- Keep staging behind test Stripe keys and ad-page gates. Do not push or enable live payment until approved terms and the campaign's n8n offer field values are configured and reviewed.

## Builder decisions left open

- Choose the exact payment-token table name, index and expiry implementation within the repo's migration conventions.
- Use the existing Stripe webhook route and payment store where possible; add only the pending checkout state needed for Google and idempotent recovery.
- Confirm the exact Stripe on-page field/prefill behavior against the pinned Stripe SDK and a test browser before deciding between Embedded Checkout and Stripe Elements.
- Preserve the current bank guide component and its URLs rather than copying the bank list into the new page.
