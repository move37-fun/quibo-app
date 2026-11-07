# Upfront offer preview copy and estimate handoff

## Intent

Update the development previews for the £49 self-service return preparation and £149 done-for-you return preparation offers using Gabriel's two November 2026 copy notes. The previews are for review before either offer moves to staging.

## Goals and boundaries

- Apply the requested headings, body copy, buttons, guarantees, cards, FAQs and final calls to action to the correct offer without changing the video placeholder.
- Replace customer-facing uses of “case” on these previews with “refund” or “return”, except where a shared global component would affect unrelated pages. Correct the apparent “refind” typo to “refund”.
- For a valid private token with a usable declared monthly pay, calculate the same estimate range used by `/estimate/[token]` and show it in the hero. Resolve the token on the server; never put pay or refund figures in a URL.
- When a visit has no token or no usable estimate, show a truthful generic hero. A zero-refund or gated result must never be presented as a positive refund range.
- Keep both pages as development previews with checkout disabled. Payment, account creation, token routing, and post-payment journeys are being implemented separately.
- On integration into `develop`, the staging-only `/cis-refund-guided` and `/cis-refund-preparation` routes already exist and render the same component. The copy changes therefore reach those pages; update the guided route's browser title to £149. Keep their staging gate and disabled checkout intact.
- Keep the shared footer unchanged for now. Its “software that helps you prepare and file your own claim” statement conflicts with the £149 done-for-you offer and needs review before staging.

## Approaches

1. **Chosen: reuse the existing private-token estimate path.** Resolve token to lead server-side, read the saved `capture.monthly_pay_net_cis` answer, and use `declaredEstimateFrom`. The landing component receives only the resulting display state. This shares the tax logic and keeps the sensitive monthly pay off the URL.
2. Pass an amount from the other session's payment flow. This couples marketing copy to an unfinished checkout implementation and creates another source for the figure.
3. Read calculator `sessionStorage`. This does not cover the primary Facebook audience, whose figures arrive through the lead form and token rather than this browser's calculator.

## Implementation shape

- Keep the £49 and £149 copy branches in the existing shared `UpfrontOfferLandingPage` component, with offer-specific arrays for the distinct steps, deliverables and FAQs.
- Add a small server-side token-to-estimate loader that can be called by tokenized landing routes once the other session lands them. The development previews should exercise that handoff for a supplied token while an untokenized preview renders generic copy. Do not assume a new production route shape in this work.
- Reuse the existing token validity and no-enumeration behaviour: an unknown token is not found; an expired token does not expose a lead or estimate. `used` remains usable while unexpired, matching `/estimate/[token]`.
- Preserve the illustrative £2,000–£3,000 figure in the first numbers card as requested, with its revised individual-circumstances explanation and the existing footer estimate disclaimer.
- Verify offer-specific copy, generic and tokenized estimate states, typecheck/build, and desktop/mobile visuals in Edge. No staging deployment in this task.

## Open review items before staging

- Confirm the £149 footer/legal description and fee-back guarantee wording with the appropriate owner. Both previews must continue to say that payment is disabled until the offer terms are confirmed.
- The notes propose a contact-time promise for £149 but explicitly defer it until the team can meet it; this design adds no such timing claim.
