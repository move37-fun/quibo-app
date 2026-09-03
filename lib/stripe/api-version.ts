/**
 * The Stripe API version this integration is pinned to.
 *
 * ITS OWN MODULE, DELIBERATELY. lib/stripe/server.ts is `server-only`, which throws
 * outside a Next/React context, so scripts/stripe-test-probe.mts used to carry a
 * hand-synced copy of this string. A copy is the wrong shape for this particular
 * constant: the probe is the EVIDENCE that the billing rail works, so a probe run
 * against a different API version than production proves nothing about production —
 * and nothing would have said so, because both halves typecheck and both pass. This
 * module holds no secret and imports nothing, so a plain script can read it.
 *
 * Pinning keeps request/response shapes stable when the installed `stripe` package
 * bumps its default. Matches the version the installed SDK targets.
 *
 * ⚠️ Bumping this is a BEHAVIOURAL change to live billing, not a type fix — the
 * typecheck error that asks for it (Dependabot bumped `stripe`, whose types pin the
 * default) is the prompt to go and check, not the answer. What makes it safe to
 * follow the SDK WITHIN a flora release is Stripe's published release process: only
 * the FIRST version of a train carries breaking changes (`2026-03-25.dahlia`), and
 * every later `.dahlia` is additive. Crossing to the NEXT train (a new flower) is
 * the case that needs the changelog read line by line and `npm run probe:stripe`
 * re-run against the sandbox before it merges.
 *
 * Read for 2026-08-26: its GA additions land on Checkout, Customer Sessions and the
 * billing portal, Connect Payment Links, and subscriptions — none of which this
 * integration touches (it uses Customers, SetupIntents, PaymentIntents,
 * PaymentMethods and Refunds, and nothing else). The one item that looks relevant,
 * dropping `payment_method_types` from PaymentIntents/SetupIntents, is
 * preview-channel and moot here regardless: we send `automatic_payment_methods`.
 * Its new payment-method error codes are moot too — chargeFilingFee branches on the
 * StripeCardError CLASS (HTTP 402), never on a code string, so a code we have never
 * seen before still maps to "declined".
 */
export const STRIPE_API_VERSION = "2026-08-26.dahlia" as const;
