---
paths:
  - "components/bank-statements/**"
  - "components/cis-documents/**"
  - "components/declaration/**"
  - "lib/bank-statements/**"
  - "lib/statement-parse/**"
  - "lib/cis-documents/**"
  - "lib/declarations/**"
  - "app/upload/**"
  - "app/api/cis-documents/**"
  # The admin-side mint of the same token — this file is the deep reference for its lifecycle.
  - "app/api/admin/cis-documents/**"
  - "app/api/bank-statements/**"
  - "app/api/return-declaration/**"
  - "config/uploads.ts"
  - "config/declaration.ts"
  # Downstream pipeline stages whose detail moved here from CLAUDE.md on 7 Sep 2026.
  - "lib/expense-categorise/**"
  - "lib/live-questions/**"
  - "lib/recompute/**"
  - "lib/anthropic/**"
  - "config/ai-parse.ts"
  - "config/auto-pipeline.ts"
  - "config/expense-categorise.ts"
  - "config/expense-categories.ts"
  - "config/capital-allowances.ts"
  - "config/disposal.ts"
  - "config/second-check.ts"
  - "app/api/dashboard/**"
  - "app/api/admin/bank-statements/**"
---

# Document Intake

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

Beyond lead capture, two upload paths let a subcontractor hand over source documents, and they store **files + metadata only** at the point of upload. Parsing and categorisation are separate, flag-gated steps downstream of that upload (see the pipeline table in [CLAUDE.md](../../CLAUDE.md) and the two sections below) — neither feeds back into the calculator estimate, which is computed in one pass before any document is read. Files go to **private** Supabase Storage buckets (signed URLs only); the backing tables have RLS enabled with no policies, so they're reachable only through the service-role client on the server.

- **Bank-statement upload** — **THREE doors, one store** (corrected 2026-09-04: this used
  to say two and enumerate only the first two below, which was stale the moment the
  dashboard door shipped), because the ownership proof differs across doors and none can
  satisfy another's check. [components/bank-statements/StatementUploadForm.tsx](../../components/bank-statements/StatementUploadForm.tsx) serves the first two, taking a **discriminated `ownership` prop** rather than two optional ids, and deriving its endpoint from the same value so proof and door cannot drift apart.
  - **Session door** — the optional `"upload"` step inside [components/Calculator.tsx](../../components/Calculator.tsx), after lead capture and before the done screen; the user can skip it. POSTs (leadId, sessionId, period, files) to [app/api/bank-statements/submit/route.ts](../../app/api/bank-statements/submit/route.ts), which validates the lead+session binding.
  - **Token door** — the bank-statement section on the tokenised `/upload/[token]` page, POSTing (token, period, files) to [app/api/bank-statements/submit-by-token/route.ts](../../app/api/bank-statements/submit-by-token/route.ts). **The body carries no lead id and must never be given one**: the token resolves to a lead server-side via `CisDocumentStore.findLeadForUnexpiredToken`, so this door discloses strictly less than the session one, whose client already holds its leadId.
  - **Dashboard door** — `POST /api/dashboard/bank-statements/submit`, the signed-in
    customer's own door for a returning subbie who has neither an anonymous calculator
    session nor a staff-minted link. Its ownership proof is `findAdoptableCases(profile.email)`
    — the session's own verified email, re-checked server-side against the request body's
    `leadId` before anything is stored, exactly as `POST /api/dashboard/answers` does. It is
    the **strongest** of the three proofs (a verified, signed-in identity, not a bearer token
    or an anonymous session id), gated behind `CUSTOMER_DASHBOARD_ENABLED`.
  - All three write a batch to `bank_statement_uploads` through the **same private `writeBatch`** in [lib/bank-statements/store.ts](../../lib/bank-statements/store.ts) — the proof differs, what gets written must not. Bucket: `bank-statements`. **`session_id` NULL marks either the token or the dashboard door**, not missing data; never add NOT NULL (see [20260812140000](../../supabase/migrations/20260812140000_bank_statement_uploads_token_door.sql)).
  - **Why the token door exists — reach, not strength.** On live, 28 of 31 leads are Meta/cohort imports with no `session_id`, so the session door rejected ~90% of the real customer base **in the store**, not merely in the UI, and the table held **zero rows**. It reuses the CIS flow's existing link rather than minting a parallel one because 46 of 47 minted links expired unused: a second web journey for this cohort would multiply the drop-off rather than fix the gap.
- **CIS-document upload** — a **standalone tokenised page** at [app/upload/[token]/page.tsx](../../app/upload/%5Btoken%5D/page.tsx). Links are minted two ways, both calling the same `createUploadLink()`: normally from the **admin lead detail page** (the CIS documents card → `POST /api/admin/cis-documents/link`, session-gated and audited `upload_link_generated`, fail-closed — see CLAUDE.md's *Upload links* bullet), or by an ops caller via `POST /api/cis-documents/link` (Bearer-gated by `CIS_OPS_TOKEN`), which stays as the break-glass path for when the dashboard is dark. The page resolves the token (`valid` / `expired` / `used` / `not_found`) and, when valid, renders [components/cis-documents/CisUploadForm.tsx](../../components/cis-documents/CisUploadForm.tsx). Submitting posts files + UTR/NI + consent to `POST /api/cis-documents/submit`, which encrypts the PII (`pgp_sym_encrypt`) and atomically claims the token (single-use, TTL from [config/uploads.ts](../../config/uploads.ts)) in the `cis_documents` table via [lib/cis-documents/store.ts](../../lib/cis-documents/store.ts). Bucket: `cis-statements`.

  **The page carries a SECOND, independent submission — bank statements (above).** It renders for `valid` **and** `used`, and not for `expired`, which is the one asymmetry worth understanding: **single-use is a property of the CIS submission, not of the link**. The CIS half carries UTR/NI/DOB and is claimed atomically; bank statements are explicitly repeatable (one batch per account, many rows per lead), so burning the token on the CIS half would shut a door the subbie was told they could come back through, with no way for them to know a fresh link was needed. `findLeadForUnexpiredToken` therefore consults `token_expires_at` and deliberately **not** `submitted_at` — expiry is what bounds the repeatable half, and it closes both. **This widens what a leaked link grants**, which is why the `upload_link_generated` audit action's comment records the wider scope.
- **Return-declaration gate** — [components/declaration/DeclarationGate.tsx](../../components/declaration/DeclarationGate.tsx) (four fixed confirmations from [config/declaration.ts](../../config/declaration.ts)) and its endpoint `POST /api/return-declaration` (writes `return_declarations` via [lib/declarations/store.ts](../../lib/declarations/store.ts)) are **mounted in two flows and recording real declarations**. This entry used to say the opposite — "merged but not mounted: nothing in the app imports the component" — and that had stopped being true: it is imported and rendered at [Calculator.tsx:517](../../components/Calculator.tsx) (the `"declaration"` step, behind `PAPER_POST_FLOW_ENABLED`, which is set in **both** staging and production since Aaron's 24 Jul 2026 sign-off) and at [CisUploadForm.tsx:227](../../components/cis-documents/CisUploadForm.tsx) (the tokenised CIS upload page). The stale claim was not harmless: it says no evidence exists for a compliance gate Aaron required, which is exactly backwards, and it contradicted the comment in [PrepareReturnForm.tsx](../../components/file-help/PrepareReturnForm.tsx) that the whole hard-coded-`true` declaration payload depends on — "the calculator only reaches this form via DeclarationGate's `onConfirmed`". Both could not be true. The endpoint requires **all four** confirmations to be true, and the calculator's step is the ONLY route to `prepare_return` — `clampStep` never restores that step, so a resumed session is asked again.

## Statement parsing — wired behind AI_PARSE_ENABLED

[lib/statement-parse/](../../lib/statement-parse/) turns a statement into structured data and then independently proves the transcription is arithmetically complete. The library itself stays **pure** — no network, no secrets, no `server-only`. The transport lives outside it in [lib/anthropic/](../../lib/anthropic/), reached through **two** admin routes — `POST /api/admin/bank-statements/[batchId]/parse` for bank statements and `POST /api/admin/cis-documents/[documentId]/parse` for CIS statements — both gated by the same `AI_PARSE_ENABLED` ([config/ai-parse.ts](../../config/ai-parse.ts)), which is unset (off) by default but is now set in both staging and production. Both routes are admin-triggered only, with no automatic trigger on upload — that is separate, unbuilt work (see the design spec's §3/§7). Parsed output lands in `parsed_statements` for bank statements and `parsed_cis_statements` for CIS statements. A parsed figure now reaches exactly ONE customer surface: `/dashboard/questions` renders each transaction's amount and narrative alongside its category question ([components/dashboard/QuestionRunner.tsx](../../components/dashboard/QuestionRunner.tsx), [components/dashboard/GroupLines.tsx](../../components/dashboard/GroupLines.tsx)) — deliberately, since Aaron's sign-off on per-merchant-group confirmation (below) is conditional on the subbie being able to see the individual payments behind a group before answering for it. That is showing the subbie their own transcribed data to check, not stating a return figure — the distinction the `Proposal`/`Confirmed` brand exists to hold open.

**The parse routes now have a UI trigger.** `components/admin/StatementParseRunner.tsx`
sits in the Bank statements card on `/admin/leads/[id]` and drives
`POST /api/admin/bank-statements/[batchId]/parse` **one file at a time** (never
concurrently — twelve sequential Opus calls exceed Cloudflare's ~100s origin timeout),
then calls `.../chain` once for the batch verdict. It renders only while
`AI_PARSE_ENABLED` is set, matching the routes' own 404.

Per-file state comes from `parsed_statements` on page load via
`summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](../../lib/bank-statements/parsed-status.ts)) —
the single definition of "what state is this file in", shared by the chain route, the lead
page and the parse route's guard so the three cannot drift. It **re-derives**
reconciliation rather than trusting the stored `outcome` column, because the
`Reconciled<T>` brand does not survive jsonb.

Because state is durable, a run **resumes** rather than restarts: the button walks only
outstanding files (unparsed or failed), and the route **refuses** an already-reconciled
file with `409 already_reconciled` unless the body carries `force: true` — which the UI
sends only behind a confirm naming the cost. The guard is in the route, not just the UI,
because curl still works and two tabs are two callers.

**AUTOMATIC runs are now locked against each other. THE ADMIN RACE IS UNCHANGED, and
CIS statement parsing is still unwired.** `bank_statement_pipeline_steps` has a partial
unique index on `(batch_id, step, file_index) WHERE outcome = 'claimed'` (migration
[20260903120001](../../supabase/migrations/20260903120001_bank_statement_pipeline_steps.sql)),
claimed by INSERT before any transmission runs, so a conflicting claim means another
runner already holds that step rather than something having gone wrong. It is scoped to
LIVE claims deliberately — a plain, non-partial unique constraint would make each step
claimable exactly once per batch lifetime, which would break the very re-sends this
section already documents (a failed file re-parsed, a reconciled one re-run under
`force: true`).

⚠️ **Be precise about what that covers, because an earlier version of this paragraph
was not.** It said the index made the existing read-then-decide 409s
(`already_reconciled`, `already_categorised`) "race-safe". **It does not.**
`claimPipelineStep` has exactly ONE non-test caller,
[lib/bank-statements/pipeline-runner.ts](../../lib/bank-statements/pipeline-runner.ts)'s
`advancePipeline`; the admin parse and categorise routes call `runParseFile` /
`runCategorise` **directly and take no lease**. So:

- **What IS true:** two hops of the self-invoking automatic chain can never both
  transmit the same file, and the ceilings counted off those claim rows bound the spend.
- **What is NOT true:** the pre-existing race between two admin tabs is closed (it is
  not — both can still pass a 409 guard and both transmit, exactly as before this
  branch), or that an admin clicking parse during an automatic run is excluded (it is
  not). Those 409s remain good error messages on their own terms, and nothing more.
  `runCategorise`'s own "KNOWN LIMIT" comment says so and is the statement to trust.

That gap is deliberate rather than overlooked: the admin click is the human fallback the
whole automatic design leans on, and making it claim a lease would change that fallback.
The design doc claimed the stronger property in §5 and records the correction in §13.

The lock also has an expiry (`PIPELINE_LEASE_TTL_MS`, ten minutes), so a crashed runner
cannot hold a step forever against a **later automatic attempt** at it — not against the
admin fallback, which was never lease-gated. **What is still not built: automatic
retry.** A dropped or failed automatic step ends that run — an admin can pick it up by
hand, but nothing retries it on its own. See [CLAUDE.md](../../CLAUDE.md)'s Document
Intake pipeline table for how this lock is used by the automatic trigger, and the design
doc's §11 for why automatic retry is deferred rather than missed.

⚠️ **This paragraph used to continue "a reconciled batch still feeds no return figure in
practice: `lib/recompute/` now exists, but nothing mounts it, and its turnover input has
to come from the CIS side that is not yet wired." BOTH HALVES ARE FALSE**, and the second
half is false in the dangerous direction, so neither should be repeated:

- **`lib/recompute/` IS mounted.** `app/dashboard/questions/page.tsx` renders
  `AuthorisationFlow` once `buildQuestions` returns empty, and `POST /api/dashboard/authorise`
  recomputes server-side and snapshots the figures into `return_authorisations`.
- **Turnover does NOT come from CIS statements, and must not.** Box 9 and box 38 are the
  customer's own `turnover_declared` answer, read by `recomputeInputFromAnswers` — the only
  producer of `RecomputeInput`. CIS statements cover CIS work ONLY, so deriving turnover from
  them would omit any non-CIS income, understating profit and **overstating the refund**. The
  same warning is stated at length on the answer type in
  [lib/live-questions/types.ts](../../lib/live-questions/types.ts) and in the recompute
  section of this file.

The live consequence is that **CIS parsing is not on the critical path for producing a
return** — it would be corroboration, not a source. Do not let the "still unwired" note above
imply a return figure is blocked on it.

| Module | Responsibility |
| --- | --- |
| [money.ts](../../lib/statement-parse/money.ts) | Exact integer-pence parsing and totalling |
| [protocol.ts](../../lib/statement-parse/protocol.ts) | Shared prompt scaffolding, strict JSON extraction, leak markers |
| [bank-statement.ts](../../lib/statement-parse/bank-statement.ts) | Bank prompt, response validation, balance gate, batch chain |
| [cis-statement.ts](../../lib/statement-parse/cis-statement.ts) | CIS prompt, response validation, deduction gate |
| [types.ts](../../lib/statement-parse/types.ts) | Domain types and the `Reconciled<T>` brand |

**The four decisions that carry the integrity story** — read these before changing anything in that directory:

1. **Exact integer pence, never floats.** The gate is an *equality* check, so float drift decides pass/fail rather than merely blurring a figure. This is what makes **zero tolerance** affordable: with floats you are forced into an epsilon, and an epsilon is exactly what lets a small genuinely-missing transaction through. Amounts therefore cross the wire as JSON **strings** — a JSON number is IEEE-754 the instant `JSON.parse` touches it.
2. **The model is never told the reconciliation rule.** A model that knows `opening + credits − debits = closing` will *satisfy* it, inventing the line that closes the gap, and the result arrives looking like success. `RECONCILIATION_LEAK_MARKERS` in protocol.ts plus a test per document type enforce this.
3. **Forbidding invention requires providing an alternative action** — hence `unreadable[]`. "Be complete" and "don't guess" are contradictory without an escape hatch, and completeness wins. A declared gap fails the gate *even when the arithmetic balances*, because that means the model silently absorbed it.
4. **The document's own columns, not a signed amount.** Separate `moneyIn`/`moneyOut`, mirroring the printed statement — see the sign warning on `BankTransaction` in [lib/bank-feed/types.ts](../../lib/bank-feed/types.ts).

**Three gates.** A bank statement reconciles on its running balance (tolerance zero). A **batch** additionally chains: each statement's closing balance must be the next one's opening balance, *and* the periods must join up — the two are complementary, because a missing month whose transactions net to zero leaves the balances matching and only the dates reveal it. A CIS statement has no running balance, so it checks the two identities printed on its face: `liable === gross − materials` (exact) and `deducted === liable × rate` (±1p for contractors' rounding conventions). The CIS gate is a **misread detector, not a recomputation** — the contractor's printed figure is what they reported to HMRC and is never overwritten.

An unreconciled statement cannot reach a downstream step: `reconcile*()` is the only thing that can mint a `Reconciled<T>`, so passing raw parse output to a function that demands one is a **compile error**.

CIS parsing deliberately extracts **no identity fields** — no subcontractor UTR, NI, name or address. We already hold UTR/NI as pgcrypto ciphertext from the upload form, and every field named in a prompt is a field sent to a third-party model (UK GDPR Art. 5(1)(c)).

> ⛔ **The DPA is in place; both the bank-statement and categorisation transports are wired.** Anthropic's DPA is
> incorporated by reference into the Commercial Terms and carries the EU SCCs plus the UK IDTA —
> evidence and the recurring sub-processor check live in [docs/anthropic-dpa.md](../../docs/anthropic-dpa.md).
> Anthropic is listed in [config/subprocessors.ts](../../config/subprocessors.ts) as **`active`** —
> [test/subprocessors-gate.test.ts](../../test/subprocessors-gate.test.ts) enforces that it stays in
> sync with whatever transport exists. Optional but recommended first: zero data retention (see the doc; note a
> ZDR org must parse with an Opus- or Sonnet-tier model, as Fable 5 requires 30-day retention).
> This applies equally to categorisation below — it is the same one-model-vendor posture, not a
> second thing to track.

## Expense categorisation — wired behind EXPENSE_CATEGORISE_ENABLED

[lib/expense-categorise/](../../lib/expense-categorise/) proposes an HMRC trade-expense category for each merchant a subcontractor paid, from the money-out lines of a reconciled bank statement. The library itself keeps the same posture as statement parsing: **pure**, no network, no secrets. Unlike when this heading said UNWIRED, it is no longer unimported — the transport lives in [lib/anthropic/categorise-groups.ts](../../lib/anthropic/categorise-groups.ts), reached through the admin route `POST /api/admin/bank-statements/[batchId]/categorise`, gated by `EXPENSE_CATEGORISE_ENABLED` ([config/expense-categorise.ts](../../config/expense-categorise.ts)), which is unset (off) by default and deliberately separate from `AI_PARSE_ENABLED` — enabling parse must never silently enable this second, distinct disclosure. Proposals land in the append-only `categorise_proposals` table via [lib/bank-statements/proposal-store.ts](../../lib/bank-statements/proposal-store.ts). Two things hold unchanged from when this library sent nothing anywhere: `Reconciled<T>` still makes an unreconciled statement a compile error before it can reach `groupMoneyOut`, and `Proposal` is still never a claim — only the live-questions step (below) can mint a `Confirmed`.

### The route's wiring — five things worth knowing before running it

- **Two gates, only one of them currently closed.** `EXPENSE_CATEGORISE_ENABLED` gates the transport and `EXPENSE_TAXONOMY_SIGNED_OFF` gates the taxonomy it proposes against; either false 404s the route, and neither substitutes for the other — one says "we are permitted to transmit", the other says "the categories we'd transmit against are sound". `EXPENSE_TAXONOMY_SIGNED_OFF` has been `true` since 5 Aug 2026, so in practice `EXPENSE_CATEGORISE_ENABLED` — unset (off) by default — is the gate actually holding this route closed.
- **Audit BEFORE transmission, fail-closed.** Same posture as the parse route: the transmission is the disclosure and cannot be recalled, so `logAdminAction` is called and checked *before* `sendGroupsForCategorise` runs — a failed audit write returns `503 audit_unavailable` and nothing is sent. The narrower "already categorised, no `force`" refusal at step 9 is the opposite deliberately: that audit write is best-effort, because a refusal discloses nothing and withholding it would protect nothing.
- **The whole batch or nothing, and "whole" means CHAINED as well as complete.** Every file the batch holds must be `reconciled` (re-derived via `summariseParsedFiles`, never trusted off a stored `outcome`) or the route 409s `batch_incomplete`. That alone is NOT "not a partial year" — an earlier version of this bullet claimed it was, and a batch with a hole is exactly a partial year that passed it. So the verdict comes from `assessBatchForGrouping` ([lib/bank-statements/parsed-status.ts](../../lib/bank-statements/parsed-status.ts)), which additionally runs `reconcileBankBatch`: April–June plus August–March passes every individual file's gate while understating a year (**under-claim**), and the same statement under two filenames reconciles twice while `groupMoneyOut` has no dedup (**over-claim**). Both are `409 batch_unchained`. A **lone** statement whose period dates could not be read is refused too — nothing then proves it covers the year — but under its own code, `409 batch_period_unreadable`, because with one statement there is no pair that could fail to join and "these statements don't join up" sent operators hunting a month that was never missing. The verdict carries that distinction as `{ kind: "unchained", reason }`; `period_unreadable` is deliberately limited to a batch of ONE, since with two or more an unreadable period also means an adjacent pair went unchecked, which is the missing-month case again. That one function is shared by all three surfaces that ask the question — this route, `loadCaseProposals` for the customer read, and `categoriseDisabledReason` for the button — rather than re-implemented, for the same reason `summariseParsedFiles` is shared: what a second copy would drift about is whether a customer's spend figures are complete.
- **A SUPERSEDED batch is refused (`409 batch_superseded`).** `loadCaseProposals` takes the newest batch only, so categorising an older one is an irreversible, audited, chargeable disclosure of every merchant narrative for proposals no screen will ever read — the admin sees a success report while the customer's dashboard says "we're still reading your statements", and that spend is then never asked about. The route compares the batch id against `listBatchIdsForLead(leadId)[0]`; a `null` read there is `503 batches_read_failed`, never a guess in either direction. The refusal is in the route, not only in the disabled button, because curl works and a stale tab is a second caller.
- **A lead with no tax year is REFUSED, not defaulted.** A subbie can claim four years back with no year ever shown on screen, so guessing one would be an invisible misattribution on every proposal row the batch produces. The route returns `409 lead_missing_tax_year` rather than stalling. **The gap that used to make this reachable is closed at the source**: `leads.tax_year` is NOT NULL and mandatory at capture since [20260812120000](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql), and the historical cohort/Meta-import rows (the plausible First-20 case this warned about) were backfilled. Keep the refusal anyway and don't read it as dead code — the year arrives here via `fetchById`'s untyped `Record<string, unknown>` with nothing in between re-checking it, and a batch whose `leadId` is null still has no year to read, taking the same 409.

| Module | Responsibility |
| --- | --- |
| [types.ts](../../lib/expense-categorise/types.ts) | Domain types; the `Proposal`/`Confirmed` brands |
| [merchant.ts](../../lib/expense-categorise/merchant.ts) | `normaliseNarrative` + `groupMoneyOut` — deterministic, model-free grouping |
| [protocol.ts](../../lib/expense-categorise/protocol.ts) | Prompt contract (the cacheable-prefix/variable-batch split), leak markers, response JSON schema |
| [categorise.ts](../../lib/expense-categorise/categorise.ts) | Response validation, deny-list enforcement, proposal assembly |

**Three stages.** `groupMoneyOut` takes `Reconciled<ParsedBankStatement>[]` — so an unreconciled statement cannot reach this library, a compile error rather than a convention — and deterministically buckets every money-out line by normalised merchant key, largest spend first; no model involved. `buildCategorisePrompt`/`renderGroupsForPrompt` then ask a model which of the nine `config/expense-categories.ts` kinds each merchant represents, sending only the merchant key, one example narrative and a transaction count — never an amount, and never Aaron's allowability wording (that lives in each category's `rule` field, explicitly kept out of the prompt; the model sees only `hint`). `categoriseGroups` validates the response and applies `NEVER_ALLOWABLE` **before** honouring the model's answer, so no confidence level can talk spend past the deny list.

**A fourth outcome: `personal`.** The classifier can say a merchant is private or
household spending, which is neither a category nor an admission that it could not
tell. It exists because the first real run (14 Aug 2026) returned `NETFLIX.COM DD`
and `PUREGYM LEEDS CITY` as `other` — an allowable category — with reasons arguing
the opposite: the model knew what they were and had nowhere to put them, since
`unknown` means "I cannot tell what this sells" and every other option is a kind of
business cost. `personal` is deliberately **not** an `ExpenseCategoryId`, so
`expenseCategoryById` cannot resolve it and it cannot be filed into box 20. It is a
proposal to EXCLUDE that the customer confirms (the `personal_spend` question,
which defaults to leaving the spend out), never a ruling — contrast
`never_allowable`, which is Aaron's signed-off deny list, is stated rather than
asked, and still runs first. A `low`-confidence personal call degrades to
`unplaceable` so the model's weakest judgements are asked about properly.

**`Proposal`, never a claim.** Mirrors `Reconciled<T>`: `asProposal` is the only function that can produce a `Proposal`, and `Confirmed` — a proposal the customer has approved — is declared in `types.ts` but **unconstructible in this library**; nothing here returns one. Only the live-questions step (below) owns that constructor. That is what makes "no AI-suggested category reaches a return unconfirmed" a compile-time guarantee rather than a rule someone has to remember.

> ⛔ **`NEVER_ALLOWABLE` is filled but deliberately NARROW — know what it does not catch.** Aaron confirmed the list on 5 Aug 2026 ("Never allowable list is correct") and [config/expense-categories.ts](../../config/expense-categories.ts) now carries it, with `EXPENSE_TAXONOMY_SIGNED_OFF` **`true`**. It covers fines and penalties, the trader's own drawings or wages, and their personal tax and NI. Entries are matched with `text.includes`, so they are specific multi-word strings chosen for **precision over coverage** — a bare `"fine"` would deny "Fine Foods", a bare `"drawings"` would deny the draughtsman supplier a subbie genuinely pays, and `"congestion charge"` would deny the base charge, which *is* allowable travel. A false positive here under-claims: the safe direction, but still a wrong return.
>
> **Three of Aaron's seven items are not reachable this way, and the gap is named rather than papered over.** *Client entertaining* has **no machine-checkable backstop at all** — a restaurant line is entertaining or subsistence depending on who was at the table, and Aaron confirmed on 7 Aug 2026 that it stays a confirmation question ("2. Agreed with it being a confirmation") rather than something the classifier decides. *Ordinary non-protective clothing* and *non-business food* are judgements about what the spend was for, so they rely on the customer-confirmation step instead. *Capital items* are absent for a different reason, and it is no longer that they route elsewhere: Aaron chose the **cash basis for everyone** on 7 Aug 2026, so a tool or item of plant **is** an ordinary allowable expense in the year it is paid — classified as `tools_and_equipment` and confirmed like any other cost. There is nothing to deny and nothing to set aside, which is why the `capital_item` outcome (and its question kind, its answer shape and its screen) was **deleted** rather than left declared-and-unconstructible. The classifier stays amount-blind, and under the cash basis no outcome turns on the amount, so it needs none. The single survivor of capital treatment is a car claimed on actual costs, whose allowances go in SA103S box **24.1 or 25** — built in [config/capital-allowances.ts](../../config/capital-allowances.ts) and [lib/recompute/capital-allowance.ts](../../lib/recompute/capital-allowance.ts). Which of the two is decided by one predicate, `allowanceTreatment`: box 24.1 takes the 100% first-year allowance on a **new, unused zero-emission** car, box 25 the writing-down allowances — including a second-hand electric car, which drops to the main pool at 18% (Aaron, 18 Aug 2026). `computeSa103sBoxes` implements the form's real `box 28 = box 21 − box 24.1 − box 25` sum rather than the old `box 28 = box 21` shortcut, and every other term in the box-28 formula stays structurally empty — see the box-28 trap in [filing.md](filing.md).
>
> **Use-of-home: the method AND the figures are both signed off.** Aaron confirmed the *method* on 5 Aug 2026 (HMRC's hours-banded simplified rate, not the "£6p/w" employee allowance he first quoted, which is the employee working-from-home allowance rather than the sole-trader simplified rate), and the *figures* on 7 Aug 2026 ("1. Agreed") — see the provenance comment on `USE_OF_HOME_FLAT_RATE_BANDS` in [config/expense-categories.ts](../../config/expense-categories.ts), which is the authority here. The bands carry £10/£18/£26 with the gov.uk URL and retrieval date, and a 25-hour monthly minimum below which `useOfHomeMonthlyRate` returns `null` — the bands are not a continuous function, and reading them as one would over-claim for a mostly-on-site subbie.

**Bank statements only.** CIS statements are out of scope for this library — it consumes `ParsedBankStatement`, not `ParsedCisStatement`. This used to be followed by a **possible double-count** warning and an instruction not to build overlap detection until Aaron settled the framing. **He settled it on 2026-08-13, and there is nothing to de-duplicate**, so that instruction is retired rather than left standing as an open question:

> "We shouldn't pull the expense of the materials from the CIS statements. In practice some subbies say there is materials on the cis so tax isn't stopped at source, it doesn't always mean there was materials. Also the client should have proof of any expense claim, the cis voucher isn't proof the builders merchant invoices/payments are. So we shouldn't take this figure as being a cost."

**The point is evidential, not arithmetic.** A materials line on a CIS voucher is not evidence a cost was incurred — a contractor may show materials purely to keep tax off that slice of the payment — so the figure is not a cost *input at all*, whether or not merchant spend also exists. There is therefore no overlap to detect: the subbie's own merchant spend is an ordinary expense, and the CIS materials element is **turnover** (Aaron, same ruling, question 5), which is the framing this rule previously guessed at and correctly declined to build on.

Shipped in PR #283: `separatelyDeductibleMaterials` is gone from `lib/engine/calculator.ts` and `materialsAlreadyClaimed` from `RefundInput`. The figure survives for its two legitimate uses — `labourBase = total − materials` sets the default CIS deduction and the labour-only trade-average expense rate — and `total` stays inclusive of it. Note the direction: removing the deduction **raises** profit and so **lowers** the estimated refund for anyone entering a materials figure, which is the conservative direction and not a regression.

**Still not built, and now a genuinely separate question:** Aaron's second addition — a warning when the materials cost a subbie declares disagrees with the figure on their CIS statements. His wording ("a warning as in part 1 if the materials cost is less than what was stated in part 1") is ambiguous and should be confirmed before it is built; anything part-1-shaped also inherits the second-check gate, which is still closed for want of thresholds. Each `Proposal` retains its group's underlying transaction lines, so a comparison has what it needs when the reading is settled.

## Live questions — the customer-facing screen and its answer route, BUILT

[lib/live-questions/](../../lib/live-questions/) turns a categoriser `Proposal[]` plus whatever the customer has answered so far into three buckets — confirmed claims, excluded groups, and the still-outstanding questions — via a pure, fully-tested pipeline with no rendering and no I/O of its own:

| Module | Responsibility |
| --- | --- |
| [types.ts](../../lib/live-questions/types.ts) | `Question`/`Answer` (eighteen kinds), `questionId`, and `asConfirmed` — the ONLY producer of `Confirmed` in the whole codebase |
| [questions.ts](../../lib/live-questions/questions.ts) | `buildQuestions` — the outstanding set, a pure function of `(proposals, answers, locks, knownVehicles)` |
| [apply.ts](../../lib/live-questions/apply.ts) | `applyAnswers` — confirmed / excluded / outstanding, the three-bucket split that keeps "declined" distinct from "not asked yet" |
| [cash.ts](../../lib/live-questions/cash.ts) | `isCashWithdrawal` — an amount-blind categoriser can't tell an ATM line from a merchant, so this gets its own question kind |
| [method-lock.ts](../../lib/live-questions/method-lock.ts) | The mileage-vs-actuals choice, keyed on the **VEHICLE** per HMRC's published rule, and never switchable for that vehicle once made |
| [adopt.ts](../../lib/live-questions/adopt.ts) | `findAdoptableCases` — binds a signed-in customer's verified email to their `leads` rows; see its module doc for the enumeration risk every caller must guard against |
| [store.ts](../../lib/live-questions/store.ts) | Append-only persistence for answers and the per-vehicle method locks, plus the (non-append-only, non-deletable) `vehicles` roster |
| [case-proposals.ts](../../lib/live-questions/case-proposals.ts) | `loadCaseProposals` — joins a lead's newest bank-statement batch to its categorise proposals for the questions page; `unavailable` on any read failure, never folded into `none` |

**The screen and the route.** [components/dashboard/QuestionRunner.tsx](../../components/dashboard/QuestionRunner.tsx) renders the outstanding set one question at a time (every `confirm_batch` question collapsed into a single checklist "sweep" screen; everything else, including the lower-confidence `confirm_group`, gets its own full screen). It also exports `LiveQuestionsFlow`, the thin client bridge that POSTs each answer to `POST /api/dashboard/answers` ([app/api/dashboard/answers/route.ts](../../app/api/dashboard/answers/route.ts)) and lets `QuestionRunner` itself own all progression. [app/dashboard/questions/page.tsx](../../app/dashboard/questions/page.tsx) is the server page that resolves the session, re-derives the case via `findAdoptableCases`, computes the outstanding set, and renders `LiveQuestionsFlow`.

**The method lock is keyed on the VEHICLE, not the person** (`expense_method_locks.vehicle_id`, added 2026-08-12). Aaron ruled on 2026-08-10 that HMRC's published rule governs rather than the broader one previously recorded from him: *"hmrc one is correct, mine was more broad. If it's easy to build the split per hmrc then I think we do that."* From gov.uk: *"Once you use the flat rates for a vehicle, you must continue to do so as long as you use that vehicle for your business"* and *"You do not have to use flat rates for all your vehicles."* Four consequences worth knowing before touching this code:

1. **A `vehicles` roster exists**, keyed on the profile, with a customer-supplied label ("White Transit") and never a registration number. Ids are **minted server-side** — the lock hangs off them, so a client-supplied id would record a regulated choice against a stranger's vehicle. The table is the one here that is **not** append-only (a label is a correctable human handle) but it **cannot be deleted from**, because a lock points at it.
2. **The method question is asked EVERY year, even when locked.** The method is settled; that year's mileage is not, and nothing carries miles forward. The screen states the locked method instead of offering it, and **`POST /api/dashboard/answers` 409s `method_locked`** on a contradicting method — under the per-person key the lock was enforced by silence (never re-asking), which is no longer available.
3. **Claims are decided by this year's `motor_method` ANSWERS, never by the locks.** A van sold two years ago keeps its lock forever (locks are evidence) but must not vote on this year's fuel — `methodsFromAnswers` documents the split.
4. **Mixed methods raise a `vehicle_attribution` question per motor merchant group, and only then.** No bank line says which van a Shell transaction was for, so when one vehicle is on mileage and another on actuals the customer is the only one who can say; `motorDisposition` returns a three-valued `claim | drop | unattributed` so unattributed spend stays outstanding rather than defaulting either way. When every vehicle shares a method the question is never asked — a single-vehicle subbie sees exactly what they saw before.

**One figure here is an assumption, not a sign-off.** `computeExpenseComponents` **totals business miles across vehicles and applies HMRC's tiers once**. Whether the 10,000-mile 45p threshold is per vehicle or per person is settled by nothing Aaron has confirmed — his 2026-08-10 reply covered the rates and the per-vehicle *method* rule and is silent on the threshold. Tiering per vehicle would give each van its own 10,000 miles at 45p and can only produce a **larger** claim, so aggregating is the direction that cannot over-claim. Open with him before anyone "fixes" it.

**Three rules load-bearing enough to name here, all pinned by tests:**
1. **"Fewer than 25 hours" (use-of-home) is a valid ANSWER, not a validation error** — HMRC's flat-rate bands are not a continuous function (`USE_OF_HOME_MIN_HOURS_PER_MONTH`, config/expense-categories.ts), so the screen states this plainly and never renders it as a red/alert state.
2. **The phone (and any apportionment) input is shown guidance, never prefilled** — `PHONE_PRIVATE_USE_GUIDANCE` (config/live-questions.ts) is display-only text; defaulting the percentage input would make the apportionment ours, which is what "we are software, not agents" forbids.
3. **Confirmation is per merchant group, not per transaction — a signed-off condition, not a convenience.** Aaron approved that granularity on 7 Aug 2026 provided the subbie can expand a group to see the individual payments before answering, and provided a single private-use percentage across a whole group (never per payment) stays how apportionment works. [components/dashboard/GroupLines.tsx](../../components/dashboard/GroupLines.tsx) is that condition, rendered on every question where the answer settles a claim for the whole group — remove it and the model this flow implements is no longer signed off.

**The route trusts nothing from its own body.** `lead_id` is re-checked against `findAdoptableCases(profile.email)` — the session's own verified email, never anything read from the request — before any row is written; a claimed id outside that set 404s rather than confirming or denying its existence. The batch sweep writes **one row per merchant group**, never one row for the whole screen, which is what keeps `question_id` derivable per merchant for the backup pack.

**What this does NOT mean.** Categorisation above is now wired, so `app/dashboard/questions/page.tsx` calls `buildQuestions` with the real `Proposal[]` that [lib/live-questions/case-proposals.ts](../../lib/live-questions/case-proposals.ts) `loadCaseProposals` joins from the case's newest reconciled batch — a real customer whose categorised batch produced proposals is now asked real per-merchant questions, not only the unconditional `use_of_home_hours` one. The limit that survives: `EXPENSE_CATEGORISE_ENABLED` is off by default, so a lead nobody has run the admin categorise route against is still asked only the **unconditional** questions — `use_of_home_hours`, `turnover_declared`, `cis_materials_declared`, `disposal_proceeds`, and since 25 Aug 2026 **`vehicle_roster`**, which was previously gated on the categoriser having produced a `motor_and_fuel` group and so was unreachable for exactly those leads (0 parsed statements on quibo-live, so it had never opened for anyone); an empty roster is the "I didn't use a vehicle" answer, offered only where there is no motor spend to strand — and, separately, a lead with no `tax_year` can never have been categorised at all (the route refuses rather than guessing one — and since 12 Aug 2026 no such lead can be captured either). `loadCaseProposals` also never folds a read failure into "nothing outstanding": it returns `unavailable`, and the page renders a distinct retry card rather than the empty state.

**`app/dashboard/page.tsx` reads the exact same `(proposals, answers, lock)` triple.** The overview's `proposalCount`/`outstanding` are computed by calling `loadCaseProposals` then `buildQuestions` the same way the questions page does — not a second, hand-kept notion of "how many questions" that could drift from what the runner actually shows. Its **"N questions waiting for you" card is the only route into `/dashboard/questions`** (`components/dashboard/CaseOverview.tsx`'s own comment says so), so this wiring is what makes the runner reachable by a real customer at all, not only by typing the URL. It also gates on the same `EXPENSE_TAXONOMY_SIGNED_OFF` flag as the questions page, so the two agree about when the whole flow is reachable rather than one 404ing behind a CTA the other still offers.

**The CTA is keyed on `outstanding.length`, never on `proposalCount`, and that distinction is load-bearing.** `buildQuestions` asks `use_of_home_hours` unconditionally, with ZERO merchant proposals — a subbie with a clean or uncategorised statement still has a real question waiting. `CaseOverview` therefore shows its "N questions waiting" card (and CTA) whenever `outstanding.length > 0`, REGARDLESS of `proposalCount`; the "still reading your statements" copy is reserved for the genuine case where BOTH are zero. Gating the card on `proposalCount > 0` instead — the shape it shipped in briefly — hid that one question's only route in behind "nothing to answer right now" for every lead nobody has run the admin categorise route against, which is every lead while `EXPENSE_CATEGORISE_ENABLED` defaults off.

**`missingMerchantKeys` is rendered, not discarded.** A merchant group `categoriseGroups` proposed but whose stored row `summariseProposals` could not rebuild (stale category id, unrecognised outcome) is neither proposed nor excluded — see the module doc on [lib/bank-statements/proposal-status.ts](../../lib/bank-statements/proposal-status.ts). Both customer pages mount [components/dashboard/MissingMerchantsNotice.tsx](../../components/dashboard/MissingMerchantsNotice.tsx), which renders nothing when the list is empty and a small card naming the count otherwise — deliberately shown ALONGSIDE "all done"/"nothing outstanding" rather than instead of it, since a batch can have both fully-answered proposals and unresolved ones at once, and the two must never be allowed to look the same.

> **Still not built (and not needed for the First-20 launch):** no handoff/export to Aaron, and **nothing files**. A customer can now authorise their figure and that authorisation is persisted with the figure snapshotted — but nothing acts on it downstream. `applyAnswers` IS called at runtime (the questions page and the authorise route both run it), so `Confirmed` values are minted in-process; they are still never persisted as claims and never reach a return.

## Recompute and the auto second-check — BUILT, pure, MOUNTED, authorisable

[lib/recompute/](../../lib/recompute/) turns `ConfirmedClaim[]` plus the case-level answers into the SA103S box figures a customer authorises. Pure in the same sense as its siblings: no network, no secrets, no clock, deterministic.

| Module | Responsibility |
| --- | --- |
| [types.ts](../../lib/recompute/types.ts) | `RecomputeInput`/`RecomputeResult`/`RecomputeOutcome`, plus the `WithheldReason` and `RecomputeRefusal` unions |
| [expenses.ts](../../lib/recompute/expenses.ts) | `computeExpenseComponents` — confirmed claims, mileage, missing vehicle costs, use of home, each able to be withheld |
| [recompute.ts](../../lib/recompute/recompute.ts) | `recompute` — the two refusals, the pence→pounds boundary, the boxes, the tax |
| [second-check.ts](../../lib/recompute/second-check.ts) | `evaluateSecondCheck` (pure, ungated) and `runSecondCheck` (the gated door) |
| [from-answers.ts](../../lib/recompute/from-answers.ts) | `recomputeInputFromAnswers` — the seam from the live-questions flow, reading only the case-level answers |

**Where it is mounted.** [app/dashboard/questions/page.tsx](../../app/dashboard/questions/page.tsx) renders `AuthorisationFlow` (the client bridge around `AuthorisationSummary`) in place of the old "nothing outstanding" card once `buildQuestions` returns empty. **Every refusal falls back to that plain card** rather than rendering a figure — pinned by tests for both refusals, a 2023/24 case and a Scottish one.

**Three refusals, and the region one is the subtle one.** `incomeTaxBandsFor` deliberately DEGRADES a closed gate to rest-of-UK so internal callers always get an answer, which is exactly what makes it unsafe as a customer-facing decision. Recompute therefore refuses on **`isSupportedTaxRegion`** — the same predicate as the calculator's gate and the prepared-return 400 — so re-opening Scotland re-opens every surface at once. `AdoptableCase` carries `taxRegion` for this, **validated not cast**, since the column is free-form at the DB level.

**Authorisation** — `POST /api/dashboard/authorise` ([route](../../app/api/dashboard/authorise/route.ts)) writes the append-only `return_authorisations` table. **The body carries a lead id and nothing else:** the route re-loads the answers, recomputes server-side and stores what *it* computed. A client-supplied box 20 would let anyone authorise any number against their own case, and it would render perfectly everywhere afterwards because nothing re-derives it. It also re-checks `outstanding.length === 0` server-side — the screen hides the control on a provisional total, but the screen can be bypassed. The figures are a **snapshot, not a reference**: recompute is deterministic but its inputs are not frozen, so a later answer or a rates change would silently move a figure a customer already signed off.

**Two case-level questions exist only to feed it** — `turnover_declared` and `use_of_home_months` (see the live-questions section). Neither can be answered by a bank line, and neither has a stored fallback.

**It refuses rather than approximates, in two places.** An unsupported tax year (`config/tax-rates.ts` holds **2025/26 only** while `TAX_YEAR_OPTIONS` offers four years, because a subbie can claim four years back) and a missing turnover both return `{ ok: false, refusal }`. Both matter for the same reason: a 2022/23 figure computed from 2025/26 bands, or a return declaring no income because the CIS side was absent, **renders perfectly and reconciles against every other figure on the page**, so nothing downstream would ever reveal it.

**Box 9 cannot come from the claims, and is DECLARED rather than derived.** `ConfirmedClaim[]` is money *out* only, so turnover and CIS deducted are explicit required inputs — supplied by the customer through the `turnover_declared` question, which is the same source the shipped paper-return route already uses (`app/api/prepared-return/route.ts` reads both from its request body). There is no default and nothing stored to fall back on: `leads` holds no turnover, the calculator's figures live only in the `calc_done` analytics payload, and an imported cohort lead never saw a calculator.

> **Correction (12 Aug 2026).** An earlier version of this rule said box 9 came from "the reconciled CIS statements". That was wrong in the dangerous direction and is not merely a scope change: CIS statements cover **CIS work only**, so any non-CIS income would be missing, understating turnover, understating profit and **overstating the refund** — the one direction this product must never err in. CIS statements are corroboration (and the natural source for box 38), not the origin of box 9.

**Withholding is not a nil claim.** A component we hold no signed-off figure for returns `null` and names itself in `withheld` — the same instinct as `mileageClaimPence` and `computeSa103sBoxes`'s boxes 28/31. `AuthorisationSummary` renders that reason, so a total lower than the customer's receipts explains itself instead of inviting the question.

**`monthsWorkedFromHome` is required and never defaulted to 12.** HMRC's use-of-home flat rate is per month; assuming a full year would over-claim for a subbie who started trading part-way through it.

**The second check is rules, never a model.** Whether a claim is over-claimed is a regulated judgement, and an over-claim a model waved through renders identically to one it never saw. `SECOND_CHECK_SIGNED_OFF` ([config/second-check.ts](../../config/second-check.ts)) is `false` and the thresholds are **provisional placeholders, not Aaron's**. `evaluateSecondCheck` takes thresholds as an argument so the arithmetic is asserted unconditionally — the same split as `tieredMileagePence` vs `mileageClaimPence`, and for the same reason. Flags carry a merchant key and route back into the questions; they never adjust a figure, because only the questions step can mint `Confirmed`.

**No third Anthropic transport was added.** The design proposed a model writing the explanation for a fired check; that would be a third irreversible disclosure after parse and categorise, needing its own gate, audit trail and sub-processor entry. Explanations are deterministic strings.

## Traps

Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Making `GroupLines`' `category` prop optional, or trying to make it non-nullable** — both look like tidying and each breaks a different thing. Optional (`category?:`) lets a caller silently render a category-less payment list on the authorisation view, i.e. the one screen whose entire purpose is showing how each payment was classified — nothing fails, no test catches it, and Aaron's 10 Aug condition ("they can see how each payment has been dealt with", the thing that makes the authorisation real rather than decorative) is quietly gone. Non-nullable is the opposite error: `place_unknown` and `cash_withdrawal` questions have **no** category, because naming it is what those questions ask, so a non-null type is unsatisfiable at two of the five `QuestionRunner` call sites and the only ways out are a cast or a fake default — both of which put a wrong classification on screen. Required-and-nullable (`category: ExpenseCategoryId | null`) is the shape that holds: `tsc` forces every caller to decide, and null renders **"Not yet classified"** rather than nothing, because an empty cell reads as "classified as blank", which is a different and wrong claim. Same rule on the authorisation view: the value comes from `ConfirmedClaim.category`, **never** `proposal.outcome.category` — the customer may have overridden it, and one field, not two, decides what a claim is filed under.

- **Treating a recompute component's `null` as a nil claim** — `mileagePence` and `useOfHomePence` in [lib/recompute/types.ts](lib/recompute/types.ts) are `Pence | null`, and `null` means **withheld**, not zero: we hold no signed-off figure, so the total is knowingly incomplete. Coercing with `?? 0` at a render site (or summing them as numbers) turns "we can't tell you this yet" into "you're claiming nothing here" — an under-claim that reconciles against every other figure on the page, and one the customer has no way to spot. `ExpenseComponents.withheld` carries the reason precisely so the surface can say which component is missing; [components/dashboard/AuthorisationSummary.tsx](components/dashboard/AuthorisationSummary.tsx)'s `WITHHELD_TEXT` is a `Record` keyed on the union so adding a reason without wording it is a compile error rather than a blank line. Same instinct as `computeSa103sBoxes` returning `null` for boxes 28/31 and `mileageClaimPence` returning `null` for an unsigned year — zero is a positive assertion, null is a refusal to assert.

- **"Helpfully" telling the statement-parse model what the reconciliation gate checks** — adding `opening + money in − money out must equal the closing balance` to a prompt in [lib/statement-parse/](lib/statement-parse/) reads like an accuracy improvement and is the one edit that destroys the whole design. A model that knows the identity will **satisfy** it, inventing the transaction that closes the gap — so the gate passes, the figures look complete, and a fabricated expense lands on a tax return. Independent verification only works while the verifier's rule is unknown to the producer, which is why the prompt states absolute prohibitions ("every number must be printed on the document") and never a relationship between figures. Nothing about the output *looks* wrong when this breaks — that is the danger. `RECONCILIATION_LEAK_MARKERS` in [lib/statement-parse/protocol.ts](lib/statement-parse/protocol.ts) plus a "NEVER states the reconciliation rule" test per document type now fail CI on any such phrase; the marker list has its own non-empty test, because emptying it would make those assertions pass vacuously. Related trap in the same directory: reintroducing float money (`Math.round(parseFloat(s) * 100)`, or amounts as JSON numbers) silently forces a tolerance onto an equality check, and a tolerance is exactly what lets a small genuinely-missing transaction through.

- **Trusting `parsed_statements.outcome` as the answer to "did this file parse?"** — the
  column is a snapshot from whenever the row was written, and the `Reconciled<T>` brand
  cannot survive jsonb, so a stored `reconciled` may disagree with what the gate says
  today. Worse, the table is **append-only**: a retry that dies at the signed-URL mint
  writes a `failed` row with `parsed: null` *after* a good attempt, so a naive "latest row
  per path" drops that file out of the batch entirely — neither reconciled nor unparsed,
  silently vanishing from a tax year. Both rules now live in one place,
  `summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](lib/bank-statements/parsed-status.ts)),
  shared by the chain route, the admin lead page and the parse route's re-transmission
  guard — because a second surface with its own copy would drift, and what it would drift
  about is whether to send a customer's bank statement to a third party again. Related:
  `parsed_statements.detail` **does** contain a transcribed balance despite its old comment
  swearing it never would; that is acceptable in that table only (the sibling `parsed`
  column holds the whole transcription) and must never be copied into
  `admin_audit_log.metadata`, whose no-figures rule is real.

- **Assuming a force re-categorise re-asks the merchants it re-categorised** — it does
  not, and that is correct: `questionId` is merchant-keyed
  ([lib/live-questions/types.ts](../../lib/live-questions/types.ts)) precisely so an
  answer survives a re-parse, and `buildQuestions` skips any question already answered.
  So an admin re-running `POST .../categorise` with `force: true` can move a merchant
  from `tools_and_equipment` to `motor_and_fuel`, and the customer who already answered
  that merchant is **never asked again**. While the answer recorded `category: null`
  ("no override"), `effectiveCategory` fell back to the *stored* proposal — so the claim
  was filed under a category the customer never saw, and the append-only
  `live_question_answers` row, which is the HMRC-enquiry evidence, could not even say
  which proposal had been accepted. Nothing rendered wrong. Fixed at the producer:
  `QuestionRunner` now sends the **proposed** category explicitly on both the accept and
  the decline path, so the claim matches what was on screen and the row is
  self-describing. `category: null` remains legal on `confirm_*` (older rows carry it,
  and `effectiveCategory`'s fallback is what reads them) — the fix is that no NEW row is
  written that way. If a "pick a different category" control is ever added to a confirm
  screen, it sends a different id through the same field; do not reintroduce `null` as
  "no override".

- **Reading `personal_spend`'s `category: null` as "no override"** — it means
  **"not a business cost"**, the `place_unknown` reading. The `confirm_*` kinds use
  null for the opposite ("no override", falling back to the stored proposal), which
  is why this question is deliberately NOT named `confirm_personal`. Getting the two
  the wrong way round either claims spend the customer asked us to leave out, or
  drops spend they rescued — and both render perfectly.

- **Trusting the compiler to catch a new `QuestionKind` everywhere** — adding one
  is FOUR edits (the union in [lib/live-questions/types.ts](../../lib/live-questions/types.ts),
  the producer `buildQuestions`, the renderer `QuestionRunner`, and the server
  validator `isValidAnswer` in [app/api/dashboard/answers/route.ts](../../app/api/dashboard/answers/route.ts)),
  and only three of them are compiler-enforced. `SingleQuestion`'s `never`
  exhaustiveness check catches a missing renderer case at build time, and the
  `Question`/`Answer` unions catch a missing producer or type at the same time —
  but `isValidAnswer` is a `switch (v.kind)` over an untyped request body
  (`value: unknown`), so a missing case there is silent by construction: it falls
  to `default: return false` and compiles clean. This is exactly what shipped with
  `personal_spend` — every answer the new screen posted 400ed, and because
  `buildSteps` places that sweep before every other question, one `personal`
  merchant on a case made the ENTIRE remaining questionnaire unreachable, with
  `tsc` and every other kind's tests green throughout. Do instead: when adding a
  `QuestionKind`, grep `isValidAnswer` for the new kind's name and write its case
  by hand before calling the union "wired everywhere" — a green `npm run typecheck`
  proves nothing about this one file.

## Pipeline stages — full per-stage detail

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 (it was 2× the memory-file size warning).
> CLAUDE.md keeps the flag-state table, the two type-level invariants and the traps that produce a
> wrong-but-reconciling return; the per-stage mechanism, withheld reasons and history live here.

Two surfaces — an optional bank-statement step inside [components/Calculator.tsx](components/Calculator.tsx) and the tokenised page at [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx), which carries **both** the single-use CIS submission and a repeatable bank-statement one — hand source documents over as **files + metadata only** at the point of upload. Bank statements therefore have **three ownership proofs** — this used to say two:
a calculator session, that upload token, or a signed-in customer's own verified
`findAdoptableCases(profile.email)` match via `POST /api/dashboard/bank-statements/submit`
(`session_id` NULL marks either the token or the dashboard door, since neither has a
calculator session to bind to). The token door exists because 28 of 31 live leads are Meta/cohort imports with no session, so the session check rejected ~90% of real customers **in the store**, leaving `bank_statement_uploads` empty; it reuses the CIS link rather than minting a second one because 46 of 47 minted links expired unused. The dashboard door exists for the mirror-image gap: a returning signed-in customer has neither the anonymous calculator session nor a staff-minted link, so before it shipped `/dashboard` had nowhere to send a second upload from. Parsing and categorisation are separate, flag-gated steps downstream of that upload (see the table below) — neither feeds back into the calculator estimate, which stays a single-pass figure computed before any document is read. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). The return-declaration gate **is mounted** — in the calculator's `"declaration"` step (behind `PAPER_POST_FLOW_ENABLED`, on in staging and production) and on the tokenised CIS upload page — so `return_declarations` carries real records. Past that gate, the prepared return now ends in a **route choice** rather than a single output: the printed SA100 + SA103S to sign and post, or a box-by-box online handover to type into the subbie's own HMRC account (`POST /api/prepared-return?format=boxes` → [lib/filing/online-handover.ts](lib/filing/online-handover.ts)). The two deadlines are the reason the choice exists and they are **config, not prose** — `SA_PAPER_FILING_DEADLINE` / `SA_ONLINE_FILING_DEADLINE` in [config/hmrc-boxes.ts](config/hmrc-boxes.ts), statutory for the form year and to be bumped with it. Both routes are reshaped from the **same** `prepareSa103sReturn` call — no figure is recomputed for either — and both sit behind `PAPER_POST_FLOW_ENABLED` with **no second flag**. The handover sends **no identity or bank detail to the browser**: `onlineHandoverFrom`'s return value is a PII allow-list, built field by field, because `PreparedReturn` carries the subbie's name, UTR, NI number, date of birth, address and bank details and this payload goes straight to the client.

**Current state of the pipeline** — status only; the mechanism behind each row is in the rule:

| Stage | State |
| --- | --- |
| Statement parsing ([lib/statement-parse/](lib/statement-parse/)) | Pure library, wired behind `AI_PARSE_ENABLED` ([config/ai-parse.ts](config/ai-parse.ts)), which is unset (off) *in code* but **now SET in both staging and production** (12 Aug 2026). **No longer "admin-triggered only" — that statement is now false.** A customer's upload can now drive parse and categorise with no operator click at all, via the `waitUntil` trampoline behind `AUTO_PIPELINE_ENABLED` ([config/auto-pipeline.ts](config/auto-pipeline.ts)); the trigger is hooked into `writeBatch` ([lib/bank-statements/store.ts](lib/bank-statements/store.ts)) so all three upload doors reach it. **Do not overstate this: `AUTO_PIPELINE_ENABLED` is off in code and unset in BOTH staging and production** — nothing fires automatically anywhere today, and enabling it is a separate, deliberate human step (see [.claude/rules/document-intake.md](.claude/rules/document-intake.md)'s "concurrency is now locked" note for the lease that serialises automatic runs against each other). The admin route **remains, unchanged, as the fallback** — bypassed when the flag is on, never removed. `ANTHROPIC_API_KEY` is **present by name in BOTH environments** (`wrangler secret list`, checked 18 Aug 2026) — so the older "production is inert until the secret is set" line is wrong, but a listed **name is not evidence of a non-empty value**: a non-interactive `wrangler secret put` uploads `""` and still prints success, and only `readEnv`'s `length > 0` check notices (503 `not_configured`). A secret cannot be read back, so **prove it behaviourally** — `npm run probe:anthropic-key` asks the deployed Worker for a nonexistent batch, reaching the credential check and stopping at the batch lookup (404 `not_found` ⇒ non-empty; 503 ⇒ empty), transmitting nothing. **BOTH environments are now proven non-empty** — staging and then production, each returning 404 `not_found` on 18 Aug 2026, production confirmed from a `quibo.co.uk` tab with the host echoed in the result. They had to be proven **separately**: the secret is per-environment and the staging pass transferred nothing, which is how the distinction was first missed (see the corrections list). What is proven is **length, not validity** — the route checks `length > 0`, then hands the key to Anthropic, so a wrong-but-non-empty key passes this and fails later, at the model call, as an auth failure against a customer's file. Nothing has exercised the key against Anthropic yet, so **the first real parse is still the first proof that it works**. quibo-live has run **zero** parses (0 batches, 0 proposals, 18 Aug 2026), so the first real customer's upload is also this key's first exercise. Transport lives outside it in [lib/anthropic/](lib/anthropic/); Anthropic is an **active** sub-processor, published on /privacy. |
| Categorisation ([lib/expense-categorise/](lib/expense-categorise/)) | **WIRED and now ENABLED**, behind TWO gates that must both hold: `EXPENSE_CATEGORISE_ENABLED` ([config/expense-categorise.ts](config/expense-categorise.ts)), unset (off) *in code* but **SET in staging and production** (12 Aug 2026), and `EXPENSE_TAXONOMY_SIGNED_OFF` ([config/expense-categories.ts](config/expense-categories.ts)), `true` since 5 Aug 2026. **No longer admin-triggered only, for the same reason as the parse row above** — it fires automatically behind `AUTO_PIPELINE_ENABLED`, off in code and unset everywhere until someone sets it; the admin route stays as the fallback, bypassed rather than removed. Still a **separate** var from `AI_PARSE_ENABLED` — a distinct disclosure, so enabling one never implies the other. Transmitted via `POST /api/admin/bank-statements/[batchId]/categorise`, which writes the append-only `categorise_proposals` table. Aaron's **cash basis for everyone** (7 Aug 2026) deleted the `capital_item` outcome — tools and plant are ordinary expenses in the year paid, so the £3,000 digger is treated like the £30 drill. |
| Live questions ([lib/live-questions/](lib/live-questions/)) | **BUILT and WIRED** — `QuestionRunner` + `POST /api/dashboard/answers`, now fed real proposals for the case's newest reconciled batch via `loadCaseProposals`. Gated the same way as the categorise route: `EXPENSE_TAXONOMY_SIGNED_OFF` false 404s this page too. Two limits stay true regardless: `EXPENSE_CATEGORISE_ENABLED` defaults off, so a lead nobody has run the admin categorise route against is asked nothing beyond the **unconditional** questions — `use_of_home_hours`, `turnover_declared`, `cis_materials_declared`, `disposal_proceeds` and, since 25 Aug 2026, **`vehicle_roster`** (which used to hang on the categoriser having produced a `motor_and_fuel` group, so a subbie who runs a vehicle in cash was never asked and silently lost both the mileage claim and any capital allowance — an empty roster is now the "no vehicle" answer, offered only when there is no motor spend to strand); and a lead with no `tax_year` is **refused, not defaulted**, by the categorise route, so such a lead can never have been categorised at all — that refusal is now belt-and-braces, since `leads.tax_year` is **NOT NULL and mandatory at capture** (12 Aug 2026) with the historical import rows backfilled. |
| Recompute ([lib/recompute/](lib/recompute/)) | **BUILT, pure** — no network, no clock, deterministic. Turns `ConfirmedClaim[]` plus the case-level answers into the SA103S boxes via the existing `computeSa103sBoxes`, never a second copy of the box arithmetic. **REFUSES rather than approximates** on THREE inputs: a tax year we hold no signed-off figures for (only 2025/26 exists, while `TAX_YEAR_OPTIONS` offers four); a region we hold no signed-off bands for (via `isSupportedTaxRegion`, the same predicate as the calculator's gate, so Scotland re-opens everywhere at once); and a missing turnover — box 9 is **declared by the customer** (`turnover_declared`), never derived from CIS statements, which cover CIS work only and would understate turnover and so overstate the refund. A car on actual costs is priced separately by `computeCapitalAllowances` and reaches **box 24.1 or box 25, never box 20** — it reduces box 28 instead of the expense total, so it is carried apart from `ExpenseComponents.withheld` and never folded in. **WHICH of the two is decided by ONE predicate**, `allowanceTreatment(gramsPerKm, newAndUnused)` in [config/capital-allowances.ts](config/capital-allowances.ts), which returns the rate *and* the box together so they cannot disagree: a new, unused zero-emission car takes the 100% first-year allowance in **box 24.1**, everything else a writing-down allowance in **box 25** — including a *second-hand* electric car, which drops to the main pool at 18% (Aaron, 18 Aug 2026). New-and-unused is necessary but **not sufficient**: only a zero-emission car can reach the 100%, so a brand-new 45 g/km hybrid is main pool. `CapitalAllowanceComponents` therefore carries **two totals and no combined one** — box 28 subtracts their sum, so a lingering total would sit one careless `+` from relieving the same car twice. It WITHHOLDS per vehicle, never estimates, on: no signed-off capital-allowance rates for the tax year (`capital_allowance_rates_not_signed_off` — only 2025/26 exists); a car not bought in the tax year, whose pool balance we don't hold (`capital_allowance_not_first_year`); outstanding CO2, private-use or new-and-unused answers (`capital_allowance_inputs_outstanding` — the last of those only for a zero-emission car, where alone it can change the figure); and a finance agreement needing a human (`capital_allowance_finance_type_for_review`) — which since 21 Aug 2026 is **much rarer and means something narrower**: PCP and "not sure" no longer stop dead, because `resolveFinanceType` sorts them by one further question ("at the end of the agreement, can you keep the car?") into buckets Aaron had **already** ruled on in his own category list — a route to ownership is his "hire purchase / finance agreement under which they will or may become the owner", and no route is his lease. That adds **no new tax rule**; reaching this withheld reason now means the customer answered "I can't tell from my agreement", which is a genuine hold rather than a whole category waiting on a policy. A **lease** is the one case that is a decided nil rather than a withholding: no allowance on the car's value at all, and its payments are already relieved as ordinary motor spend through categorisation. **Disposal proceeds** of previously-expensed kit reach **box 10**, never turnover, which also changes box 21 to the form's printed `box 9 + box 10 − box 20`. The **box number itself is now confirmed** — Aaron, 21 Aug 2026: "Box 10 is correct if on a cash basis" — so box 30 is ruled out and the old "we chose the number" caveat is closed. ⚠️ **His confirmation carried an exception, and it is the half that needed building**: cars "will be dealt with on the capital allowances, so we need to know if the disposal proceeds relate to cars or anything that capital allowances should be claimed on". A car's cost never reached box 20, so taxing its proceeds in box 10 while the allowance side goes unadjusted is a wrong return that reconciles perfectly. Hence `disposalPlacement` in [config/disposal.ts](config/disposal.ts) — the one door, which takes the amount **and** a `DisposalAssetKind` and hands back a named reason rather than a bare figure. Nothing reaches box 10 until the customer has said it was not a car. **A VAN IS ORDINARY KIT, not the exception**: under the cash basis its purchase was an expense, so its sale really is box 10 income — reading the carve-out as "any vehicle" would withhold a disposal that should be declared. **Mounted** on `/dashboard/questions` once every question is answered; every refusal falls back to the plain card rather than showing a figure. `POST /api/dashboard/authorise` records the customer's authorisation into the append-only `return_authorisations` table, **recomputing server-side** and snapshotting the figures — the body carries a lead id and nothing else. Nothing downstream acts on it yet. |
| Auto second-check ([lib/recompute/second-check.ts](lib/recompute/second-check.ts)) | **BUILT and now OPEN.** `SECOND_CHECK_SIGNED_OFF` ([config/second-check.ts](config/second-check.ts)) is **`true`** since 19 Aug 2026 on Aaron's figures of 18 Aug: **30% of turnover** (half the 60% placeholder he was offered, so materially stricter) and **£5,000** on a single claim. The per-category rule is **DELETED from the type**, not disabled — he said "Any single expense category — Don't need this one", and a missing union member forces a fresh conversation where a dormant constant would not. Deterministic rules only, **no model**: whether a claim is over-claimed is a regulated judgement. `evaluateSecondCheck` still takes its thresholds as an argument so the arithmetic is asserted independently of what is signed off; `runSecondCheck` is the one door a flag reaches a customer through. **A flag now ASKS rather than blocks** — his ruling was "ask them to double-check and confirm it", so `POST /api/dashboard/authorise` 409s on a first attempt but accepts an `acknowledgedFlagCodes` set that it re-validates against the flags it recomputes on that request (never a boolean — that would be bypassable by a direct POST), and snapshots the accepted codes onto the append-only row. ✅ **EVERY THRESHOLD IS NOW HIS — the materials rule is LIVE, and it fires on ANY shortfall.** `minMaterialsClaimedRatio` was the last one that was ours and inert; asked for a percentage on 21 Aug 2026 he declined to name one and set a zero tolerance instead: "anything below what's on the CIS statement is just a warning, and they can either accept it and move on or correct it". So `1.0` is the encoding of "any shortfall", not a placeholder — `claimed / declared < 1.0` fires a penny short and stays quiet on an exact match. ⚠️ **He was given the counter-argument and overruled it**, so do not "restore" it: the field used to argue a tolerance was *required* because some shortfall is normal (VAT, cash purchases, a different tax year) and a strict test "would fire on almost every honest case and train people to click past the check". That reasoning went to him verbatim, with the examples. The alarm-fatigue risk is real and unresolved — if the flag proves noisy against real categorised data that is a finding to take **back to him**, never a licence to invent a tolerance he did not give. It is also the one flag pointing at money the subbie is **owed** rather than at an over-claim, which is why over-firing here costs a click and under-firing costs the relief. ⚠️ **A car's capital allowance is outside every rule here by construction** (they run over box 20; an allowance reaches box 24.1 or 25 and reduces box 28), so the single largest deduction the product can produce is unexamined. |
| Export to Aaron | **Not built.** |
