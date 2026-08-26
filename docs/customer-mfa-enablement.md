# Customer MFA — enablement runbook

Two-step sign-in for `/dashboard`, built and shipped **dark**. This is the order to light it in,
and the one step that is not code.

Design and rationale: [docs/superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md](superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md).
Flags: [config/mfa.ts](../config/mfa.ts).

## 0. The Supabase console prerequisite — do this FIRST

Supabase gates the **Enrollment, Challenge and Verify** APIs at **project level**. A setting of
`Verification Disabled` disables challenge and verify, and enrolment then fails at runtime while
the code looks perfectly correct.

It must be enabled on **`quibo-test` and `quibo-live` separately.** It is per-project, exactly like
every secret in this repo, and **a staging pass transfers nothing to production** — that is the
distinction that has already cost this repo one wrong go/no-go call (see the `ANTHROPIC_API_KEY`
entry in CLAUDE.md's corrections list). Prove it **behaviourally in each environment**: enrol a real
authenticator on that environment's own `/dashboard/security`, and read the host you did it on.

## 1. Staging

Add to the `preview` env's `vars` in [wrangler.jsonc](../wrangler.jsonc):

```jsonc
"CUSTOMER_MFA_ENABLED": "true"
```

Deploy (`npm run deploy:staging`), then walk the whole loop on staging, in this order — each step
exercises a different half of the gate:

1. **Enrol.** `/dashboard/security` → Set up → scan the QR (and check the manual key is shown,
   since most subbies enrol on the phone they are browsing on) → enter the code.
2. **Challenge.** Sign out, sign back in with a magic link, and confirm you land on `/login/verify`
   rather than the dashboard. This is the step that proves enforcement, not enrolment.
3. **A dashboard API.** With the challenge outstanding, confirm a `/api/dashboard/*` call returns
   **403 `mfa_required`** rather than redirecting — a redirect would hand an XHR caller HTML.
4. **Recovery.** `POST /api/admin/customers/mfa/unenrol` as an admin, and confirm the customer can
   sign in with the link alone afterwards. Do not skip this: it is the only route back for a lost
   phone, and it is the piece nobody exercises until a real customer needs it.

## 2. Production

The same var on the production env, deployed the same way. Repeat step 0's behavioural check on
`quibo.co.uk` — do not infer it from staging.

## 3. Only then consider `CUSTOMER_MFA_REQUIRED`

Do **not** set this yet. It makes a factor mandatory for every customer, which is real signup
friction on a self-serve funnel about to take paid traffic, and it is the question that was
deliberately left with Plaid rather than answered here. Two things should be true first:

- Plaid has said what it actually requires for attestation 4 — the question has not been asked as
  of 26 Aug 2026.
- The adoption rate under optional MFA is known. `mfa_enrolled` versus `mfa_challenge_failed` in the
  `events` table is exactly that number, which is why those events exist.

⛔ **Until this flag is `true`, attestation 4 must NOT be ticked.** The wording is that the
application "has implemented" MFA, and optional MFA very likely does not meet it. The project's one
rule stands: a false attestation is worse than an open gap.

## 4. Rollback, and what it does NOT do

Drop `CUSTOMER_MFA_ENABLED`. That withdraws the enrolment surface — `/dashboard/security` 404s and
nobody new can enrol.

⚠️ **Customers who already enrolled are STILL CHALLENGED.** Per-user enforcement is deliberately not
gated by either flag: switching the feature off must not silently downgrade someone who relies on
the factor they set up. Their route out is the admin recovery route, not the flag. This is intended
behaviour, not a bug — if the rollback reason is support load, expect the recovery route to carry it.

`CUSTOMER_MFA_REQUIRED` is derived as `REQUIRED && ENABLED`, so dropping `ENABLED` also switches
mandatory off. That ordering is why no config combination can demand a factor while offering no page
on which to enrol one.
