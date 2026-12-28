<div align="center">
  <img src="public/brandmark.svg" alt="Quibo" width="84" height="84" />
  <h1>Quibo</h1>
  <p><strong>AI-assisted tax returns for UK construction subcontractors</strong></p>
  <p>Product and engineering case study · Gabriel Guérin · Move37 · 2026</p>
</div>

> [!IMPORTANT]
> **Quibo closed on 1 December 2026.** This repository preserves the product as a historical engineering case study. The service has ended, and its tax rules reflect the supported tax year at the time of development. The software is unsuitable for preparing current tax returns.

## Overview

Quibo helped self-employed construction workers understand and reclaim excess tax withheld under the UK's Construction Industry Scheme (CIS). It combined a simple refund estimate with document intake, AI-assisted statement analysis, customer-confirmed expenses and a guided self-assessment handover.

I built Quibo as the sole engineer at Move37, working with the founder and an accountant. Over roughly three months, I took the project from an initial calculator to a live product, covering product decisions, interface design, full-stack engineering, AI integration, infrastructure and privacy controls.

The central engineering question was how to use AI to read messy financial documents while keeping the resulting tax calculation deterministic, explainable and under the customer's control.

![The historical Quibo landing page and one-question CIS refund calculator](docs/case-study/calculator.png)

*The calculator asked for average monthly pay after CIS deductions and showed the steps ahead. This is a historical staging capture.*

## The problem

Under CIS, contractors deduct tax from qualifying payments to subcontractors. Those deductions can exceed the subcontractor's eventual tax liability. Allowable business costs, such as tools, materials and eligible vehicle expenses, affect the final figures.

Claiming a refund involves collecting records, working out which costs are allowable and completing a tax return. Quibo aimed to make that process approachable for workers who had little time to organise paperwork. The service prepared figures and instructions, and the customer filed their own return.

## The customer journey

The product evolved from a multi-question calculator into four connected stages.

The walkthrough uses historical portfolio captures from Quibo's [staging screenshot harness](scripts/case-study/README.md), driven by a fictional test case. The staff-facing capture was reviewed to confirm that its visible records belong to that case.

| Stage | What the customer did | What the system did |
| --- | --- | --- |
| Estimate | Entered average monthly pay received after CIS deductions | Calculated an indicative refund range using accountant-reviewed assumptions |
| Documents | Uploaded bank, CIS and optional credit card statements | Checked document types, extracted financial data, reconciled statement balances and surfaced missing periods |
| Questions | Reviewed income and answered merchant-level questions about business use | Converted accepted evidence and answers into eligible calculation inputs |
| Return | Confirmed the figures and authorised the handover | Calculated the return, displayed the fixed fee and prepared a customer-filed guide |

Customers could resume through a private link sent via WhatsApp or through their signed-in account. Both entry points shared the same case journey components.

![Coverage grid showing the months of bank and credit card statements in a synthetic case](docs/case-study/statement-coverage.png)

*The document coverage grid made gaps in a tax year's records visible for each account.*

![Completed document reading status showing proposed expense categories and pending customer decisions](docs/case-study/ai-review.png)

*The AI review summary showed 125 payments across categories and 19 decisions still needed from the fictional customer. This separated document processing from the work of confirming expenses.*

<details>
<summary>View the complete expense review screen</summary>

![Customer review of synthetic CIS amounts and merchant-level business expenses](docs/case-study/customer-questions.png)

*Customers confirmed income, reviewed merchants, selected business or personal use and apportioned mixed costs. The running total reflected confirmed decisions.*

</details>

![Historical return handover showing a calculated refund and fixed fee for a fictional case](docs/case-study/return-handover.png)

*An earlier staging version of the return handover displayed a PDF download and fixed fee. The final product evolved to an online filing guide. The figures shown throughout the walkthrough are fictional.*

## System architecture

```mermaid
flowchart TD
    A[Trade-specific landing pages] --> B[Pure refund estimator]
    B --> C[Lead capture and resumable case]
    C --> D[Private link or customer dashboard]
    D --> E[Statement upload]
    E --> F[(Private document storage)]
    E --> G[Statement-processing pipeline]
    F --> G
    G --> H[AI extraction and typed reconciliation]
    H --> I[Expense categorisation proposals]
    I --> J[Customer review and confirmations]
    J --> K[Deterministic recomputation]
    K --> L[Return declaration and fixed-fee payment]
    L --> M[Customer filing guide]
    G --> N[(Postgres case and audit records)]
    J --> N
    K --> N
    N --> O[Staff dashboard and review]
```

The Next.js application ran on Cloudflare Workers using OpenNext. Supabase provided Postgres, authentication and private document storage. Anthropic's Claude API handled document extraction and expense categorisation. Stripe supported fixed-fee payment flows, and Twilio and the Meta WhatsApp Cloud API supported customer communication.

### AI that proposes, rules that calculate

The document pipeline was deliberately split into stages with separate responsibilities.

1. **Extract.** The model read statement particulars, balances, transactions and CIS figures into structured schemas.
2. **Reconcile.** Deterministic checks validated document totals, running balances, account coverage and dates. The categorisation interface required typed, verified statement inputs, including reconciled card statements and bank statements with endpoint reconciliation or independently verified running balances. These types made the preconditions explicit at compile time.
3. **Propose.** Categorisation suggested expense groups and flags for uncertain transactions. Duplicate transactions, credit-card settlements and out-of-scope dates required additional rules to prevent incorrect claims.
4. **Confirm.** Customer questions turned the proposals into recorded decisions. Mixed-use purchases, vehicle costs and exceptional entries required explicit evidence or confirmation.
5. **Calculate.** Pure tax recomputation applied versioned rules to accepted figures. The return preparation layer froze the relevant values and declaration for handover.

This boundary allowed us to use AI for interpretation while retaining repeatable financial calculations, audit trails and human control. The calculation engine and rules could be tested independently of external services or model responses.

### Security and operational controls

Financial records required considerable attention to privacy and access control. The application implemented private storage, server-side ownership checks, encrypted personal fields, purpose-specific consent, opt-out handling and append-only records for relevant decisions and processing history. Privileged database access stayed on the server. Customer MFA was built behind feature flags and remained disabled in production.

Separate gates controlled statement parsing and expense categorisation, reflecting their distinct data-processing purposes. An internal dashboard supported document review, lead progress, payments, consent history, messaging and audit events. Retention and erasure workflows were still incomplete when Quibo closed.

![Staff-facing document records for a fictional staging case, with reconciliation statuses](docs/case-study/admin-documents.png)

*The staff dashboard grouped document types by case and surfaced processing status. The records shown here are synthetic staging data.*

## Engineering decisions

| Decision | Rationale |
| --- | --- |
| Shared estimator across trades | A single tax engine kept rules consistent while marketing pages could use trade-specific content and expense assumptions. |
| One-question front door | Monthly take-home pay was a familiar starting point. The estimate could precede the request for contact details. |
| Document-first filing figures | Initial trade averages supported estimates. Final figures relied on evidence and customer decisions. |
| Typed reconciliation and append-only evidence | Financial invariants were encoded in application types, database constraints and history, making accidental bypasses easier to detect. |
| Resumable document journey | Collecting a year's records takes time, so customers could stop, return and see which evidence was still needed. |
| Fixed-fee pricing | The price and payment timing evolved across campaigns. A fixed fee made the cost explicit and independent of refund size. |
| Customer-filed handover | The service boundary shaped the return guide, declaration and payment flow. The customer reviewed and filed the return. |
| Independent feature gates | New integrations and tax rules could be tested or reviewed before activation. Open banking was explored and remained unlaunched. |

## Technology stack

| Layer | Technologies |
| --- | --- |
| Application | Next.js 16 App Router, React 19, strict TypeScript |
| Interface | Tailwind CSS v4, shadcn/ui (Base UI) |
| Infrastructure | Cloudflare Workers, OpenNext, Supabase |
| AI | Anthropic Claude, structured extraction, deterministic validation |
| Payments and messaging | Stripe, Twilio, Meta WhatsApp Cloud API |
| Quality | Vitest, Playwright, Biome, TypeScript, GitHub Actions |

The test suite covered pure calculations, statement and transaction parsing, reconciliation, expense decisions, routes and database contracts. Synthetic statement specimens and a versioned AI evaluation corpus supported repeatable regression checks. Staging and production deployments were separated, with feature flags controlling integration rollout.

## Explore the code

| Area | Source |
| --- | --- |
| Refund estimator and tax rates | [`lib/engine/`](lib/engine/), [`config/tax-rates.ts`](config/tax-rates.ts) |
| Trade and location pages | [`app/[slug]/`](app/%5Bslug%5D/), [`config/trades.ts`](config/trades.ts) |
| Shared customer journey | [`components/case-journey/`](components/case-journey/), [`app/dashboard/`](app/dashboard/), [`app/upload/`](app/upload/) |
| Statement extraction and orchestration | [`lib/statement-parse/`](lib/statement-parse/), [`lib/pipeline/`](lib/pipeline/) |
| Expense proposals and review | [`lib/expense-categorize/`](lib/expense-categorize/), [`lib/expense-form/`](lib/expense-form/) |
| Return recomputation and handover | [`lib/recompute/`](lib/recompute/), [`lib/filing/`](lib/filing/) |
| Administration and data model | [`app/admin/`](app/admin/), [`supabase/migrations/`](supabase/migrations/) |
| Testing | [`test/`](test/), [`e2e/`](e2e/) |

## What happened and what I learnt

Quibo closed on 1 December 2026. The marketing funnel generated interest, but too few people completed the document step for paid acquisition to become viable. The pre-closure application snapshot recorded 111 leads and 10 with uploaded documents. Only one genuine paying customer was identified. Those counts describe the operational snapshot rather than a controlled campaign cohort.

The largest lesson was to validate the difficult handoff before investing heavily in its automation. A contact submission was a weak signal of willingness to share sensitive financial records or complete a tax return.

If I were revisiting the product, I would begin with a small human-assisted pilot, test a secure WhatsApp-first document handoff against the standalone portal, interview people who stopped at the upload step and define a minimum document-submission and paid-conversion rate before expanding the pipeline. I would also reconcile acquisition and product events from the outset so campaign economics could be measured consistently. Trust and upload friction were plausible explanations for the observed drop-off, and the available evidence could not isolate them.

From an engineering perspective, the strongest patterns were separating model output from financial truth, encoding important invariants in types and tests, and making intermediate work visible to customers and staff. Those patterns remain useful for any AI-assisted product operating on sensitive records.

## Historical development

Use the Node.js version pinned in [`.nvmrc`](.nvmrc) to explore the core logic and tests locally with synthetic data using `npm ci`, `npm test` and `npm run typecheck`. Historical integrations require their own authorised infrastructure and credentials. The tax rules, deployment configuration and integration code are engineering material from the project's lifetime. Some historical test contact details have been replaced with fictional placeholders for archival.

## Status and licence

Quibo is a completed, discontinued project. Contributions, issue reports and feature requests are closed.

Copyright © Move37. All rights reserved. The source is made available for inspection as a case study. Reuse and redistribution require permission, subject to applicable third-party licences. See [Third-party notices](THIRD-PARTY-NOTICES.md).
