# WhatsApp link click tracking

**Status:** Draft for Gabriel's review, 30 October 2026. No implementation is authorized by this document.

## Intent

Staff need to see whether a recipient followed each Quibo link sent in WhatsApp, particularly to understand why Facebook form leads have not submitted documents. The status belongs beside each outbound WhatsApp message in the lead's admin conversation. A resend has its own status. This tracks future messages only; prior clicks cannot be reconstructed reliably.

## Goals and limits

- Cover every outbound WhatsApp message containing one or more links to Quibo, whether sent automatically or by staff, as free-form text or an approved template. Include intake, return, and reminder links. Do not change SMS, inbound messages, or links to other domains.
- Show a separate **Click recorded** or **No click recorded** status for each eligible message, with the first recorded click time. Show **Not tracked** on old messages and on messages without a Quibo link; do not present either as "not clicked." Keep delivery/read receipts separate from link clicks and document submission.
- If a message contains multiple Quibo links, record each link separately and show the message as clicked when at least one link is followed. The detail may identify which link; the message-level status is the required staff view.
- Preserve the existing customer journey. The tracked link must forward to the same destination without a consent prompt, extra button, or sign-in step.
- Treat the signal as observed link use, not proof of who clicked, that the page was read, or that no click occurred. Detect known preview fetches and exclude them from the staff click status where possible; do not claim perfect bot detection.

## Existing constraints

`lib/whatsapp/intake-send.ts` sends automated intake and return links. `app/api/admin/whatsapp/send/route.ts` sends staff free-form and approved-template messages. Both use `lib/whatsapp/send.ts`, which selects Twilio or direct Meta. The `whatsapp_messages` table already records outbound messages, lead association, provider ID, and delivery/read status. `ChatThread` renders those messages on `/admin/leads/[id]` and in the WhatsApp inbox.

Private `/upload/<token>` and `/estimate/<token>` URLs are bearer credentials. The Meta Pixel is intentionally suppressed on those routes because its PageView can transmit the full URL to Meta. Click tracking must stay first-party and must never send the destination URL or token to the Pixel, another analytics provider, logs, or audit metadata. Tracking does not depend on the visitor's optional analytics cookie.

## Approaches considered

1. **First-party, per-message redirect (chosen):** Put a unique opaque Quibo URL in each outbound message, record a visit to that URL, then redirect to the original destination. Works with both WhatsApp transports and attributes a visit to one message. Requires a small data model, redirect route, send-path changes, and admin UI.
2. **Instrument destination page arrivals:** Less send-path work, but the same case URL is reused across messages. It cannot reliably say which resend worked, so it fails the per-message requirement.
3. **Twilio Link Shortening:** Twilio can distinguish click and preview callbacks, but direct Meta sends bypass Twilio. It would create provider-dependent coverage and requires a Messaging Service and paid Engagement Suite, so it does not fit the shared sender.

## Proposed behavior

1. Immediately before any outbound WhatsApp send, inspect its text or approved template variables for absolute Quibo URLs. Replace each eligible URL with a new `https://<same Quibo origin>/go/<opaque-id>` URL. Perform this at a shared send boundary so automated and staff paths cannot diverge. In production, Quibo means the canonical `https://quibo.co.uk` origin; in staging, it means `https://staging.quibo.co.uk`. Public and private paths on that origin are both eligible. Do not rewrite unrelated domains, malformed URLs, or already tracked links. Do not accidentally alter non-URL text or template variable positions. If an approved template contains a fixed Quibo URL that cannot be replaced through its variables, refuse that send with a clear staff error until a trackable template is approved; do not silently send an untracked link. The current Meta template parser rejects URL buttons, so adding buttons later requires a separate tracked-button design.
2. Create the opaque link mapping before submitting the message to Meta or Twilio. Store only what is needed to resolve the redirect and associate clicks with the outbound message. Use a cryptographically random, unguessable identifier. Accept destinations only on that exact configured origin, with no URL authority credentials, and never point a tracking link to another tracking link. The redirect route takes no caller-supplied destination, preventing an open redirect. Preserve the private case token only inside the restricted server-side mapping and the destination redirect. No destination URL in click logs or staff-visible analytics fields.
3. If mapping creation fails, do not send a broken tracked link. Report the send as failed so staff or automation can retry. If the provider accepts the message but writing `whatsapp_messages` fails, the link must still work; retain its correlation to the provider response and the existing audit backstop. Never make the customer's link depend on a later optional reporting write.
4. The redirect endpoint records a timestamp for eligible visits and issues a non-cacheable redirect. Classify obvious WhatsApp or device preview requests separately; repeated visits retain the first eligible click time and may retain a count for diagnosis. A preview must not turn the staff status to **Click recorded**. State in staff help text that some automated fetches cannot be distinguished with certainty.
5. Add the click status and first-click time to each outbound WhatsApp bubble on both admin conversation surfaces. Read it with the existing message query, without a per-message database request. Distinguish **Not tracked**, **No click recorded**, and **Click recorded**; preserve the current delivery/read status. Do not expose the original destination or private token in the new status UI.
6. Keep the redirect available for at least as long as the underlying private link is valid. An expired or revoked private link must remain expired; tracking must not grant access. Define retention and update the privacy notice to describe first-party message engagement measurement before production rollout.

## Verification and rollout

Test URL rewriting for free-form text and template variables, multiple links, repeat sends, foreign/malformed URLs, and both providers. Test mapping failure, provider rejection, message-row failure, expired/revoked destinations, preview classification, repeated clicks, and token redaction. On staging, send synthetic WhatsApp messages to a controlled handset, verify delivery, click one of two resends, and confirm only that message's status changes in both admin views. Verify desktop and mobile admin rendering. Deploy the additive schema before the send-path change, and enable production only after a real staging click and privacy review. Existing messages remain **Not tracked**.

**Expected effort:** Approximately 4–7 development days plus staging and rollout checks. The main uncertainty is accurate preview classification across devices and providers; the UI must preserve the stated signal limits even after testing.

## Builder choices

The builder may choose the exact table shape, redirect status code, and query strategy, provided the security, failure, and attribution behavior above holds. No Meta Pixel change is part of this design.
