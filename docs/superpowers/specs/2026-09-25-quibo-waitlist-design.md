# Quibo waitlist design

**Date:** 25 September 2026
**Status:** Approved conversational design, awaiting written-spec review

## Purpose and success criteria

Quibo needs a Facebook-ad landing page that collects early-access leads before the product opens. A visitor can answer the existing calculator's question about **average monthly pay received in the bank after CIS deductions**, see the existing conservative refund **range**, and join a waitlist with their full name, mobile number, email address, and monthly pay. The page promises **50% off the launch price once pricing is announced**. It must neither imply a final price nor charge anyone at signup.

Joining the waitlist creates or associates a record in the existing `leads` table and creates a customer account and token where needed. The token stays entirely server-side. The browser receives no token or link, and neither a new nor a repeat signup triggers WhatsApp, SMS, or email. Production customer routes remain inaccessible until launch. After the product is ready, staff can send a WhatsApp message containing each waitlist member's tokenized link. That link opens the existing estimate and tokenized app journey so the member can complete the calculator flow and proceed.

The existing calculator form and its normal capture flow are **not changed** for this feature. The waitlist gets its own presentation and capture component, reusing the calculation engine and the same one-question input semantics. Shared, pure logic may be extracted where that avoids duplication, but the current calculator's form, navigation, capture endpoint behavior on staging, and returning-customer messages remain intact.

Success means a production visitor can only use the waitlist and its legal notices, no signup sends an immediate message or exposes a working journey link, staff retain admin access, and staging retains all existing pages for development.

## Chosen approach

Use the existing `leads` table with explicit waitlist fields and a separate waitlist capture endpoint. The landing page has a dedicated `WaitlistCalculator` composition around the existing pure estimate logic. Its input, result, and capture presentation are waitlist-specific and styled with the existing Quibo design tokens; the current calculator components stay intact. This keeps the old calculator on `/calculator` for staging while the waitlist becomes `/` in both environments.

Alternatives considered were a standalone waitlist table and modifying the current calculator's capture mode. The former would require later reconciliation into `leads`, which the user declined. The latter would risk the existing immediate-send and returning-SMS paths and would alter the calculator form the user wants preserved.

## Visitor experience and copy

- The hero states the early-access offer and names the audience: UK CIS subcontractors. The benefit is shown before the form. Exact offer wording: **"Join the waitlist and get 50% off the launch price once pricing is announced."** The page never displays an invented launch price or a countdown.
- The first step asks the existing monthly-pay question, with the existing clarification that it means money landing in the bank **after CIS**. It runs the same `estimateFrom`/engine path, including the existing VAT and unsupported-region refusal behavior. The result shows a range and the established estimate caveat, then invites the visitor to join the waitlist. Optional refinement remains available where the existing result offers it, without changing the old calculator.
- The capture step requires full name, mobile number, email address, and monthly pay. Monthly pay is saved as `declared_monthly_pay`, net of CIS for one month. The form gives accessible field errors and a generic server-error recovery path.
- Immediately beside the submit action, the notice says Quibo will use the details to send **one requested WhatsApp message with the private link when the product is ready**. It links to the privacy and cookie notices. No extra question asks which channel the visitor prefers. The server records the exact notice version and signup time; the request body cannot claim its own provenance. Existing WhatsApp STOP suppression still applies.
- On success, the page confirms the waitlist place and that the link will come later by WhatsApp. It shows no link, token, account claim, payment step, or instruction the visitor cannot act on. A repeat email gets the same generic acknowledgement and no message.
- The design takes `@ss-blocks/waitlist-04` and `@ss-blocks/waitlist-06` as visual inspiration: strong centred hero, restrained brand surfaces, compact form, and clear supporting blocks. It excludes their animation, countdown, fake avatars, and unsupported member counts. Add a short process explanation and FAQ for offer timing, what the estimate means, launch contact, and when payment could occur. The layout is fast and mobile-first for Facebook ad traffic, with a single primary CTA.

## Capture and data contract

`POST /api/waitlist` validates all four required values on the server, normalises them using existing lead helpers, and saves through the established lead persistence boundary. A new email creates one `leads` row with the existing required tax-year assumption and source/provenance fields, `declared_monthly_pay`, `waitlist_joined_at`, a versioned waitlist notice, and an immutable 50% offer marker. It provisions the auth account and 90-day token after the successful insert, using the existing provisioner. Provisioning failure does not discard a saved lead; the staff launch path repairs missing account/token before sending.

An email already on file keeps the one-lead-per-email invariant. The existing row gains waitlist membership and the offer if it has not already received one, but an unauthenticated submission cannot replace its stored name, mobile, email, or existing monthly figure. The capture path ensures that row has an account and an active token without returning either credential. That prevents an attacker from redirecting a later private link by typing another person's email. The response reveals neither whether a row existed nor any masked contact detail. The launch sender uses only the stored mobile. If the stored monthly figure is absent, the member will be asked to enter it again after opening the private link. Staff can resolve changed contact details through the existing authenticated/admin paths.

The waitlist endpoint never calls `sendIntakeLink` or `sendReturnLink`, including the duplicate-email branch, and never returns `token` or an absolute link. In production waitlist mode, the legacy `/api/leads` and Facebook lead-form intake endpoints cannot be used to trigger their immediate-send behavior. Campaign links must point at the waitlist page. Staging keeps the legacy endpoints available for ongoing development.

The new lead columns keep waitlist membership, offer, and launch-invitation state separate from the existing staff workflow `leads.status` and write-once billing `cohort`. The offer is attached to the lead, not inferred from campaign parameters, so ad URL changes cannot remove it. A repeat submission does not create another conversion or reset a sent invitation.

## Launch pricing and WhatsApp invitation

The base **launch price is unset now**. A dedicated launch-price configuration value must be set before any waitlist mandate can be created or invitation sent. Waitlist billing computes 50% of that configured price, rounds any half-penny up to the next penny, and persists the resolved amount on the mandate through the existing billing path. All waitlist journey price displays use that same resolved amount. Existing cohorts and their historic prices keep their current rules. If the launch price is absent or invalid, waitlist billing refuses to create a mandate; it never falls back to today's £49/£99 bands.

A staff-only `/admin` waitlist screen shows eligible, sent, failed, and held counts and initiates a bounded batch. Its server endpoint requires the existing admin session and audit trail. The launch action stays disabled until the public token journey is opened, a positive launch price is configured, and an approved WhatsApp template for the requested launch link is configured. These are explicit launch controls; the feature does not send automatically when a deployment or cron runs.

For each lead, the sender checks waitlist membership, notice provenance, WhatsApp suppression (including STOP events), contactability, and prior send state. It ensures an account exists, uses the existing active token if valid, or mints a fresh one after the 90-day expiry. It sends an opaque `/estimate/[token]` link, allowing the member to revisit the estimate and continue into `/upload/[token]`; the token and full URL never enter logs or audit metadata. Delivery uses the existing shared WhatsApp template sender and its suppression checks, with a distinct waitlist-launch source for audit. The message states that the requested access is ready and links to the journey; promotional wording must match the approved template and recorded notice.

Dispatch claims a lead before calling Twilio so concurrent staff actions cannot send twice. A confirmed send stores the Twilio SID and sent timestamp. A definite pre-send failure may be retried; an uncertain transport result is held for staff review rather than automatically retried. Status and audit records make partial batches resumable without knowingly repeating delivered messages. No launch messages are sent during this build.

## Environment access and launch switch

Both staging and production serve the waitlist at `/`. Staging keeps every existing development route and API available; the former homepage is accessible at `/calculator` without changing its form or capture flow. Staging remains disallowed in `robots.txt`.

Production uses an explicit waitlist-only mode in `middleware.ts` (retaining the Edge middleware required by OpenNext). While active, old public product pages redirect to `/`, and customer/API routes that could expose a journey or send an immediate link return a closed response. The token pages, dashboard, customer sign-in actions, and their APIs stay closed even if a token was minted at signup. Static assets, the waitlist endpoint, `/privacy`, `/cookie-policy`, admin and its sign-in/callback paths, and required server-to-server webhooks such as Twilio status/STOP, Stripe, and authenticated internal pipeline callbacks remain reachable. Admin pages and APIs still enforce their own existing authentication; callbacks keep their own signature or secret checks. The homepage and sitemap/robots metadata advertise only the waitlist during this mode. The login route is available solely to support staff access and is not linked from the public waitlist page.

Opening the product is a deliberate configuration/deployment change: set the launch price and WhatsApp template, open customer/token routes, close new waitlist signup, switch production's homepage back to the existing public calculator, and then let staff trigger invitation batches. Staging continues to use the waitlist homepage for development. This sequence prevents a private token from opening the app before the product is ready.

## Measurement, privacy, and verification

Record a first-party `waitlist_joined` event only after new membership is persisted. For Meta, use one server-side Conversions API `Lead` event for that unique conversion only when the existing analytics/ads cookie choice permits it, a first-party `_fbp` cookie exists, and Meta credentials are configured. Keep the browser Pixel for consented page visits, but do not also fire a browser `Lead` event for the same signup. Send no name, phone, email, monthly pay, refund estimate, or token to Meta. Preserve campaign attribution already supported by the app, and measure page visits separately from signups. Update the privacy and cookie notices for the new purpose, channel, and event where needed.

Tests cover required-field validation, monthly-pay units, new and repeat submissions, no message dispatch or credential response at signup, account/token provisioning failure, production versus staging route matrices, direct legacy API and token access, launch prerequisites, STOP suppression, token refresh, concurrency/idempotency, uncertain sends, and the 50% amount that is shown and charged. Browser verification covers small screens, keyboard use, error focus, reduced-motion behavior, and a real production-mode Worker preview. Before a PR, run the repository's test, lint, typecheck, build, and Cloudflare preview gates.

## External launch dependencies

The launch price remains unset until the business chooses it. The WhatsApp launch template must be approved and configured before staff can send outside WhatsApp's customer-service window. A deployment must open the token journey. The implementation should make these prerequisites visible in admin and fail closed until they are met; no price or approval is presumed by this spec.
