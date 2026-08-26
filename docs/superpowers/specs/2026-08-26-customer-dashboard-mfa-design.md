# Multi-factor authentication for the customer dashboard — design

**Date:** 2026-08-26 · **Status:** implemented, both flags default-closed · **Branch:** `feature/customer-dashboard-mfa`

Closes, when its gate is flipped, **Plaid attestation 4** — "MFA on the consumer-facing
application where Plaid Link is deployed". Not attestation 8 (internal-systems MFA), which was
closed on 26 Aug 2026 by console-level MFA on the Supabase, Cloudflare, GitHub and Stripe
accounts. The two rows read almost identically in Plaid's Compliance Center and sit four apart;
this document concerns **the subbie's login only**.

## Why we are building it now, with both gates still shut

Stated plainly, because the task note forbids starting before them:

- **The non-agency determination has not landed.** The last message in the "Hello from Plaid!"
  thread is ours — the compliance-read request of 17 Aug 16:45. Nine days of silence, and the
  chase the task scheduled for Mon 24 Aug has not gone. `BANK_FEED_ENABLED` stays `false`.
- **The mandatory-vs-optional question has not been asked.** The 26 Aug 13:46 email to Sara
  asks about zero trust, not about what Plaid requires of customer MFA.

The decision to proceed anyway (Gabriel, 26 Aug 2026) rests on this build being **low-regret
rather than urgent**: `/dashboard` today puts a subbie's UTR, NI number, date of birth, address,
bank details, parsed bank statements and prepared SA100/SA103S behind a **single-factor emailed
link**. That is worth a second factor whether or not Plaid ever proceeds. The funnel risk — the
part that is genuinely not ours to settle — is removed by shipping MFA **optional by default**,
so nothing changes for any customer until one line is flipped.

**If the determination comes back Agency and Plaid is abandoned, this work is not wasted** — it
is a security improvement on its own terms. What would be wasted is the *mandatory* variant,
which is exactly the part deferred.

## Scope

**In:** enrolment, unenrolment, a challenge step at sign-in, app-layer enforcement, an
admin-assisted recovery path, and the two config gates.

**Out, deliberately:**

- **Admin/staff MFA.** Attestation 8 is closed at the console level. Adding an app-layer factor
  to `/admin` is a different question, and conflating the two is the error the project note warns
  about.
- **MFA Phone (SMS factors).** Supabase prices this as Advanced MFA Phone at $75/mo per project
  plus per-message costs. TOTP for app users carries no such charge. SMS is also the weaker factor.
- **WebAuthn/passkeys.** The SDK supports it; it is a second, later shape, and TOTP is what the
  attestation language expects.
- **Attesting item 4.** See "What this does not let us claim".

## The enforcement model

The task note says enforcement means "RLS policies keyed on `aal2`". **That is the standard
Supabase advice and it would be inert here.** Every table has RLS enabled with *no policies*, and
all data reads go through the **service-role** client (`lib/supabase/server.ts`), which bypasses
RLS entirely. A restrictive `(select auth.jwt()->>'aal') = 'aal2'` policy would protect nothing
while *looking* like the enforcement the attestation describes. Enforcement is therefore
**app-layer**.

That is affordable because the customer surface already has exactly one choke point.
`getCurrentProfile()` (`lib/admin/session.ts`) is called by `app/dashboard/page.tsx`,
`app/dashboard/questions/page.tsx` and all three `/api/dashboard/*` routes — and those routes
already re-derive the lead from the **verified session email** rather than trusting a body
`leadId`. There is no fourth door to forget.

### Three inputs, one pure decision

```
lib/auth/mfa-gate.ts   (pure, no I/O, exhaustively unit-tested)

  customerGateDecision({ enrolled, level, required }) -> "allow" | "challenge" | "enrol"

    enrolled  = the user has at least one factor with status === "verified"
    level     = the verified "aal" claim: "aal1" | "aal2"
    required  = MFA_REQUIRED (derived — see Config gates)
```

| enrolled | level | required | decision | why |
|---|---|---|---|---|
| false | aal1 | false | `allow` | Optional, not enrolled. Today's behaviour, unchanged. |
| false | aal1 | true | `enrol` | Mandatory: route to enrolment, do **not** lock out. |
| true | aal1 | any | `challenge` | **The load-bearing row.** A verified factor exists, so it is enforced regardless of `required` — otherwise the factor exists and protects nothing. |
| true | aal2 | any | `allow` | Second factor presented. |
| false | aal2 | false | `allow` | Unenrolled mid-session — see below. |
| false | aal2 | true | `enrol` | Same state, but they owe a factor. |

**The last two rows were corrected by writing the test.** The spec first called
`enrolled: false, level: aal2` unreachable and allowed it outright. It is reachable — enrol, reach
`aal2`, then unenrol; the session keeps the assurance level it earned while the factor that earned
it is gone. So **the level must never be read as evidence that a factor exists**, and under
mandatory MFA that customer owes a new one. Allowing them would have let a mandatory-MFA customer
sit indefinitely with no factor, which is the hole in mandatory mode.

**Unverified factors are ignored entirely.** A customer who opens the QR code and closes the tab
has an `unverified` factor; treating that as `enrolled` would lock them out of their own tax
return with no way back. `User.factors` carries the `status` discriminator, so this is a filter,
not a guess.

**`required` never bricks the surface.** It is derived as `CUSTOMER_MFA_REQUIRED &&
CUSTOMER_MFA_ENABLED` — a config with `REQUIRED=true` and `ENABLED=false` would otherwise demand
a factor from every customer while offering no route to enrol one. It degrades to "not required",
the same fail-toward-answerable choice `incomeTaxBandsFor` makes for a closed rates gate. The
security direction fails open here on purpose: failing closed means locking every customer out of
their own refund, which is a self-inflicted outage, not a control.

### Reading the two inputs

- **`enrolled`** comes free. `getCurrentProfile()` already calls `auth.getUser()`, whose `User`
  carries `factors`. No extra round trip.
- **`level`** comes from `auth.getClaims()`, which **verifies** the JWT (locally via WebCrypto on
  asymmetric signing keys, else server-side) and returns `aal`.
  `mfa.getAuthenticatorAssuranceLevel()` would avoid the call by decoding the local session
  instead; it is not used, because an auth gate should read a verified claim rather than reason
  about why an unverified decode happens to be safe. Cost is one extra call on gated requests,
  with the JWKS cached.

### Where it is applied

A new `lib/auth/customer-session.ts` wraps the decision twice, because pages and routes must fail
differently:

- `requireCustomerSession()` — for Server Components. `redirect()`s to `/login`, `/login/verify`
  or `/dashboard/security` per the decision.
- `requireCustomerApiSession()` — for Route Handlers. Returns `403 { error: "mfa_required" }`.
  Routes must not redirect: an XHR would follow it and get HTML.

**It returns three states, and signed-out carries no response** — a change made during
implementation, once the three routes were actually read. They do not agree on their signed-out
body: `/answers` and `/authorise` return `{ error: "unauthorized" }`, while
`/bank-statements/submit` returns `{ ok: false, error: "Please sign in and try again." }` *and* also
401s a session with no email, since ownership is derived from that address. Each of those is that
route's own published contract, and rewriting a customer API's error body as a side effect of adding
MFA is exactly the unrelated change that does not belong here. So the caller keeps owning its 401
and the gate owns the MFA refusal — the part that is new, and the part that must be identical
everywhere. (`unauthorized` keeps its American spelling: it is a wire-level error code, which the
repo's naming rule exempts.)

**`getCurrentProfile()`'s behaviour is not changed.** It is shared with the admin surface, and
teaching it about MFA would alter staff behaviour as a side effect of a customer feature. It is
*refactored* though, and the distinction matters: its profile lookup is extracted into an exported
`profileForUserId(user)` which `getCurrentProfile` then calls, so the gate can reuse the role
resolution — including its least-privilege fallback for a missing `profiles` row — without a
second `getUser()` round trip, having already fetched the user for `factors`. The extraction is
behaviour-preserving and is proven so by the existing tests passing **unedited**; if one needs
changing, the extraction was wrong.

**Enforcement lives in one place only.** `/auth/callback` is deliberately left alone: it keeps
redirecting to `signedInHomePath()`, and the gate on the destination bounces to the challenge.
That costs one hop and buys a single enforcement point — the same reasoning the callback already
records for writing `signed_in` in exactly one place, "or the two copies drift".

## Config gates

`config/mfa.ts`, env-driven and unset ⇒ false, matching `CUSTOMER_DASHBOARD_ENABLED`:

| Flag | Default | Job |
|---|---|---|
| `CUSTOMER_MFA_ENABLED` | `false` | Whether the enrolment surface exists at all. Lets this ship dark and light staging before production. |
| `CUSTOMER_MFA_REQUIRED` | `false` | Whether every customer must hold a factor. **This is the funnel decision reserved for Plaid's answer** — the one-line flip, and the only thing that makes item 4 attestable. |

`app/dashboard/security/page.tsx` `notFound()`s when `CUSTOMER_MFA_ENABLED` is false, so the two
statements above are the whole of what the flags do. That yields an invariant worth stating,
because it is what makes the pair safe: the `enrol` decision can only be reached when `required`
is true, `required` is derived to require `ENABLED`, and `ENABLED` is what renders the page — so
the gate can never redirect a customer to a page that 404s.

Per-user enforcement of an existing verified factor is **not** gated by either: a customer who
opted in stays protected even if `CUSTOMER_MFA_ENABLED` is later switched off (which only
withdraws the enrolment UI). Turning the feature off must not silently downgrade someone who
already relies on it. The one consequence to accept deliberately: such a customer keeps being
challenged with no route to unenrol themselves, and recovery is then the admin path below.

## Flows and files

| Piece | File | Notes |
|---|---|---|
| Pure decision | `lib/auth/mfa-gate.ts` + test | The tested core. No Supabase import. |
| Gates | `lib/auth/customer-session.ts` + test | Page and API variants. |
| Flags | `config/mfa.ts` + test | Including the derivation guard. |
| Enrolment page | `app/dashboard/security/page.tsx` | Lists factors, offers enrolment and unenrolment. |
| Enrolment client | `components/dashboard/MfaEnrolment.tsx` + test | `mfa.enroll({ factorType: "totp" })` → render `totp.qr_code` (SVG) plus the `secret` for manual entry → `mfa.challengeAndVerify({ factorId, code })`. |
| Challenge page | `app/login/verify/page.tsx` | Server-gated; renders only when the decision is `challenge`. |
| Challenge client | `components/auth/MfaChallengeForm.tsx` + test | `mfa.challengeAndVerify`, then `router.replace` to the dashboard. Uses the **browser** client so the refreshed `aal2` cookie is the one the server then reads — the mechanism `LoginForm` already relies on. |
| Admin recovery | `app/api/admin/customers/mfa/unenrol/route.ts` + test | See below. |

Unenrolment by the customer needs no separate guard: anyone reaching `/dashboard/security` while
enrolled is already at `aal2` by construction of the gate.

### Recovery, which is the part most likely to be skipped

**Supabase returns no recovery codes.** Its own guidance is to register a second TOTP factor.
With magic-link-only primary auth there is no password-reset path either, so an enrolled subbie
who loses their phone is locked out of their own refund mid-claim. Left unbuilt, that is a support
failure worse than having no MFA at all.

Two answers, both needed:

1. **Admin-assisted unenrolment.** `POST /api/admin/customers/mfa/unenrol` — admin-only, uses the
   service-role Admin API (`auth.admin.mfa.deleteFactor`), and is **fail-closed on audit**: no
   `admin_audit_log` row, no unenrolment. That matches `file-url` and `login-link`, and for the
   same reason — this route is an MFA bypass, so an untraced one must not exist. Adds
   `customer_mfa_unenrolled` to the `AuditAction` union, plus a **comment-only** migration
   re-commenting the `action` column to keep the documented vocabulary in step (the repo
   deliberately has no CHECK constraint there). Let CI apply it; hand-applying to the shared test
   project is what causes migration-history drift.
2. **Say so at enrolment.** The enrolment screen states plainly that losing the authenticator
   means contacting us, and offers a second factor as the self-service alternative. Registering
   two authenticators is realistic for some subbies and not for most, so it is offered, never
   required.

### Prerequisite that is not code

Supabase gates the Enrollment, Challenge and Verify APIs at **project level** — a setting of
`Verification Disabled` disables challenge and verify. This must be enabled on **both**
`quibo-test` and `quibo-live`, separately, or enrolment fails at runtime with the code looking
correct. Verify behaviourally in each environment; do not infer live from test.

### Analytics

Three events through the existing `track()` door: `mfa_enrolled`, `mfa_unenrolled`,
`mfa_challenge_failed`. The adoption rate is precisely the input to the deferred
mandatory-vs-optional decision, so measuring it is what makes that decision answerable with data
rather than a guess. No new session identifier — `track()` resolves the id and stamps
`sessionKnown` itself.

## What this does not let us claim

⛔ **With `CUSTOMER_MFA_REQUIRED=false`, attestation 4 must NOT be ticked.** The wording is that
the application "has implemented" MFA; optional MFA on a self-serve funnel very likely does not
meet it, and the project's one rule is that a false attestation is worse than an open gap. The
honest line to Sara meanwhile: MFA is built and enforced for customers who enable it, and we can
make it mandatory on request — which is also the question worth putting to her.

## Testing

- **Pure decision:** the full `enrolled × level × required` table above, including the
  unverified-factor filter and the `REQUIRED`-without-`ENABLED` degradation.
- **Gates:** signed-out redirect, enrolled-at-`aal1` challenge, API 403 shape.
- **Admin recovery:** non-admin refused; audit-write failure withholds the unenrolment.
- **Components:** enrolment happy path and a wrong-code rejection.
- **Not covered:** end-to-end sign-in with a real TOTP secret. The Playwright smoke boots without
  Supabase, so a genuine second-factor sign-in stays a manual staging check. Stated rather than
  papered over.

## Risks

- **Lockout is the main one**, addressed above; it is a support-load question, which is why
  `CUSTOMER_MFA_ENABLED` exists as a retreat.
- **`getClaims()` latency** on Workers if the JWKS cache misses per invocation. Acceptable;
  revisit only if measured.
- **Nothing here proves Plaid accepts it.** The determination and the strictness question are both
  still open, and this build deliberately does not pre-empt either.
