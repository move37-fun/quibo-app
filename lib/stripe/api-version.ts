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
 * ⚠️ Bumping this is a BEHAVIOURAL change to live billing, not a type fix. Before
 * crossing to a new Stripe API release, review its breaking changes and run
 * `npm run probe:stripe` against the sandbox.
 *
 * Read for 2026-09-30 Endive: this integration uses Customers, SetupIntents,
 * PaymentIntents, PaymentMethods and Refunds. The Intent breaking change removes
 * `payment_method_types`; our SetupIntent sends
 * `allowed_payment_method_types: ["card"]`,
 * and our PaymentIntent sends neither option. The
 * other Endive breaking changes concern Checkout, Connect, Financial Connections,
 * SEPA, BLIK, PayTo and other products this integration does not use. The sandbox
 * probe below verifies our saved-card flow against this pinned version.
 */
export const STRIPE_API_VERSION = "2026-09-30.endive" as const;
