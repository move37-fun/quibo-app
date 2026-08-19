# Bank-feed aggregator — provider decision

> **Status:** re-decided after a refusal. **Date:** 2026-07-29 (original decision 2026-07-27).
> **Chosen:** Plaid (primary), TrueLayer (implemented fallback), **data-recipient** model, sandbox first.
> **TrueLayer declined** Quibo's application and gave no reason.
> The application answers themselves live in [bank-feed-application-pack.md](bank-feed-application-pack.md).

## What changed, and what it cost

The original decision (2026-07-27) chose **TrueLayer primary, Plaid as parallel fallback**. TrueLayer
then **declined the application without giving a reason**. Plaid is now primary; TrueLayer's
integration stays in the tree, working, as the fallback.

The fallback was supposed to be cheap. [lib/bank-feed/types.ts](../lib/bank-feed/types.ts) promised
that moving to Plaid would cost "one new implementation of `BankFeedProvider`, not a rewrite of every
call site". Half of that held: **no call site changed shape**, and the routes, store and gates were
reused as-is. But the *interface itself* had been extracted from a single implementation, and so
quietly encoded TrueLayer's assumptions. Four of them broke:

| Assumption baked into the seam | Why Plaid breaks it |
| --- | --- |
| Building the consent URL is synchronous and local | Plaid mints the session server-side (`POST /link/token/create`), so `beginAuth` had to become async |
| The callback carries a `code` to exchange | Plaid's Hosted Link carries **no code**; you read the `public_token` from `/link/token/get`, then exchange it |
| Nothing needs remembering between `/start` and `/callback` | Plaid's `link_token` **is** the session — it must be persisted, which forced a column and an RPC signature change |
| A connection lapses on its own | A Plaid **Item is durable** and stays billable until `/item/remove`, so teardown became an explicit step |

Plus one mapping trap that is not a seam problem but would have been the most expensive mistake:
**Plaid reports money out as positive**, the exact opposite of this codebase. A field-for-field copy
would have turned every expense on a tax return into income.

**The lesson worth keeping:** an interface extracted from one implementation encodes that
implementation's assumptions, however carefully it is written. The seam still paid for itself — the
blast radius was six files in `lib/bank-feed/`, not the whole flow — but "swapping is one new file"
was optimistic, and is now recorded as such rather than repeated.

## The requirement

Unchanged by the switch. What Quibo actually needs, which is narrower than "a bank feed":

| Requirement | Detail |
| --- | --- |
| **One-shot attended pull** | Read ~12–24 months of transactions **once**, at connect time, to categorise a tax year's expenses. Not a continuous feed. |
| **History depth** | A claim filed in e.g. January 2027 for 2025/26 needs data back to April 2025 — ~21 months. |
| **UK FCA authorisation** | The site says "FCA-regulated". The provider must be FCA-authorised **in the UK**, not EU-passported. |
| **Low volume, low commitment** | Pre-revenue. The launch cohort (`first-20`) pays £10, the paid cohort (`test-2`) pays £49/£99 ([config/billing.ts](../config/billing.ts)). |
| **Cloudflare Workers–compatible** | REST + `fetch`, no Node-only SDK — the same constraint that shaped [lib/whatsapp/send.ts](../lib/whatsapp/send.ts) and [lib/stripe/server.ts](../lib/stripe/server.ts). |
| **Coverage of the banks subbies use** | High-street *and* the challengers trades actually bank with (Monzo, Starling, Tide, Revolut). |

### The attended-pull finding

Under UK Open Banking, retrieving **more than 90 days** of transaction history requires an
**attended** call — the customer present and SCA'd. Unattended background refresh is capped at the
last 90 days. Quibo's flow is customer-present by nature, so the deep history is available at the
moment of connection.

Two consequences, both unchanged:

- **Negotiate per-successful-connection pricing**, not per-connected-account-per-month.
- **No 90-day consent-renewal machinery is needed.**

**Plaid-specific refinement.** Plaid fetches the history from the bank at Item creation, governed by
`days_requested` (max **730 days** — exactly the 24 months needed, with nothing to spare). Everything
Quibo reads afterwards comes from Plaid's copy, not from the bank. That is what makes the short
`PRODUCT_NOT_READY` wait in [plaid-transport.ts](../lib/bank-feed/plaid-transport.ts) compliant: the
attended moment is the consent itself, not our retrieval.

⚠ `days_requested` is **fixed at Item creation and cannot be raised**. Since Quibo tears the Item
down after one pull, whatever is asked for is all the history that connection will ever have.

## The three regulatory models

Allen Living Limited is not FCA-authorised, so this is the part that actually gates the timeline.
Per the [FCA's guidance on agency models under PSD2](https://www.fca.org.uk/firms/agency-models-under-psd2):

| Model | Quibo's status | Prerequisites | Timeline |
| --- | --- | --- | --- |
| **Third party / data recipient** | Not regulated. The PSU instructs the AISP to share data with Quibo. | Contract + KYB | days |
| **Agent of the AISP** | Entered on the FCA register as an agent of the principal | KYB, director "fit and proper" KYC, systems-and-controls evidence, policy documents, **valid PII + cyber insurance** | **4–6 weeks** |
| **Own registration (RAISP)** | Regulated in its own right | Full FCA application, capital, governance | 3–6 months |

**Still chosen: data recipient.** Quibo sells *tax-return preparation* — bank data is an input to that
work, not a customer-facing account-information product. The framing is not vendor-specific, so it
carries over to Plaid verbatim.

This also matches the copy already published: [app/privacy/page.tsx](../app/privacy/page.tsx) says
Quibo reads transactions "through an FCA-regulated Open Banking provider" and that the user gives
consent "through your own bank". It never claims Quibo itself is regulated.

## What the decline changes

TrueLayer gave **no reason**, which is the unhelpful outcome: it rules nothing out. Two readings, and
we cannot distinguish them:

1. **Commercial** — pre-revenue volume below a production threshold. Plausible, and if so Plaid is a
   *worse* fit on paper (reported four-figure monthly minimums vs TrueLayer's ~£150–300).
2. **The data-recipient framing itself** — an unregulated firm receiving bank data. If this is the
   real reason, **Plaid will likely reach the same conclusion**, because the framing is identical.

Treat a second unexplained refusal as evidence for reading 2, and a signal about the *model* rather
than the vendor. At that point the question stops being "which aggregator" and becomes "agent model,
or no bank feed" — the latter being survivable, since the manual bank-statement upload is what ships
today regardless.

**Ask Plaid for a reason in writing if they decline.** Not having one from TrueLayer is what makes
this section speculative.

## Comparison

| Provider | UK FCA status | UK banks* | Entry cost | Onboarding | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Plaid** | Plaid Financial Ltd — authorised AISP + PISP, **FRN 804718** | 58 | Free sandbox; reported $500–2,000/mo minimums for production | Sales-led for UK production | **Chosen** |
| **TrueLayer** | Authorised AISP + PISP, FRN 901096 | 32 | Free unlimited sandbox; production sales-gated (~£150–300/mo) | Self-serve console | **Declined Quibo's application, July 2026, no reason given.** Implementation kept as fallback |
| Yapily | Authorised AISP + PISP | 42 | ~£200–500/mo production | Sales-led | **Next fallback** if Plaid also declines |
| Tink (Visa) | AISP + PISP, EU-passported | 46 | Four-figure monthly minimums | Sales-led, enterprise | Out — cost |
| Moneyhub | Authorised AISP, FRN 809360 | 25 | Enterprise quote | Sales-led | Out — cost, lowest coverage |
| GoCardless Bank Account Data (ex-Nordigen) | — | — | Free tier **withdrawn** | **Closed to new signups** | Out — unavailable |
| Enable Banking | EU licence | — | Free "Restricted Production" | Self-serve | Out unless UK entity confirmed |
| Salt Edge | EU-passported | broad | Quote-based | Sales-led | Out unless UK entity confirmed |

\* Bank-brand counts are one tracker's numbers and count brands inconsistently — treat as a rough
signal, not a spec. Verify against the coverage checklist in the application pack before signing.

### Why Plaid

- **Directly FCA-authorised in the UK** — Plaid Financial Ltd, FRN 804718, AISP + PISP. Not
  EU-passported, which is the test that ruled out Enable Banking and Salt Edge: post-Brexit an EU
  AISP licence does not passport into the UK, and neither could honestly back the site's
  "FCA-regulated" wording.
- **The broadest UK coverage of the majors** (58 brands vs TrueLayer's 32) — which also removes the
  one weakness flagged against TrueLayer originally.
- **Free, self-serve sandbox.** The whole integration is built and validated at zero spend and zero
  commitment, which is the agreed posture.
- **REST + JSON over `fetch`**, so it works on Workers. NB the official `plaid` npm package is a
  **Node client and is deliberately not used** — [plaid-transport.ts](../lib/bank-feed/plaid-transport.ts)
  calls the API directly, the same choice made for Stripe and Twilio.
- **Hosted Link** gives a redirect-and-return flow with no client-side SDK, which is what let the
  existing connect journey survive the switch largely intact.

**Known weaknesses, to test before signing:**

- **Cost is the real risk.** Reported four-figure annual/monthly minimums would be disqualifying at
  current volumes. This is the first question on the commercial call, not the last.
- UK production is **sales-led** — expect a call rather than self-serve activation.
- **`/item/remove` must be billing-terminating.** Quibo's per-connection pricing argument depends on
  it. If Plaid bills per Item per month regardless, the commercial model is wrong.
- **Per-bank history depth is still unknown** — the sandbox proof could not answer it (see below). It
  is the single most important number for this use case and must come from Plaid in writing.

### Why TrueLayer is kept, not deleted

It is a complete, sandbox-proven implementation of a provider that is FCA-authorised and cheaper. The
only thing wrong with it is that they said no. If Plaid's pricing turns out to be disqualifying, or a
future conversation reopens the door, flipping `BANK_FEED_PROVIDER` in
[config/bank-feed.ts](../config/bank-feed.ts) back to `"truelayer"` is a one-line change — and that
is only true while the code stays working. Deleting it would trade a free option for a tidier tree.

## Sandbox proof — passed 2026-07-29

`npm run probe:plaid` ran green end to end: Hosted Link → consent → completion redirect →
`/link/token/get` → exchange → 6 accounts → 114 transactions → `/item/remove`, in **10 seconds**.
Runbook and full output format: [bank-feed-plaid-sandbox-proof.md](bank-feed-plaid-sandbox-proof.md).

**What it settled:**

1. ✅ **`?state=` survives Plaid's completion redirect.** The CSRF defence works as designed and the
   state-in-path fallback is **not needed**. This was the assumption most likely to force a redesign.
2. ✅ **The sign inversion is right on real payloads.** The current account returned 103 of 105
   transactions negative and the credit card 6 of 6, while the savings account returned 0 of 2
   (interest is money *in*). Exactly the expected shape — an un-inverted mapping would have shown the
   mirror image.
3. ✅ **`/item/remove` is accepted**, so the connection really is torn down after the pull.
4. ➖ **`PRODUCT_NOT_READY` was never hit.** The whole pull took 10s, so the retry budget was never
   exercised. That is a *pass*, not a measurement — the budget in
   [plaid-transport.ts](../lib/bank-feed/plaid-transport.ts) is still an estimate, and a real
   institution may behave differently from a mock one.

**What it did NOT settle — and cannot:**

⚠ **History depth.** `days_requested: 730` asked for 2024-07-29 onward; the deepest account returned
**2026-06-29 onward — about one month.** That is shallower than even Plaid's 90-day default, which
points at Plaid's synthetic sandbox data being thin rather than at the request being malformed (the
window is built and sent correctly; see the probe output). But it means **the single most important
number for this use case is still unknown**: a bank that returns 12 months is not usable for a
late-filed claim, and nothing here proves any bank returns 24.

This stays the open question in
[bank-feed-application-pack.md](bank-feed-application-pack.md), Step 6, and it is answerable only
against real institutions — so it must be **asked of Plaid in writing** (a per-bank table, not a
headline number) rather than assumed from a green probe.

**Do not read "PROVEN" as "the bank feed works end to end for a real customer."** It means the
plumbing, the auth round-trip and the mapping are correct.

## Follow-ups this decision unblocks

- **Name the sub-processor.** [app/privacy/page.tsx](../app/privacy/page.tsx) carries a `TODO` to
  replace the role-based sharing list ("our FCA-regulated Open Banking provider") with named
  sub-processors. Gated on a signed contract — premature until then.
- **Live copy accuracy — already resolved, do not "fix" it again.** The original version of this
  document (2026-07-27) flagged present-tense Open Banking claims as describing a feature that does
  not ship. **That has since been corrected:** [app/page.tsx](../app/page.tsx),
  [app/about/page.tsx](../app/about/page.tsx) and
  [components/pseo/HowItWorks.tsx](../components/pseo/HowItWorks.tsx) now say "coming soon" / "is on
  the way" / "When our one-tap bank connection launches". The copy is accurate as it stands, and the
  work at go-live is the *reverse* — switching it from future to present tense once
  `BANK_FEED_ENABLED` flips.
- **Expense categorisation.** Nothing yet consumes `bank_feed_transactions`.

## Sources

- [FCA — AISP models under PSD2](https://www.fca.org.uk/firms/agency-models-under-psd2)
- [Plaid — PSD2 and Open Banking](https://plaid.com/open-banking/) (UK FCA authorisation, FRN 804718)
- [Plaid — Hosted Link](https://plaid.com/docs/link/hosted-link)
- [Plaid — Transactions API](https://plaid.com/docs/api/products/transactions) (`days_requested`, amount sign, `PRODUCT_NOT_READY`)
- [TrueLayer — Explaining changes to the 90-day rule](https://truelayer.com/blog/compliance-and-regulation/explaining-changes-to-the-90-day-rule-for-open-banking-access/)
- [Open Banking Standards — 90-day re-authentication](https://standards.openbanking.org.uk/customer-experience-guidelines/account-information-services/90-days-reauthentication/v3-1-6/)
- [Open Banking Tracker — UK provider comparison](https://openbankingtracker.com/open-banking-apis-uk)
