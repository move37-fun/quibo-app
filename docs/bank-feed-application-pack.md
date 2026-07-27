# Bank-feed aggregator — application pack

> Ready-to-paste answers for the TrueLayer (and Plaid) onboarding forms and the first compliance
> call. The **why** behind the provider choice is in
> [bank-feed-aggregator.md](bank-feed-aggregator.md).
>
> **Gabriel submits these** — applications are binding and need your identity. **The pack is
> complete**: entity, director, beneficial-ownership, infrastructure and volume details are all
> confirmed. No placeholders remain.

## Before you start

**Nothing outstanding.** Every field a provider asks for is answered below, so this is ready for a
final read-through and then submission.

Two things to have to hand when you start, neither of which lives in this document:

- A **shared team account** for the TrueLayer console — not a personal login (see Step 1 for why
  that choice is permanent).
- Companies House and ICO records open in a tab, to sanity-check the Step 2 entity details against
  the register as you paste them.

## Step 1 — Free sandbox (do this first, no commitment)

Sign up at [console.truelayer.com](https://console.truelayer.com). Free, unlimited requests, no
contract, no card. This gives `client_id` / `client_secret` for sandbox and lets the integration be
built and validated before any commercial conversation concludes.

Two gotchas from TrueLayer's docs:

- **You must keep using the same login method forever** (SSO vs email+password) — pick deliberately,
  and use a shared team account, not a personal one.
- Confirmation email comes from `@truelayer.com` — check spam.

Sandbox and live credentials are different, so nothing built against sandbox leaks into production.

## Step 2 — Entity details (KYB)

| Field | Value |
| --- | --- |
| Legal entity | **Allen Living Limited** |
| Trading name / product | **Quibo** |
| Jurisdiction | England & Wales |
| Companies House number | **14787139** |
| Date of incorporation | **8 April 2023** |
| Registered office | **C/O Ablm Associates Ltd, Regus Stuart House, St Johns Street, Peterborough, Cambridgeshire, PE1 5DD** |
| Trading address | **Smallburn House, Smallburn, Ponteland, NE20 0AD** |
| ICO registration | **ZC177345** — registered 18 Jun 2026, expires **17 Jun 2027** |
| Website | `https://quibo.co.uk` |
| Primary contact | `hello@quibo.co.uk` |

> The registered office is a formation-agent / accountant address; the **trading address** is where
> the business actually operates. Give both — KYB forms that ask only for "business address"
> generally want the trading one, and a mismatch against Companies House is a common review flag.

### Directors and beneficial ownership

| Field | Value |
| --- | --- |
| Director | **Richard Allen** |
| Date of birth | 6 December 1972 |
| Nationality | British |
| Residential address | Smallburn House, Smallburn, Ponteland, NE20 0AD |
| Role | Director; ultimate beneficial owner (UBO) |

**Share capital:**

| Shareholder | Holding | Share class | % |
| --- | --- | --- | --- |
| Richard Allen | 99 shares | Ordinary A | **99%** |
| Benjamin Allen | 1 share | Ordinary B | **1%** |

Richard Allen is the **only** person with significant control — director and 99% owner. Benjamin
Allen's 1% is well below the 25% beneficial-owner threshold, so he is **not** a UBO and should not
need to be verified. Disclose the holding anyway: forms ask for the full ownership split, and
volunteering it is cheaper than having it queried later.

> If Allen Living has any director beyond Richard Allen, add them here — KYB is checked against
> Companies House and an incomplete director list is a review flag.

> Source of truth for the entity name, company number, ICO number and contact:
> [app/privacy/page.tsx](../app/privacy/page.tsx) and [app/terms/page.tsx](../app/terms/page.tsx).
> If any change, change them there too.
>
> **Diary the ICO expiry — 17 June 2027.** A lapsed ICO registration will fail a periodic KYB review.

## Step 3 — Regulatory model (the important one)

**Request the third-party / data-recipient model explicitly.** Do not let the form default you into
the agent route — it drags in PII + cyber insurance, director "fit and proper" KYC and a 4–6 week FCA
registration you don't need.

Paste this as the justification:

> Allen Living Limited is not FCA-authorised and is not seeking to provide account information
> services. Our product, Quibo, prepares CIS tax-refund claims for UK construction subcontractors.
> Bank transaction data is an **input** to preparing a customer's tax return — it is not a
> customer-facing account-information product, and we do not present or hold out an AIS to end users.
> We are therefore applying as a **data recipient**: the payment service user authenticates and
> consents on your (the AISP's) screen and instructs you to share the resulting account and
> transaction data with us. We are not seeking agent status.

**Ask compliance to confirm in writing:**

1. That the data-recipient model is accepted for this use case, and that it is available on the
   entry/self-serve tier rather than only on enterprise contracts.
2. **What would push us into the agent model** — specifically, how much of the consent journey we can
   brand as Quibo before the boundary is crossed. This determines whether a seamless funnel is ever
   possible without insurance and FCA registration.
3. Whether anything changes when the end user is a sole trader / subcontractor using a **personal**
   current account for business income (common for CIS subbies).

## Step 4 — Use case and data scope

**Product description:**

> Quibo is a CIS tax-refund service for UK construction subcontractors. A subcontractor enters their
> figures, gets a conservative estimated refund range, and — if they become a customer — asks us to
> prepare the claim. To do that we need to identify allowable business expenses from their bank
> transactions across the relevant tax year. Today customers do this by uploading bank statement
> images manually; Open Banking replaces that with one secure connection.

**Data scope requested:**

| Item | Value |
| --- | --- |
| Permissions | Accounts, account details, transactions, balances |
| Lookback | **Up to 24 months** (a claim filed in Jan 2027 for tax year 2025/26 needs back to Apr 2025) |
| Access pattern | **Single attended pull** at connect time, customer present and SCA'd |
| Ongoing refresh | **None.** No unattended/background access, no 90-day consent renewal required |
| Retention | Only what's needed to prepare and evidence the claim |
| Account types | Personal current accounts and business accounts (sole traders often use personal) |
| **Expected volume** | **Low double digits of connections per month initially**, starting conservative off the First-20 cohort and scaling as the funnel opens. Reviewable and adjustable over time. |

Emphasise the access pattern in the pricing conversation — it is unusual and it should be cheaper
than a continuous feed.

On volume, say the number is a **conservative opening estimate that will be reviewed**, not a
committed forecast. Providers size the entry tier off it, and you want room to scale without
renegotiating — so pair it with question 2 in Step 7 (minimum commitment) and check what happens
when you exceed the tier.

## Step 5 — Security and data handling

All of the following is **true today** and verifiable in the repo — safe to state on a form:

| Control | Implementation |
| --- | --- |
| Hosting | Cloudflare Workers via OpenNext ([wrangler.jsonc](../wrangler.jsonc)) |
| Database & storage | Supabase (Postgres + Storage), **AWS `eu-west-1` (Ireland)** |
| Data residency | **EU / Ireland.** All customer data is stored and processed in the EEA — no transfer outside it |
| Table access | RLS enabled with **no policies** on every data table — reachable only via the server-side service-role client ([lib/supabase/server.ts](../lib/supabase/server.ts)) |
| File storage | **Private** buckets (`cis-statements`, `bank-statements`); no public access |
| File retrieval | Short-lived **60-second** signed URLs minted server-side ([lib/admin/files.ts](../lib/admin/files.ts)) |
| PII at rest | UTR / NI encrypted with pgcrypto `pgp_sym_encrypt` into `bytea` columns — ciphertext only, never logged ([lib/cis-documents/store.ts](../lib/cis-documents/store.ts)) |
| Secrets | Cloudflare Worker secrets; never committed ([docs/deployment.md](deployment.md)) |
| Admin access | Staff-only dashboard behind Supabase magic-link auth, role checked server-side via service role; encrypted PII shown only as "provided / not provided", never decrypted |
| Webhook integrity | Signature verification via SubtleCrypto (Stripe + Twilio patterns already in place) |
| Data protection | ICO-registered, **ZC177345** |

Do **not** claim ISO 27001, SOC 2, or penetration testing — none are in place.

## Step 6 — Coverage checklist (verify before signing)

Bank-brand counts published by comparison sites are inconsistent. Check these specific institutions
in the provider's coverage list, because they're what construction subcontractors actually bank with:

**High street:** Lloyds · Barclays · NatWest · HSBC · Santander · Nationwide · Halifax · TSB ·
Co-operative · Metro

**Challengers / business:** Monzo · Starling · Tide · Revolut

For each, confirm **how many months of transaction history** that specific bank returns on an
attended call — the answer varies by bank and is the single most important number for this use case.
A provider that connects to a bank but only returns 12 months is not usable for a late-filed claim.

## Step 7 — Questions for the commercial call

1. **Pricing shape** — per successful connection, or per connected account per month? We tear the
   connection down after one pull, so a monthly per-account meter bills for something we never use.
2. **Minimum commitment** — is there a monthly minimum or annual floor? What's the smallest viable
   plan?
3. **Sandbox → production** — exactly what's required, and how long does it take?
4. **History depth per bank** — a written table, not a headline number (see Step 6).
5. **Failure/retry billing** — are failed or abandoned connection attempts billed?
6. **DPA and sub-processors** — we need to name you in our privacy policy
   ([app/privacy/page.tsx](../app/privacy/page.tsx) has a `TODO` for exactly this) and need your DPA
   and sub-processor list.
7. **Data residency** — where is data processed and stored?
8. **Exit** — can we migrate consents to another provider, or does switching mean re-consenting every
   customer?

## Step 8 — Plaid, in parallel

File the same pack with Plaid as a fallback and for negotiating leverage. Differences:

- UK production is **sales-led** — expect a call rather than self-serve activation.
- Push hard on **minimums**: reported $500–2,000/mo floors would be disqualifying at current volumes.
- Confirm the **UK entity's FCA authorisation** specifically, not the US entity's status.
- Same data-recipient framing from Step 3 applies verbatim.

## After a provider is signed

1. Name the provider in [app/privacy/page.tsx](../app/privacy/page.tsx), replacing the role-based
   sharing list — there's a `TODO` marking the spot.
2. Update [CLAUDE.md](../CLAUDE.md) and [README.md](../README.md), which currently state there are no
   automated bank feeds. That statement is accurate until the integration ships — change it then, not
   at signature.
3. Resolve the live-copy accuracy gap flagged in
   [bank-feed-aggregator.md](bank-feed-aggregator.md#follow-ups-this-decision-unblocks).
