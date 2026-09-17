---
paths:
  - "lib/auth/**"
  - "config/mfa.ts"
  - "app/dashboard/security/**"
  - "app/login/verify/**"
  - "app/api/admin/customers/mfa/**"
---

# Customer MFA (TOTP)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

A second factor on `/dashboard`, so an intercepted magic link is not on its own enough to open a subbie's claim — that surface holds their UTR, NI number, date of birth, address, bank details, parsed statements and prepared SA100/SA103S. Supabase-native TOTP: enrol and remove at `/dashboard/security`, challenge at `/login/verify`.

**Two flags** ([config/mfa.ts](config/mfa.ts)), both env-driven and unset ⇒ false: `CUSTOMER_MFA_ENABLED` (does the enrolment surface exist here) and `CUSTOMER_MFA_REQUIRED` (must every customer hold a factor). The second is **DERIVED as `REQUIRED && ENABLED`**, so a config that demands a factor while offering no page to enrol one degrades to "not required" instead of locking every customer out of their own refund. Note the direction: failing *closed* here would be a self-inflicted outage, not a control.

**The token authorise code is a separate control.** `AUTHORIZE_CODE_REQUIRED` proves possession of the mobile only at the token journey's authorise-and-charge tap; it mints no session and does not use Supabase TOTP. The session branch never receives that challenge because its authenticated session and this MFA gate already establish the caller. Enabling the token code therefore does not close Plaid attestation 4, and enabling customer MFA does not protect a forwarded token at the paid tap.

⚠️ **ENFORCEMENT IS APP-LAYER, AND AN `aal2` RLS POLICY WOULD BE INERT HERE.** The standard Supabase advice is a restrictive policy keyed on the `aal` claim, and it is wrong for this repo: every table has RLS enabled with **no policies** and all reads go through the **service-role** client, which bypasses RLS. Such a policy would protect nothing while looking exactly like the control an attestation describes. The rule is one pure function ([lib/auth/mfa-gate.ts](lib/auth/mfa-gate.ts)) applied at one choke point ([lib/auth/customer-session.ts](lib/auth/customer-session.ts)) — `getCurrentProfile()` is composed, never taught about MFA, because it is shared with `/admin`.

⚠️ **A VERIFIED FACTOR IS ENFORCED REGARDLESS OF EITHER FLAG.** "Optional" means optional to *enrol*, never optional to *present* — the alternative is a factor that exists and protects nothing. Two corollaries that look like bugs and are not: an **unverified** factor is ignored entirely, so an abandoned enrolment cannot lock anyone out; and `aal2` is **not** evidence a factor exists (enrol → reach aal2 → unenrol leaves exactly that state), so under mandatory MFA such a customer is sent to enrol rather than waved through.

⛔ **THIS DOES NOT CLOSE PLAID ATTESTATION 4 while `CUSTOMER_MFA_REQUIRED` is false.** The wording is that the application "has implemented" MFA, and optional MFA very likely does not meet it — do not tick that row; the project's one rule is that a false attestation is worse than an open gap. Also keep the rows distinct: **attestation 4 is the CUSTOMER login; attestation 8** (closed 26 Aug 2026, console MFA on Supabase/Cloudflare/GitHub/Stripe) **is internal systems.** They read almost identically and sit four apart. Both gates the task note put ahead of this build were still shut when it was written: the non-agency determination had been silent since our 17 Aug compliance request, and the mandatory-vs-optional question had not been put to Sara.

**Recovery is a human step and there is no way around it:** Supabase returns **no recovery codes** and customer sign-in is magic-link only, so a lost authenticator needs `POST /api/admin/customers/mfa/unenrol` — admin-only and **fail-closed on audit** (it is an MFA bypass, so an untraced one must not exist), and it **logs before deleting**, inverting login-link's order because this deletion cannot be re-minted.

> Enablement order, and the per-project Supabase console setting that must be on first → [docs/customer-mfa-enablement.md](docs/customer-mfa-enablement.md).
