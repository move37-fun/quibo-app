# Bank-feed aggregator — provider decision

> **Status:** decided, application not yet filed. **Date:** 2026-07-27.
> **Chosen:** TrueLayer (primary), Plaid (parallel fallback), **data-recipient** model, sandbox first.
> The application answers themselves live in [bank-feed-application-pack.md](bank-feed-application-pack.md).

## Why this exists

The live site already promises Open Banking in the **present tense** — [app/page.tsx](../app/page.tsx)
("One secure connection via UK Open Banking"; "We use FCA-regulated UK Open Banking — the same
secure rails your banking app uses"), the whole "Bank data and Open Banking" section of
[app/privacy/page.tsx](../app/privacy/page.tsx), plus
[components/pseo/HowItWorks.tsx](../components/pseo/HowItWorks.tsx) and
[app/about/page.tsx](../app/about/page.tsx).

Nothing backs it. Intake is manual file upload only
([StatementUploadForm](../components/bank-statements/StatementUploadForm.tsx)), and both
[CLAUDE.md](../CLAUDE.md) and [README.md](../README.md) say so plainly: **no automated bank feeds**.

This document closes the first step of that gap — choosing a provider. It does **not** build the
integration; that's a separate task.

## The requirement

What Quibo actually needs, which is narrower than "a bank feed":

| Requirement | Detail |
| --- | --- |
| **One-shot attended pull** | Read ~12–24 months of transactions **once**, at connect time, to categorise a tax year's expenses. Not a continuous feed. |
| **History depth** | A claim filed in e.g. January 2027 for 2025/26 needs data back to April 2025 — ~21 months. |
| **UK FCA authorisation** | The site says "FCA-regulated". The provider must be FCA-authorised **in the UK**, not EU-passported. |
| **Low volume, low commitment** | Pre-revenue. First-20 cohort is free; the paid cohort is `test-2` ([config/billing.ts](../config/billing.ts)). |
| **Cloudflare Workers–compatible** | REST + `fetch`, no Node-only SDK — the same constraint that shaped [lib/whatsapp/send.ts](../lib/whatsapp/send.ts) and [lib/stripe/server.ts](../lib/stripe/server.ts). |
| **Coverage of the banks subbies use** | High-street *and* the challengers trades actually bank with (Monzo, Starling, Tide, Revolut). |

### The attended-pull finding

This one materially changes both the commercial ask and the future build.

Under UK Open Banking, retrieving **more than 90 days** of transaction history requires an
**attended** call — the customer present and SCA'd. Unattended background refresh is capped at the
last 90 days. Quibo's flow is customer-present by nature (they connect their bank while preparing a
claim), so the deep history is available at the moment of connection.

Two consequences:

- **Negotiate per-successful-connection pricing**, not per-connected-account-per-month. The
  connection should be torn down after the pull, so a per-account-per-month meter bills for
  something Quibo doesn't use.
- **No 90-day consent-renewal machinery is needed.** [app/privacy/page.tsx](../app/privacy/page.tsx)
  describes 90-day re-confirmation, which is accurate about the *rules* but describes work the
  one-shot design never has to do. This removes a meaningful chunk of expected integration effort.

## The three regulatory models

Allen Living Limited is not FCA-authorised, so this is the part that actually gates the timeline.
Per the [FCA's guidance on agency models under PSD2](https://www.fca.org.uk/firms/agency-models-under-psd2):

| Model | Quibo's status | Prerequisites | Timeline |
| --- | --- | --- | --- |
| **Third party / data recipient** | Not regulated. The PSU instructs the AISP to share data with Quibo. | Contract + KYB | days |
| **Agent of the AISP** | Entered on the FCA register as an agent of the principal | KYB, director "fit and proper" KYC, systems-and-controls evidence, policy documents, **valid PII + cyber insurance** | **4–6 weeks** (principal files a PSD Agent application; FCA responds in ~15 working days) |
| **Own registration (RAISP)** | Regulated in its own right | Full FCA application, capital, governance | 3–6 months |

**Chosen: data recipient.** Quibo sells *tax-return preparation* — bank data is an input to that
work, not a customer-facing account-information product. That framing is what keeps Quibo outside
the regulatory perimeter, and it avoids the PII/cyber insurance prerequisite and the FCA register
entry entirely.

This also matches the copy already published: [app/privacy/page.tsx](../app/privacy/page.tsx) says
Quibo reads transactions "through an FCA-regulated Open Banking provider" and that the user gives
consent "through your own bank". It never claims Quibo itself is regulated — so the existing wording
is defensible under this model.

> **Confirm in writing with the provider's compliance team.** The model depends on how the consent
> journey is branded and who the PSU contracts with. If the consent screen later becomes
> Quibo-branded, the agent model may be forced — ask what triggers that boundary.

## Comparison

| Provider | UK FCA status | UK banks* | Entry cost | Onboarding | Verdict |
| --- | --- | --- | --- | --- | --- |
| **TrueLayer** | Authorised AISP + PISP, **FRN 901096** | 32 | Free unlimited sandbox; production sales-gated (~£150–300/mo per third-party estimates) | Self-serve console | **Chosen** |
| **Plaid** | Authorised AISP + PISP (UK) | 58 | Free dev tier; reported $500–2,000/mo minimums for production | Sales-led for UK production | **Parallel fallback** |
| Yapily | Authorised AISP + PISP | 42 | ~£200–500/mo production | Sales-led | No advantage over TrueLayer here |
| Tink (Visa) | AISP + PISP, EU-passported | 46 | Four-figure monthly minimums | Sales-led, enterprise | Out — cost |
| Moneyhub | Authorised AISP, FRN 809360 | 25 | Enterprise quote | Sales-led | Out — cost, lowest coverage |
| GoCardless Bank Account Data (ex-Nordigen) | — | — | Free tier **withdrawn** | **Closed to new signups** | Out — unavailable |
| Enable Banking | EU licence | — | Free "Restricted Production" (own linked accounts only); full production needs contract + KYB | Self-serve | Out unless UK entity confirmed |
| Salt Edge | EU-passported | broad | Quote-based | Sales-led | Out unless UK entity confirmed |

\* Bank-brand counts are one tracker's numbers and count brands inconsistently — treat as a rough
signal, not a spec. Verify against the coverage checklist in the application pack before signing.

### Why TrueLayer

- **Directly FCA-authorised in the UK** (FRN 901096), not EU-passported. Post-Brexit an EU AISP
  licence does **not** passport into the UK and vice versa — which is why Enable Banking and Salt
  Edge are out: neither could honestly back the site's "FCA-regulated" wording without a confirmed
  UK-authorised entity.
- **Free, unlimited, self-serve sandbox.** The entire integration can be built and validated at zero
  spend and zero commitment, which is the agreed posture.
- **All three regulatory models are documented and well-trodden**, so the lightest one can be
  requested explicitly rather than discovered late.
- **REST + OAuth**, so it works on Workers without a Node-only SDK.
- Also PIS-capable, if pay-by-bank ever supplements the Stripe fee path.

**Known weaknesses, to test before signing:** production pricing is sales-gated (no published
rates), and TrueLayer shows the lowest UK brand count of the majors bar Moneyhub. Coverage of
Monzo / Starling / Tide / Revolut is the thing to verify.

### Why Plaid in parallel

Applications are free and slow. Filing a second one costs nothing, gives a real second quote as
negotiating leverage, and insures against a coverage or pricing surprise at TrueLayer. Plaid has the
broadest UK coverage of the majors and is FCA-authorised in the UK; the risk is cost, with reported
four-figure annual minimums.

## Follow-ups this decision unblocks

- **Name the sub-processor.** [app/privacy/page.tsx](../app/privacy/page.tsx) carries a `TODO` to
  replace the role-based sharing list ("our FCA-regulated Open Banking provider") with named
  sub-processors. Gated on a signed contract — premature until then.
- **Live copy accuracy.** The present-tense Open Banking claims described at the top of this document
  currently describe a feature that doesn't exist. Two options: ship the feed, or soften the copy to
  future tense in the meantime. A product/marketing call, not a technical one.
- **Build the integration.** OAuth connect flow, token handling, transaction fetch, expense
  categorisation. Separate task, unblocked once a provider is live.

## Sources

- [FCA — AISP models under PSD2](https://www.fca.org.uk/firms/agency-models-under-psd2)
- [TrueLayer — Customers and the data chain: agents and others](https://truelayer.com/blog/open-banking/data-chain-agents/)
- [TrueLayer — Explaining changes to the 90-day rule](https://truelayer.com/blog/compliance-and-regulation/explaining-changes-to-the-90-day-rule-for-open-banking-access/)
- [Open Banking Standards — 90-day re-authentication](https://standards.openbanking.org.uk/customer-experience-guidelines/account-information-services/90-days-reauthentication/v3-1-6/)
- [TrueLayer Console basics](https://docs.truelayer.com/docs/console-basics)
- [Open Banking Tracker — UK provider comparison](https://openbankingtracker.com/open-banking-apis-uk)
- [Open Banking Tracker — free/indie open banking APIs](https://www.openbankingtracker.com/guides/free-open-banking-apis)
