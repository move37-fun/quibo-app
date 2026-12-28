# The self-filing engine — what we actually have

**Purpose:** one written, checkable answer to *"what have we actually got?"* — a question
that has now arrived from Rich (can Andrei run an accountants' version?), from Plaid
(what are you, exactly?) and from Aaron (what am I signing off?) in three different
shapes. Written once, properly, rather than reassembled each time it is asked.

**Audience:** someone deciding whether to *use*, *fund* or *reuse* this — not someone
about to edit it. Development guidance stays in [CLAUDE.md](../CLAUDE.md); this file is
deliberately not that.

**Verified 21 Aug 2026** against commit `6f3b2c2` (`develop`), by reading the flag
constants in [config/](../config/), the **production** block of
[wrangler.jsonc](../wrangler.jsonc) (lines 65–226 — the `preview` block below it is
staging), and read-only SQL against quibo-live (`symmsokstcriudmhjdna`). Row counts drift
the moment anyone uses the product: **re-count rather than trusting this file**, the same
rule [docs/production-rehearsal.md](production-rehearsal.md) and
[docs/stripe-go-live.md](stripe-go-live.md) §8 both carry.

A condensed version of §§1–8 went to Andrei Podaru and Douglas Henrique Gouveia (cc Rich)
by email on 21 Aug 2026, answering Rich's question of 10 Aug about whether the wider
self-assessment product should move to them.

---

## 1. What it is, in one paragraph

A CIS subcontractor answers a handful of questions, we produce their real Self Assessment
return, and **they** file it. Quibo is software, not an agent: we never file on anyone's
behalf, never hold an HMRC agent authorisation, and never sign anything. That single
constraint has shaped every decision in this document, and it is the thing most worth
protecting — it is what keeps us out of agent authorisation, KYC/AML supervision and the
professional-indemnity obligations that come with them.

---

## 2. Live in production today

| Surface | State | Gate |
| --- | --- | --- |
| Calculator + trade/town pages, real figures | live | `RATES_SIGNED_OFF` ([config/trade-rates.ts](../config/trade-rates.ts)) |
| Document intake (CIS docs, bank statements) | live | — |
| Prepared return → **print-ready SA100 + SA103S**, 11 pages | live | `PAPER_POST_FLOW_ENABLED` ([config/paper-post.ts](../config/paper-post.ts)) |
| Prepared return → **box-by-box online handover** | live | same flag, no second gate ([lib/filing/online-handover.ts](../lib/filing/online-handover.ts)) |
| Customer dashboard, questions runner, recompute | live | `CUSTOMER_DASHBOARD_ENABLED` ([config/customer-dashboard.ts](../config/customer-dashboard.ts)) |
| Automatic second check before authorisation | live | `SECOND_CHECK_SIGNED_OFF` ([config/second-check.ts](../config/second-check.ts)) |
| Billing — £10 launch cohort, £49/£99 bands after | live | `BILLING_ENABLED` ([config/billing.ts](../config/billing.ts)) |
| Admin dashboard (staff only) | live | `ADMIN_DASHBOARD_ENABLED` ([config/admin.ts](../config/admin.ts)) |

### The two filing routes, and why the second one matters

Both are reshaped from the **same** `prepareSa103sReturn` call — no figure is recomputed
for either, so they cannot disagree:

- **Paper.** The official SA100 + SA103S filled in, 11 pages, printed, signed and posted
  by the customer. Deadline **31 October**.
- **Online handover.** Every box and its figure, listed for the customer to type into
  their own HMRC account. Deadline **31 January**.

The second route is strategically larger than it looks. The October cliff exists *only*
because paper exists. A customer filing online themselves puts us on the January
deadline, which opens the whole Nov–Jan Self Assessment season **without** building an
HMRC integration first. Both deadlines are config, not prose
(`SA_PAPER_FILING_DEADLINE` / `SA_ONLINE_FILING_DEADLINE` in
[config/hmrc-boxes.ts](../config/hmrc-boxes.ts)), and must be bumped with the form year.

The handover deliberately sends **no identity or bank detail to the browser**:
`onlineHandoverFrom` builds a PII allow-list field by field, because the underlying
`PreparedReturn` carries name, UTR, NI number, date of birth, address and bank details.

### The second check

Runs before anyone can authorise. **Deterministic rules only, no model** — whether a
claim is over-claimed is a regulated judgement, not something to hand a language model.
Thresholds are Aaron's, not ours:

| Rule | Threshold | Note |
| --- | --- | --- |
| Total expenses vs turnover | **30%** | he halved the 60% he was offered |
| Any single claim | **£5,000** | |
| Materials claimed vs CIS statements | **any shortfall at all** | he declined to name a tolerance |

A flag **asks** rather than blocks: `POST /api/dashboard/authorise` 409s once, then
accepts an acknowledged-codes set that it re-validates server-side against the flags it
recomputes on that request.

---

## 3. Proof that the money path works: the production rehearsal

Walked on production on **21 Aug 2026** against a fresh signup, following
[docs/production-rehearsal.md](production-rehearsal.md): signed up, saved a card,
answered the questions, authorised, and was charged **£10, succeeded**.

That is the **first charge the product has ever taken**, and it was mine
(`…test-account@example.com`). It proves the rail end to end. It proves nothing about the
market.

Live row counts at the time of writing:

| Table | Rows | Reading |
| --- | --- | --- |
| `leads` | 33 | 28 `first-20-free`, 3 `internal`, 1 `first-20`, 1 pre-adoption NULL |
| `payments` | **1** | the £10 rehearsal charge |
| `return_authorizations` | **1** | the same rehearsal |
| `return_declarations` | 3 | the paper-post gate has been crossed three times |
| `cis_documents` | 47 | from the July Meta cohort |
| `bank_statement_uploads` | **0** | see §5 |
| `parsed_statements` | **0** | see §5 |
| `categorize_proposals` | **0** | see §5 |

---

## 4. The limits — where it refuses rather than guessing

The engine is built to **decline** rather than produce a confident wrong number. A wrong
figure here is not a rendering bug; it is a wrong tax return that looks perfectly filled
in. Each of these is a refusal, never a best-effort answer:

| Limit | Value | Why it refuses |
| --- | --- | --- |
| Tax year | **2025/26 only** | the interface offers four years back because that is the pitch, but only one year's figures are accountant-signed-off |
| Turnover | **under £90,000** | above it HMRC wants the SA103F long form, which we do not produce — and box 9 physically holds five digits |
| Region | **England, Wales, NI** | Scotland's bands are devolved and nobody has vouched for our table, so Scottish customers are turned away rather than estimated at |
| Submission | **nothing goes to HMRC electronically** | by design — this is what keeps us software rather than an agent |

The four-years-back gap is the commercially significant one: "claim four years back" is
most of the tax-back pitch, and today we can only serve one of those years.

---

## 5. The honest gap: the AI half has never run on real data

Reading a bank or CIS statement into figures
([lib/statement-parse/](../lib/statement-parse/)) and sorting expenses into categories
([lib/expense-categorise/](../lib/expense-categorise/)) are **built, tested, and switched
on in production** (`AI_PARSE_ENABLED`, `EXPENSE_CATEGORISE_ENABLED`, both set in the
production and preview blocks of [wrangler.jsonc](../wrangler.jsonc)). Both are
admin-triggered; nothing fires on its own.

**They have run zero times on real customer data.** Zero statements uploaded, zero
parses, zero proposals on quibo-live — see the table in §3. The Anthropic key is proven
non-empty in both environments, but proven *non-empty* is not proven *valid*: the first
real parse is still the first genuine exercise of it.

So: the plumbing is proven, the accuracy against real, messy documents is not. Nobody's
client should go through this path until that has happened at least once.

Two invariants hold the pipeline together regardless, and both are compile-time or
type-level rather than conventions: an unreconciled statement **cannot** reach
categorisation (the `Reconciled<T>` brand makes it a compile error), and categorisation
emits `Proposal` values and **never** a claim — only the customer-facing questions step
mints a `Confirmed`, which is what stops an AI-suggested category landing on a return
unconfirmed.

---

## 6. Built but off, and not built

**Built, switched off:** the bank feed (Plaid primary, TrueLayer fallback;
`BANK_FEED_ENABLED` is `false` in code and stays false until the provider confirms the
data-recipient model in writing), and the SA110 tax-calculation pages
(`SA110_BOXES_SIGNED_OFF` false, which is why the output is 11 pages and not 13).

**Not built:** earlier tax years (2022/23–2024/25); any export or handoff to Aaron;
electronic submission to HMRC; the referral scheme; and the consent-withdrawal and
erasure mechanisms the privacy page promises — for erasure,
[lib/privacy/erasure-map.ts](../lib/privacy/erasure-map.ts) is a tested *declaration* of
what would have to happen, and deletes nothing.

---

## 7. Timeframe

Dates are working estimates, not commitments, and the first item gates the rest.

| When | What | Depends on |
| --- | --- | --- |
| To end Aug 2026 | First real statements through parse + categorise — the accuracy proof in §5 | nothing; this is mine to do |
| Early–mid Sep 2026 | Earlier tax years (2022/23–2024/25): HMRC's published rates, Aaron's sign-off, the older form layouts. ~2 weeks of build once he turns it round | **Aaron** |
| Sep 2026 | The non-CIS version — the same engine with the CIS part switched off, for any sole trader. Days, not weeks | the two rows above |
| Not planned | Us submitting to HMRC directly: 4–6 weeks plus HMRC recognition and the fraud-prevention requirements | a decision to buy it in as a project |

On that last row: [hmrc-sandbox-test/](../hmrc-sandbox-test/) probes the HMRC sandbox and
is **not** wired into the app. Its `lib/fraud-headers.ts` must never be lifted into
production unchanged — fraud-prevention headers are a legal requirement whose
authenticity HMRC audits, and a CLI cannot honestly produce most of them.

---

## 8. Could an accountants' version reuse this?

**The engine is reusable. The product is not.** Those are different answers and the
second one is the one that decides it.

**Reusable — pure, tested, no framework and no network:**

| Component | What it does |
| --- | --- |
| [lib/engine/](../lib/engine/) | the refund calculation; no hard-coded tax figures, everything from config |
| [config/hmrc-boxes.ts](../config/hmrc-boxes.ts) | the SA103S box map and arithmetic |
| [lib/filing/](../lib/filing/) | SA100/SA103S PDF generation, and the online box handover |
| [lib/recompute/](../lib/recompute/) | claims + answers → boxes, deterministic, no clock, no network |
| [config/capital-allowances.ts](../config/capital-allowances.ts) | one predicate returning rate *and* box together, so they cannot disagree |
| [lib/recompute/second-check.ts](../lib/recompute/second-check.ts) | the over-claim rules |
| [lib/statement-parse/](../lib/statement-parse/), [lib/expense-categorise/](../lib/expense-categorise/) | the AI steps — with §5's caveat |

**Not worth carrying over:** the CIS deduction logic, the trade and town marketing pages,
the cohort and pricing model, and the subbie-facing question wording throughout.

**The blocker is not technical.** Everything here assumes *the taxpayer is the filer*. An
accountant is an **agent** — they file on the client's behalf, which brings HMRC agent
authorisation, KYC and anti-money-laundering supervision, and professional indemnity
cover. That flips the compliance model entirely while changing none of the arithmetic. An
accountants' product should take the libraries, not the application.

**Second thing to price in:** every regulated figure sits behind a sign-off gate that
defaults closed, because a named accountant vouched for it. Whoever runs a derived
product needs their own sign-off chain, or ours — and today that chain covers exactly one
tax year.

---

## 9. How to re-verify any claim here

- **Flag states:** read the constant in [config/](../config/) *and* the `production`
  block of [wrangler.jsonc](../wrangler.jsonc) — an env-driven flag is off in code by
  design and says nothing about the deployed environment.
- **What is actually live:** probe the deployed Worker, per
  [docs/production-rehearsal.md](production-rehearsal.md) §2. A **404** on a route means
  the flag is off; a 400 or 401 means it is on and doing its job. Reading
  `wrangler.jsonc` is not the same evidence.
- **Row counts:** read-only SQL against quibo-live. They drift; recount.
