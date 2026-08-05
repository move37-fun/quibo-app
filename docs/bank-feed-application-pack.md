# Bank-feed aggregator — application pack

> Ready-to-paste answers for the **Plaid** onboarding forms and the first compliance call. The
> **why** behind the provider choice is in [bank-feed-aggregator.md](bank-feed-aggregator.md).
>
> **Gabriel submits these** — applications are binding and need your identity. **The pack is
> complete**: entity, director, beneficial-ownership, infrastructure and volume details are all
> confirmed. No placeholders remain.
>
> ⚠ **TrueLayer declined this pack in July 2026 and gave no reason.** Everything below is
> vendor-neutral except Step 1 (console signup) and Step 8, so it is re-submitted to Plaid
> essentially unchanged. Steps 2–6 in particular were never TrueLayer-specific.

## Before you start

**Nothing outstanding.** Every field a provider asks for is answered below, so this is ready for a
final read-through and then submission.

**Ask for a reason if they decline.** TrueLayer did not give one, which is why
[bank-feed-aggregator.md](bank-feed-aggregator.md#what-the-decline-changes) cannot say whether the
refusal was commercial or about the data-recipient model — and therefore cannot say whether Plaid is
likely to do the same. A one-line reason is worth asking for explicitly.

**Start with Step 0.** The commercial thread is the long pole — the sandbox is instant, a production
answer takes days to weeks — so open it the same day rather than after the integration is built.

Two things to have to hand, neither of which lives in this document:

- A **shared team account** for the Plaid dashboard — not a personal login (see Step 1 for why
  that choice is permanent).
- Companies House and ICO records open in a tab, to sanity-check the Step 2 entity details against
  the register as you paste them.

## Step 0 — Open the commercial thread (do this the same day as Step 1)

The sandbox is instant; a production answer is not. This is the long pole, so start it in parallel
rather than after the integration is built.

**Where:** Plaid's **Contact sales** form (top nav on [plaid.com](https://plaid.com); you will also
reach it from the production-access prompt in the dashboard). **Not** Plaid's support channels —
those are for existing paying clients and will route you to the wrong team.

**Why it has to be a sales conversation at all:** UK/EU AIS production access is sales-led. There is
no self-serve upgrade, and — checked 2026-07-29 — Plaid's free **Trial plan** (which does give real
production data on 10 Items) is **US/Canada only**, so it is not a shortcut for us. The sandbox
cannot answer the history-depth question and there is no UK tier that can. Hence: written answers.

### ⚠ Lead with the regulatory model, or you will be routed into the agent path

This is the single most important framing difference from the TrueLayer version of this step.
**Plaid actively markets the agent model** as *the* answer for firms without their own licence — see
[FCA registration and how Plaid can help](https://plaid.com/blog/fca-registration-and-how-plaid-can-help/):
"become an agent of Plaid… Plaid will apply to the FCA to register you as their agent." That is the
expensive path (PII + cyber insurance, director fit-and-proper KYC, FCA register entry, 4–6 weeks).

Plaid nonetheless acknowledges the data-recipient distinction in its own words
([PSD2 compliance](https://plaid.com/blog/aisp/)): an authorised AISP may pass account information to
a third party for that third party to provide a **different** service — their examples are credit
scoring and loan applications — and that third party need not be authorised so long as it is not
itself performing a regulated activity. **Tax-return preparation is the same shape.** Cite that back
to them; it is much harder to wave away than our own assertion.

If you do not name it, onboarding will default you into the agent model.

### Send the whole brief in the first message

Plaid's contact-sales free-text box takes a **long** message (checked 2026-07-30). An earlier version
of this step split it into a 200-character routing hint plus a follow-up brief — that cap was
TrueLayer's form, not Plaid's, and copying it across cost a round trip for nothing.

Send everything up front. Two reasons it is strictly better than a short opener:

- **The regulatory ask goes on record before anyone frames the deal.** Once a rep has slotted you
  into standard onboarding, "actually, not agent" is a retraction. In the first message it is simply
  the requirement.
- **It self-routes.** A rep who cannot answer the model question forwards the message; one who
  receives two vague lines replies with a discovery call instead.

> Quibo (Allen Living Limited) — UK CIS tax-refund preparation for construction subcontractors. We
> would like to scope UK production access for **Transactions**.
>
> Our Plaid integration is already built and working end to end against the sandbox: Hosted Link →
> customer consent → a single `/transactions/get` pull → `/item/remove`. There is no integration work
> left on our side, so the only open questions are commercial and regulatory.
>
> There are three of those, and I would rather put all three in writing now than find one of them on
> a call — so please route this to someone who can speak to all three.
>
> **1. Regulatory model — we are asking for data recipient, not agent.** Allen Living Limited is not
> FCA-authorised and is **not** providing an account information service to end users. We prepare
> tax returns; bank transaction data is an *input* to that work, and we do not hold out an AIS. This
> is the arrangement Plaid describes in its own PSD2 guidance — an authorised AISP passing account
> information to a third party so that third party can provide a *different* service (your examples
> being credit scoring and loan applications). Tax-return preparation is the same shape.
>
> Please confirm **in writing** (a) that the data-recipient model is available for this use case on
> your entry tier, and (b) what would push us over the line into needing agent status — specifically,
> how much of the consent journey we may brand as Quibo before that boundary is crossed. To be
> unambiguous: we are **not** seeking agent registration, and a quote that assumes it would not be
> useful to us.
>
> **2. Access pattern — one attended pull, then nothing.** We read up to **24 months** of
> transactions **once**, at connect time, with the customer present and SCA'd
> (`days_requested: 730`). No ongoing refresh, no background access, no 90-day consent renewal, no
> stored access tokens. We call `/item/remove` immediately after the pull, on both the success and
> the failure path. If that pattern sits awkwardly with your standard pricing, it would be useful to
> know that early.
>
> **3. History depth is our go/no-go.** A claim filed in January 2027 for tax year 2025/26 needs
> transactions back to April 2025 — about 21 months. A bank that connects but returns only 12 months
> is not usable for us, so this is the single number that decides whether we can ship the feature.
> Your sandbox returns roughly one month of synthetic data against a 730-day request, so it cannot
> answer this and we are not able to test our way to it.
>
> Volumes: low double digits of connections per month initially, scaling as our funnel opens. We are
> pre-revenue on this feature, so the entry tier matters.
>
> Could you please send:
>
> - a written table of **transaction history depth per UK bank** on an attended call — including
>   Lloyds, Barclays, NatWest, HSBC, Santander, Nationwide, and Monzo, Starling, Tide, Revolut;
> - **per-successful-connection pricing** rather than per-account-per-month, since we tear the
>   connection down;
> - any **minimum commitment** or monthly floor, and the smallest viable plan;
> - whether **`/item/remove` stops the billing clock**, and whether **abandoned Link sessions** are
>   billed;
> - your **DPA and sub-processor list**, and where data is processed and stored.
>
> Happy to take a call once those are in writing.

**Two clauses that must not be cut when editing this down.** "We are **not** seeking agent
registration" — without it, onboarding defaults you into the agent path (see above). And "your
examples being credit scoring and loan applications" — that is Plaid's own PSD2 guidance describing
the arrangement we want, and quoting them back to themselves is far harder to dismiss than our own
assertion. The rest is compressible; those two are load-bearing.

**Optional leverage clause**, if and only if you are actually doing Step 8 in parallel — do not
bluff, they talk to the same banks we do:

> We are evaluating one other UK provider alongside you, so written answers on points 1 and 3 are
> what will decide this.

**If the box does turn out to be capped**, lead with this and send the brief as the follow-up:

```
UK AIS production access. Sandbox integration already working. Need DATA-RECIPIENT onboarding (not agent) — one attended pull, up to 24 months, no ongoing refresh. Pricing + per-bank history depth?
```

<sub>197 characters. Shorter fallback (159) if the counter still disagrees:</sub>

```
UK AIS production. Data-recipient model, NOT agent. One attended pull, 24 months, no refresh. Need per-connection pricing + written per-bank history depth.
```

Expect a reply in a day or two, then a call — where Steps 3, 6 and 7 apply. **Open the Yapily thread
in parallel regardless of how promising the reply looks** (Step 8): a second quote is the only real
leverage on pricing, and after TrueLayer's unexplained refusal a second option is worth having.

**If they answer the pricing questions but dodge the regulatory one, that is the signal to press,
not to proceed.** An unresolved model is what makes the whole build unusable, and it is the most
likely explanation for TrueLayer's refusal.

## Step 1 — Free sandbox (free, no commitment)

Sign up at [dashboard.plaid.com](https://dashboard.plaid.com). The sandbox is free and self-serve,
with no contract and no card. It gives `client_id` / `secret` for sandbox and lets the integration be
built and validated before any commercial conversation concludes.

- Use a **shared team account**, not a personal login.
- Sandbox and production keys are **different**, so nothing built against sandbox leaks into
  production. `PLAID_ENVIRONMENT` defaults to sandbox, and the probe refuses to run against
  production at all.
- Add `http://localhost:3000/api/bank-feed/callback` (and the deployed `BASE_URL` equivalent) to
  **Developers → API → Allowed redirect URIs** before running the probe.

**Step-by-step runbook, including dashboard configuration and how to prove the connect flow
end-to-end (`npm run probe:plaid`):**
[bank-feed-plaid-sandbox-proof.md](bank-feed-plaid-sandbox-proof.md).

> The equivalent TrueLayer runbook is kept at
> [bank-feed-sandbox-proof.md](bank-feed-sandbox-proof.md) — still accurate, and still the way to
> exercise the fallback provider.

## Step 2 — Entity details (KYB)

| Field | Value |
| --- | --- |
| Legal entity | **Allen Living Limited** |
| Trading name / product | **Quibo** |
| Jurisdiction | England & Wales |
| Companies House number | **14787139** |
| VAT registration number | **GB522631322** |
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

> **Never invent or substitute a VAT number.** Providers verify it — HMRC's public checker
> ([check-vat-number](https://www.tax.service.gov.uk/check-vat-number/enter-vat-details)) returns the
> registered name and address in seconds, so a wrong digit or another group company's number reads as
> a KYB discrepancy rather than a clerical slip. Putting the **CRN** in a field labelled VAT is the
> same failure with better intentions. Plaid's own KYB step makes the field mandatory because it is
> US-shaped (an EIN, which every US company has) — if a provider demands one from an unregistered
> entity, `N/A` is accepted as free text there.

### SIC code — a standing KYB discrepancy

Companies House lists **one** SIC code for Allen Living Limited: **68209, "Other letting and
operating of own or leased real estate."** Nothing about tax services or software. A KYB reviewer
sees that before reading a word of the product description, and it cannot be explained away on the
form — TrueLayer's unexplained refusal is at least consistent with it, though nothing confirms that.

Cheap to fix at the next confirmation statement (**due 28 November 2026**) by adding a code that
matches what the company actually does — e.g. **69201** (tax consultancy) or **62012** (business
software development). Until then, expect it to be raised and be ready to explain the pivot.

### App details (public — registered with OAuth institutions)

Plaid registers these with the banks and shows them to customers in Plaid Portal when they manage
their connections, so they must match the customer-facing brand exactly.

| Field | Value |
| --- | --- |
| Application name | **Quibo** |
| Icon | [public/brandmark-1024.png](../public/brandmark-1024.png) — 1024×1024 PNG, Plaid's required size (max 4MB), squared from [public/brandmark.svg](../public/brandmark.svg) whose viewBox is portrait |
| Brand colour | `#F7B135` — the primary amber in [config/theme.ts](../config/theme.ts) |
| Support email | `hello@quibo.co.uk` |

> ⚠ **Do not enable Co-branded Consent until the agent-vs-data-recipient boundary is answered in
> writing** (Step 3, question 2). The brand colour is used *only* if co-branding is on, and how much
> of the consent journey may carry Quibo's branding is precisely what decides whether we stay a data
> recipient. Supplying the colour is harmless; switching co-branding on pre-empts the answer.

> The support email goes to **banks**, not only Plaid — OAuth institutions use it to raise data
> privacy and security questions, so it has to be monitored.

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

> ⚠ **The sandbox cannot answer this, and a green probe does not.** `npm run probe:plaid` passed on
> 2026-07-29 asking for the full 730 days, and the deepest mock account returned **about one month**
> — Plaid's synthetic sandbox data is simply thin. The request is correct; the depth is unknown. Ask
> for a **written per-bank table**, not a headline number, and do not let "the integration works"
> stand in for it.

## Step 7 — Questions for the commercial call

1. **Pricing shape** — per successful connection, or per connected account per month? We tear the
   connection down after one pull, so a monthly per-account meter bills for something we never use.
2. **Minimum commitment** — is there a monthly minimum or annual floor? What's the smallest viable
   plan? **Ask this first.** Reported four-figure minimums are the single most likely reason Plaid
   does not work at current volumes, and every other answer is moot if this one disqualifies us.
2b. **Does `/item/remove` stop the billing clock?** The whole per-connection pricing argument depends
   on it. We call it immediately after the one pull, on both the success and failure paths — so if
   an Item is billed per month regardless of removal, tell us now.
2c. **Are abandoned or failed Link sessions billed?** A customer who opens the hosted page and gives
   up creates no Item; we need to know whether that still costs.
3. **Sandbox → production** — exactly what's required, and how long does it take?
4. **History depth per bank** — a written table, not a headline number (see Step 6).
5. **Failure/retry billing** — are failed or abandoned connection attempts billed?
6. **DPA and sub-processors** — we need to name you in our privacy policy
   ([app/privacy/page.tsx](../app/privacy/page.tsx) has a `TODO` for exactly this) and need your DPA
   and sub-processor list.
7. **Data residency** — where is data processed and stored?
8. **Exit** — can we migrate consents to another provider, or does switching mean re-consenting every
   customer?

## Step 8 — Yapily, in parallel

File the same pack with Yapily as the fallback and for negotiating leverage. Applications are free
and slow, so a second one costs nothing and insures against a repeat of the TrueLayer outcome.

- Authorised AISP + PISP in the UK, ~42 UK brands — fewer than Plaid, more than TrueLayer.
- Reported ~£200–500/mo production, i.e. **between** TrueLayer and Plaid. If Plaid's minimums are the
  problem, this is the obvious next call.
- Sales-led. Same data-recipient framing from Step 3 applies verbatim.

**If Yapily also declines without a commercial reason**, stop treating this as vendor selection —
see [bank-feed-aggregator.md](bank-feed-aggregator.md#what-the-decline-changes). Three refusals of
the same framing is evidence about the *model*, and the real choice becomes the agent model (4–6
weeks, PII + cyber insurance, FCA register entry) or no bank feed at all. The manual bank-statement
upload ships either way.

### For the record — TrueLayer (declined)

Filed July 2026, **declined, no reason given**. The console signup and sandbox runbook are still
accurate ([bank-feed-sandbox-proof.md](bank-feed-sandbox-proof.md)) and the implementation still
works, so re-opening the conversation would not mean rebuilding anything.

- Directly FCA-authorised, FRN 901096; ~32 UK brands; ~£150–300/mo production, self-serve console.
- Was chosen originally on cost and self-serve onboarding — both still true.

## After a provider is signed

1. Name the provider in [app/privacy/page.tsx](../app/privacy/page.tsx), replacing the role-based
   sharing list — there's a `TODO` marking the spot.
2. Update [CLAUDE.md](../CLAUDE.md) and [README.md](../README.md), which currently state there are no
   automated bank feeds. That statement is accurate until the integration ships — change it then, not
   at signature.
3. Resolve the live-copy accuracy gap flagged in
   [bank-feed-aggregator.md](bank-feed-aggregator.md#follow-ups-this-decision-unblocks).
