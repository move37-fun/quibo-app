---
paths:
  - "components/bank-statements/**"
  - "components/cis-documents/**"
  - "components/declaration/**"
  - "components/upload/**"
  - "components/shadcn-studio/spinner/**"
  - "lib/bank-statements/**"
  - "lib/pipeline/**"
  - "lib/statement-parse/**"
  - "lib/cis-documents/**"
  - "lib/declarations/**"
  - "lib/anthropic/**"
  - "app/upload/**"
  - "app/api/cis-documents/**"
  # The admin-side mint of the same token — this file is the deep reference for its lifecycle.
  - "app/api/admin/cis-documents/**"
  - "app/api/bank-statements/**"
  - "app/api/admin/bank-statements/**"
  - "app/api/return-declaration/**"
  - "config/uploads.ts"
  - "config/declaration.ts"
  - "config/ai-parse.ts"
  - "config/auto-pipeline.ts"
---

# Document Intake

## Documents recovery

All three document families get one automatic remove-and-reupload attempt while
an editable Documents manager is open, including collapsed families. The first
failure stays in `Retrying…`; an exhausted attempt offers a picker for that exact
file. A manual replacement gets a fresh allowance. The allowance is stored on the
canonical document, so page reloads and racing tabs cannot grant another parse.
Replacement copies/stores bytes before one atomic manifest swap, retains sibling
IDs and account metadata, and waits for live pipeline claims before moving them.
Opaque reupload references use the lead scope and path, so sibling batch swaps do
not invalidate concurrent recovery requests. The row's Refresh action still
checks every file and nudges stalled bank/card processing; it does not itself
replace a file. Apply `20261020130000_automatic_document_reupload.sql` first.

## Restoring a removed statement

`commit_canonical_document_upload` follows byte hashes and removal/re-upload
successors to move surviving document IDs into the new batch. This restores one
continuous processing manifest while retaining immutable parse evidence and held
file decisions. Categorisation runs again for the complete manifest; never reuse
an old partial batch verdict. Unrelated accounts remain separate. Apply
`20261019140000_restore_statement_batch.sql` before relying on this behaviour.

## Shared case journey

`CaseDocumentsPage`, `CaseQuestionsPage` and `CaseReturnPage` own the post-capture
experience for both `/upload/[token]` and `/dashboard`. Entry routes verify token
validity or session/email membership and pass a server-only `CaseJourneyContext`.
The account case picker remains outside the shared flow; choosing a case resumes
from the same artefact/processing decision as the private-link entry. The account
rail omits the public estimate.

Default to changing both flows together. Authentication, MFA, expiry, feature
gates and lead-versus-profile artefact ownership are explicit boundary differences,
not reasons to fork page logic. `prepareCaseArtefacts` promotes verified adoption
before live profile-owned vehicle/method reads; a failed promotion refuses the
screen. Frozen authorised/paid returns do not recompute figures or promote mutable rosters.
Questions redirects authorised cases to Form before offering edits.

`resolveCaseRequest` rechecks either proof for document progress, CIS confirmation,
retry and hold actions. A bare lead id remains insufficient. Opaque open/remove
references use the verified viewer's scope; CIS storage prefixes stay server-only.
Both bank/card upload routes parse `UploadAccountSelection` and persist account
identity through the same canonical writer.

The historical detail below describes earlier implementations; verify current
imports before relying on an old screen/mounter claim.


- **Putting `overflow-hidden` on the Questions loading shell** creates a scrolling ancestor that prevents the summary rail from sticking to page scroll. Keep the shell overflow visible. Let the rail show its full height when it fits, and scroll internally when it exceeds the available viewport; verify both behaviours in a browser. Incident: [corrections log](../../docs/corrections-log.md).

**Local pipeline routing:** `lib/pipeline/base-url.ts` uses the incoming request’s
loopback origin in Next development, including its port. Bank/card and CIS runners
capture that origin before background work and carry it to the next dispatch.
Production, staging and calls outside a request retain configured `BASE_URL`; only
HTTP loopback origins can override it locally, because dispatch carries a bearer secret.

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

- **Seeding CIS review inputs with raw pence** — `4200000` looks like £4,200,000 beside tax figures that correctly say £42,000.00, and typing a pound amount into the old form saved it as pence. **Do instead:** display sterling in `CisTaxReview`, parse edits into exact integer pence, and keep the API's `grossPence`/`deductedPence`/`materialsPence` contract unchanged.

- **Placing the payment path below the full PDF and calculation explanation** — the Form page then looks complete while its required declaration, filing details, and payment controls are out of sight. **Do instead:** show the offer and the next-step action before the preview, link that action to the same-page completion section, and keep the price and download promise accurate for paid, unpaid, pending, and no-fee states.

Beyond lead capture, two upload paths let a subcontractor hand over source documents, and they store **files + metadata only** at the point of upload. Parsing and categorisation are separate, flag-gated steps downstream of that upload (see the pipeline table in [CLAUDE.md](../../CLAUDE.md) and the two sections below) — neither feeds back into the calculator estimate, which is computed in one pass before any document is read. Files go to **private** Supabase Storage buckets (signed URLs only); the backing tables have RLS enabled with no policies, so they're reachable only through the service-role client on the server.

- **Bank-statement upload** — **THREE doors, one store** (corrected 2026-09-04: this used
  to say two and enumerate only the first two below, which was stale the moment the
  dashboard door shipped), because the ownership proof differs across doors and none can
  satisfy another's check. [components/bank-statements/StatementUploadForm.tsx](../../components/bank-statements/StatementUploadForm.tsx) serves **all three** — today mounted ONLY by [components/dashboard/CaseStatementUpload.tsx](../../components/dashboard/CaseStatementUpload.tsx) (dashboard), the token mount having gone on 22 Sep 2026 when the Documents station consolidated onto `DocumentUploadCard`; the session mounter inside [components/Calculator.tsx](../../components/Calculator.tsx) went with Stage 1, so the third proof survives in the type and not on a screen — taking a **discriminated `ownership` prop** rather than two optional ids, and deriving both its endpoint *and* whether the card zone renders from that one value, so proof and door cannot drift apart. (This said "serves the first two" until 11 Sep 2026, stale since the dashboard door shipped.)
  - **TWO document families, ONE form — the card zone is not a door.** Since 2026-09-08 the form renders a **second, independent drop zone** ([components/bank-statements/CardStatementZone.tsx](../../components/bank-statements/CardStatementZone.tsx)) that takes credit-card statements alongside bank statements — a card statement is accepted with **no** bank statement present and vice versa (Rich, 2026-09-04: "also/instead"). Card files ride a second `cardFiles` field on the **same** POST to the **same** route as that door's bank files; this added no route, no auth path and no ownership proof, which is exactly why the door count did not move. ⚠️ **The zone renders on the SESSION and TOKEN doors** — `showCardZone = ownership.kind === "session" || ownership.kind === "token"`, one predicate naming precisely the routes that read `cardFiles`. **Only the dashboard door stays bank-only**, because its route does not read the field — the zone is deliberately not rendered there rather than shown and silently dropping every file put in it. Both card-accepting routes check the **combined** bank+card byte total **in addition to each family's own**, so a large mixed batch cannot smuggle past the Workers request-body ceiling even when neither family alone exceeds its per-family cap. This paragraph sits on the parent bullet on purpose: it describes two doors, and filing it under one of them is what let it rot.
  - ⚠️ **The token door gained the card zone on 10 Sep 2026 (#527), and not as an enhancement.** Capture now redirects every captured subbie to `/upload/<token>`, retiring the session door for the web path — so leaving the zone on the session door alone would have left credit-card statements with **no door anywhere in the product**. Both halves moved in the same PR: the predicate above, and `submit-by-token`'s `cardFiles` read. Any claim that "only the session door takes card statements", or that quotes `showCardZone = ownership.kind === "session"` as the gate, predates this and is wrong.
  - **Session door — RETIRED AS A SCREEN, LIVE AS A ROUTE.** Stage 1 (14 Sep 2026) deleted the optional `"upload"` step inside [components/Calculator.tsx](../../components/Calculator.tsx) that was this door's only mounter, so nothing in production constructs a `session` ownership any more; the route below is untouched and still validates the binding, and rows written before that date still carry a `session_id`. It POSTed (leadId, sessionId, period, files, cardFiles) to [app/api/bank-statements/submit/route.ts](../../app/api/bank-statements/submit/route.ts), which validates the lead+session binding. ⚠️ **The tokenised `/upload/[token]` link is delivered by WhatsApp, never email** — every template in `emails/` is auth-only, and a web-captured subbie is never shown a `/upload/[token]` URL at all: the token reaches the browser but is held in memory solely to authenticate `/api/upload/sign-in-link`, so the done screen offers a sign-in link instead.
  - **Token door** — the bank and credit card zones of `DocumentUploadCard` on the Documents page (`/upload/[token]`, or `/upload/[token]/cis` while the stepped flag is on), POSTing (token, period, files, cardFiles) to [app/api/bank-statements/submit-by-token/route.ts](../../app/api/bank-statements/submit-by-token/route.ts). **The body carries no lead id and must never be given one**: the token resolves to a lead server-side via `CisDocumentStore.findLeadForUnexpiredToken`, so this door discloses strictly less than the session one, whose client already holds its leadId. It **takes credit-card statements too** and tags both families' `sourceType` explicitly, exactly as the session route does — the two routes mirror each other key for key and must not be allowed to drift.
  - **Dashboard door** — `POST /api/dashboard/bank-statements/submit`, the signed-in
    customer's own door for a returning subbie who has neither an anonymous calculator
    session nor a staff-minted link. Its ownership proof is `findAdoptableCases(profile.email)`
    — the session's own verified email, re-checked server-side against the request body's
    `leadId` before anything is stored, exactly as `POST /api/dashboard/answers` does. It is
    the **strongest** of the three proofs (a verified, signed-in identity, not a bearer token
    or an anonymous session id), gated behind `CUSTOMER_DASHBOARD_ENABLED`. It accepts both `files` and `cardFiles`, retaining explicit bank/card types through the shared canonical writer.
  - All three write canonical `document_batches` and typed `documents` through the **same private `writeBatch`** in [lib/bank-statements/store.ts](../../lib/bank-statements/store.ts) — the proof differs, what gets written must not. Bucket: `bank-statements`. **`session_id` NULL marks either the token or the dashboard door**, not missing data; never add NOT NULL. Legacy tables and mirror/backfill functions are retired by the gated release C migration; immutable canonical attempts and historical processing evidence remain.
  - **Why the token door exists — reach, not strength.** On live, 28 of 31 leads are Meta/cohort imports with no `session_id`, so the session door rejected ~90% of the real customer base **in the store**, not merely in the UI, and the table held **zero rows**. It reuses the CIS flow's existing link rather than minting a parallel one because 46 of 47 minted links expired unused: a second web journey for this cohort would multiply the drop-off rather than fix the gap.
- **CIS-document upload** — **TWO doors now**, corrected from "a standalone tokenised page", which was the whole story until the in-flow step shipped:
  - **In-calculator door (files only)** — the `"cis"` step in
    [components/Calculator.tsx](../../components/Calculator.tsx), after lead capture and
    before the bank-statement step. Rich's page 4, for the tax year 6 Apr 2025 –
    5 Apr 2026. POSTs (leadId, sessionId, consent, files) to
    [app/api/cis-documents/statements/route.ts](../../app/api/cis-documents/statements/route.ts),
    which validates the lead+session binding exactly as the bank-statement session door
    does. ⚠️ **It collects NO identity and does NOT claim the token** — it stamps
    `statements_received_at`, so `resolveToken` still reports `valid` and the subbie's
    tokenised link keeps opening both the CIS submission and the repeatable
    bank-statement door. It mounts no `DeclarationGate`.
  - **Token door (identity-bearing)** — [app/upload/[token]/page.tsx](../../app/upload/%5Btoken%5D/page.tsx).
    ⚠️ **Which form this page renders — or whether it renders one at all — depends on
    `TOKEN_JOURNEY_STEPPED`** (`config/token-journey.ts`, default-closed, set on staging
    only, absent from production). Off, it is the **standalone tokenised page** described
    below. On, it renders **no form**: it becomes a redirector to whichever step the
    subbie's artefacts imply (`/upload/[token]/cis`, `/bank`, `/review`, `/questions` or,
    since Stage 4, `/return`), records no station visit itself (see the "stage detail"
    section and the trap below), and the CIS form described here moves to
    `/upload/[token]/cis`. ⛔ **`/return` is the one destination that is not a document
    step**: it is the close, where the subbie sees their watermarked return, saves a card,
    authorises the figure and is charged, then declares and gives their SA100 identity.
    The redirector can send someone there off ONE answered question, which is why that
    page gates on its own figure and never on position — see the corrections entry in
    [CLAUDE.md](../../CLAUDE.md). Links are minted
    two ways, both calling the same `createUploadLink()`: normally from the **admin lead
    detail page** (the CIS documents card → `POST /api/admin/cis-documents/link`,
    session-gated and audited `upload_link_generated`, fail-closed — see CLAUDE.md's
    *Upload links* bullet), or by an ops caller via `POST /api/cis-documents/link`
    (Bearer-gated by `CIS_OPS_TOKEN`), which stays as the break-glass path for when the
    dashboard is dark. The page resolves the token (`valid` / `expired` / `used` /
    `not_found`) and, when valid, renders
    [components/cis-documents/CisUploadForm.tsx](../../components/cis-documents/CisUploadForm.tsx).
    Submitting posts files + personal details + consent to `POST /api/cis-documents/submit`, which
    encrypts the PII (`pgp_sym_encrypt`) and atomically claims the token (single-use, TTL
    from [config/uploads.ts](../../config/uploads.ts)) in the `cis_documents` table via
    [lib/cis-documents/store.ts](../../lib/cis-documents/store.ts). Bucket:
    `cis-statements`.
  - **Document receipt uses `statements_received_at` on every CIS upload door.** The
    legacy `submitted_at` column is backfilled into that field before removal.
    `identity_claimed` separately guards the identity upload's single-use behavior;
    files-only uploads never set it. Listing, counts and download authorization all
    use the same receipt field. UTR/NI are no longer collected or stored.
  - ⚠️ **Both doors write the SAME `cis_documents.files` jsonb array, so every writer
    goes through `mergeStoredFiles`** ([lib/cis-documents/store.ts](../../lib/cis-documents/store.ts)).
    `submitCisDocuments` used to replace the array wholesale, which was harmless only
    while it was the sole writer: on the ordinary journey the calculator records a batch
    first and the tokenised link still opens the identity form afterwards, so a replace
    **deleted** the calculator's entries. And `getCisParseTarget`
    ([lib/cis-documents/parse-target.ts](../../lib/cis-documents/parse-target.ts))
    **prefers this jsonb whenever it is non-empty**, only falling back to the bucket
    listing on an empty array — so a lost entry hides a document that is physically in
    the bucket from the parse route and the admin ParseRunner. The remaining
    read-then-write race (two concurrent calls) is a **documented known limit**, not an
    oversight; closing it needs a SECURITY DEFINER RPC plus a migration.

  **The page carries a SECOND, independent submission — bank statements (above).** It renders for `valid` **and** `used`, and not for `expired`, which is the one asymmetry worth understanding: **single-use is a property of the CIS submission, not of the link**. The CIS half carries name/DOB/address and is claimed atomically; bank statements are explicitly repeatable (one batch per account, many rows per lead), so burning the token on the CIS half would shut a door the subbie was told they could come back through, with no way for them to know a fresh link was needed. `findLeadForUnexpiredToken` therefore consults `token_expires_at` and deliberately **not** `identity_claimed` — expiry is what bounds the repeatable half, and it closes both. **This widens what a leaked link grants**, which is why the `upload_link_generated` audit action's comment records the wider scope.
- **Return-declaration gate** — [components/declaration/DeclarationGate.tsx](../../components/declaration/DeclarationGate.tsx) (four fixed confirmations from [config/declaration.ts](../../config/declaration.ts)) and its endpoint `POST /api/return-declaration` (writes `return_declarations` via [lib/declarations/store.ts](../../lib/declarations/store.ts)) are **mounted and recording real declarations**. This entry used to say the opposite — "merged but not mounted: nothing in the app imports the component" — and that had stopped being true, first at [Calculator.tsx:517](../../components/Calculator.tsx) (the `"declaration"` step, behind `PAPER_POST_FLOW_ENABLED`) and at [CisUploadForm.tsx:227](../../components/cis-documents/CisUploadForm.tsx). The stale claim was not harmless: it says no evidence exists for a compliance gate Aaron required, which is exactly backwards. ⚠️ **UPDATE, 14 Sep 2026:** Stage 1 removed the calculator's own `"declaration"` step entirely — `CALC_STEPS` no longer includes it, so the `Calculator.tsx:517` mount above is gone, and `clampStep` no longer needs to protect a `prepare_return` restore because that step no longer exists in the union either (see [calculator.md](calculator.md)). Re-grepping today, `DeclarationGate` is JSX-mounted in exactly two source files: `CisUploadForm.tsx` and [components/dashboard/PreparedReturnFlow.tsx](../../components/dashboard/PreparedReturnFlow.tsx) — but `CisUploadForm` itself has no production import anywhere (only its own test file), so the one flow verified live today is the dashboard's `PreparedReturnFlow`, gating entry to `PrepareReturnForm`'s hard-coded-`true` declaration payload exactly as before. Grep for the import before repeating either half of this claim — that is the lesson this entry exists to teach, and it just rotted on schedule.
  ⚠️ **UPDATE, 16 Sep 2026 (Stage 4): a THIRD mounter, and it needs no sign-in.** [components/upload/ReturnCloseBody.tsx](../../components/upload/ReturnCloseBody.tsx) renders the gate on `/upload/[token]/return` once the subbie has authorised, and `PrepareReturnForm` behind it once they have declared. So the count is three JSX mounts, two of them with a production import (`PreparedReturnFlow`, `ReturnCloseBody`).
  ⛔ **AND THE ROUTE'S CONTRACT CHANGED WITH IT.** `POST /api/return-declaration` used to read `leadId` straight off the body with **no session and no token** and write "I confirm this return is accurate and I am personally responsible" against it. It now parses the shared `CaseOwnership` discriminant, **refuses 400 without one**, resolves the lead itself (session via `findAdoptableCases`, token via `findLeadForUnexpiredToken`, both 404 on a case the caller cannot prove), and **never reads `body.leadId` anywhere**. Ownership is checked BEFORE the confirmations loop, so a 400-vs-404 split cannot tell a prober whether their token was real. `DeclarationGate`'s `ownership` prop is **required**, deliberately: an optional proof would let a future mounter fall back silently to the hole this closed — which is exactly what `CisUploadForm` was doing, mounting the gate with no lead id at all and writing an attestation attached to no case.

## Statement parsing — wired behind AI_PARSE_ENABLED

**Changing the code-built bank prompt does not change live parsing.** Live batches
pin a published `bank_parse` version in `document_batches.prompt_version_ids`;
publishing a corrected version does not repin an existing batch. Compare the
saved attempt's prompt hash with the active published hash and the batch pin
before retrying. An exceptional one-batch repin needs an exact manifest check
and audit entry, or a retry may resend the file under the same faulty prompt.

**Bank amounts are GBP-only pence.** The parser must classify the statement's
currency before returning numeric balances or transactions. Reject non-GBP,
mixed-currency, or unknown-currency statements with `unsupported_currency`; do
not transcribe foreign amounts as pounds or combine currencies. The
`10-uk-bank-statements` corpus includes synthetic non-GBP and mixed-currency
specimens to keep that boundary covered.

**Assuming balance-only rows use one bank's labels** leaves dated opening and
closing rows in `transactions`. The prompt must describe them by position and
empty payment columns, regardless of wording or date. The parser may tolerate
recognised balance labels at table edges, but must reject ambiguous no-amount
rows rather than silently dropping a possible payment. See the 23 October 2026
incident in [corrections-log.md](../../docs/corrections-log.md).

**API cost evidence:** both Anthropic transports use `createTrackedMessage` with
server-resolved lead/document/batch attribution. Each physical SDK attempt has
one `ai_api_requests` row; capture usage before response validation. A missing
ledger withholds dispatch, while failed post-send finalisation leaves pending
unknown usage and must never cause a resend. Proposal usage is duplicated per
merchant and is not a billing source. See [the runbook](../../docs/ai-processing-costs.md).

[lib/statement-parse/](../../lib/statement-parse/) turns a statement into structured data and then independently proves the transcription is arithmetically complete. The library itself stays **pure** — no network, no secrets, no `server-only`. The transport lives outside it in [lib/anthropic/](../../lib/anthropic/), reached through **two** admin routes — `POST /api/admin/bank-statements/[batchId]/parse` for bank statements **and credit-card statements** (see below) and `POST /api/admin/cis-documents/[documentId]/parse` for CIS statements — both gated by the same `AI_PARSE_ENABLED` ([config/ai-parse.ts](../../config/ai-parse.ts)), which is unset (off) by default but is now set in both staging and production. Both routes are admin-triggered only, with no automatic trigger on upload — that is separate, unbuilt work (see the design spec's §3/§7). Parsed output lands in `parsed_statements` for bank **and** credit-card statements (one table, `parsed_statements.source_type` and `.parsed`'s widened union tell them apart — see below) and `parsed_cis_statements` for CIS statements. A parsed figure now reaches exactly ONE customer surface: `/dashboard/questions` renders each transaction's amount and narrative alongside its category question ([components/dashboard/QuestionRunner.tsx](../../components/dashboard/QuestionRunner.tsx), [components/dashboard/GroupLines.tsx](../../components/dashboard/GroupLines.tsx)) — deliberately, since Aaron's sign-off on per-merchant-group confirmation (below) is conditional on the subbie being able to see the individual payments behind a group before answering for it. That is showing the subbie their own transcribed data to check, not stating a return figure — the distinction the `Proposal`/`Confirmed` brand exists to hold open.

**A third document family — credit-card statements (2026-09-08).** A card statement's
arithmetic identity is **inverted** against a bank statement's: `opening + moneyIn −
moneyOut = closing` for a bank statement, `previous + purchases − payments = new` for a
card (see the fifth trap in [CLAUDE.md](../../CLAUDE.md)'s "wrong tax return that
reconciles perfectly" list). Mapping a card onto the bank field names would reconcile
and invert every figure at once, so the card family has its **own** type
(`ParsedCardStatement`, `purchasePence`/`paymentOrCreditPence` — distinct names on
purpose, see [types.ts](../../lib/statement-parse/types.ts)), its own prompt and JSON
schema ([card-statement.ts](../../lib/statement-parse/card-statement.ts)), its own
single-statement gate (`reconcileCardStatement`) and chain gate
(`reconcileCardBatch`), and its own transport door (`sendCardStatementForParse`,
[lib/anthropic/parse-statement.ts](../../lib/anthropic/parse-statement.ts)).
`runParseFile` ([lib/bank-statements/pipeline.ts](../../lib/bank-statements/pipeline.ts))
selects transport, parser, gate and the recorded `sourceType` from **one** literal per
family (`PARSE_FAMILY`), read once — see that constant's own doc comment for why it is a
locality improvement, not a type-safety one (only the parser↔gate pairing is a compile
error; a mismatched transport door or a mismatched recorded `sourceType` compiles clean
and is caught by `pipeline.test.ts`'s "family dispatch" suite, proven by mutation
testing). ⚠️ **This dispatch had no caller for one commit** — the card prompt and gate
were built (Task 3 of this feature) before `runParseFile` was taught to use them (Task
10, added after controller review found the gap): until then every file, card included,
was transcribed with the bank prompt and reconciled on the bank identity.

⚠️ **The identity check is two-sided, and DELIBERATELY asymmetric.** The card contract's
`documentKind` is **required** — the model must say what it read, and an answer other
than `"credit_card_statement"` refuses with `source_mismatch` rather than transcribing
anyway. The bank contract's `documentKind` is **optional** — refusing only when the
model states one AND it contradicts the zone. The bank path is **live in production**;
making its field required would fail every live bank parse the first time the model
omitted it, for a check the bank side never needed before this feature. Never "tidy" the
bank side into a required field to match the card side — the asymmetry is the point, not
a gap.

⚠️ **No card statement has ever been parsed.** The card family has never met a real
document. `ANTHROPIC_API_KEY` is proven non-empty in both environments (see the flag-state
note in [CLAUDE.md](../../CLAUDE.md)), which proves length, not validity, and quibo-live
has run zero parses of any kind — so the first real card parse in production is also the
first proof the card prompt works.

**The parse routes now have a UI trigger.** `components/admin/StatementParseRunner.tsx`
sits in the Bank statements card on `/admin/leads/[id]` and drives
`POST /api/admin/bank-statements/[batchId]/parse` **one file at a time** (never
concurrently — twelve sequential Opus calls exceed Cloudflare's ~100s origin timeout),
then calls `.../chain` once for the batch verdict. It renders only while
`AI_PARSE_ENABLED` is set, matching the routes' own 404.

Per-file state comes from `parsed_statements` on page load via
`summarizeParsedFiles` ([lib/bank-statements/parsed-status.ts](../../lib/bank-statements/parsed-status.ts)) —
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
`runCategorize` **directly and take no lease**. So:

- **What IS true:** two automatic hops cannot hold the same live claim. The shared
  guarded model begin now also serialises bank/card/CIS **parse transmissions** by
  lead, family, and SHA-256 across Queue, legacy HTTP, and admin routes. An uncertain
  earlier request records a hold; staff review can grant one audited retry permit.
- **What this does not cover:** `runCategorize` keeps its own admin concurrency
  limit. The old 409 read check alone is still not a transaction lock for that step.

The categorisation gap remains because the admin fallback does not claim the
automatic step lease. The shared parse guard closes the model-disclosure race
without making that admin fallback take a pipeline lease.

The lock also has an expiry (`PIPELINE_LEASE_TTL_MS`, fourteen minutes), so a crashed runner
cannot hold a step forever against a **later automatic attempt** at it — not against the
admin fallback, which was never lease-gated.

⚠️ **BOUNDED RETRY NOW EXISTS, AND IT RETRIES DISPATCH GAPS ONLY.** This entry used to
say "what is still not built: automatic retry — a dropped or failed automatic step ends
that run, and nothing retries it on its own". Half of that is now false, and the halves
must not be collapsed:
- **A FAILED PARSE IS STILL NEVER RE-RUN, BUT `nextStep` IS NO LONGER "UNCHANGED" (15
  Sep 2026).** The retry rule was and is right: a `failed` file's parse is never
  automatically resent, because re-sending is a fresh, irreversible disclosure of a
  customer's document to a third-party processor and a password-protected PDF fails
  identically every time — that half still holds exactly as written. What changed is
  whether a `failed` file stops the RUN rather than just its own re-send: `nextStep`
  used to check `statuses.some(kind === "failed")` and stop the whole batch on any hit;
  that check is gone, and a `failed` file now only blocks its own document family (see
  "An unreconciled statement…" above), so a sibling family that reconciled and chains
  still runs through to categorise. `no_file` is the one status that stays
  unconditionally terminal — it carries no `source`, so it can never be a per-family
  question.
- **A DROPPED HOP IS NOW RECOVERED.** It was over-broad about *transport*: nothing about
  the batch changes when a dispatch is lost, so `resumeBatch`
  ([lib/bank-statements/pipeline-resume.ts](../../lib/bank-statements/pipeline-resume.ts))
  re-dispatches from the batch's current hop. It never chooses a step — `nextStep` still
  does, inside `advancePipeline` — so the no-retry rule is preserved by delegation.

**The hop it resumes from is the CLAIM ROW COUNT**, which is the same number the
`batch_steps` cap counts, so a resumed chain converges on
`MAX_PIPELINE_STEPS_PER_BATCH` instead of looping. Its caller is a scheduled sweep
(`POST /api/internal/statement-pipeline/sweep`), driven by a **Cloudflare cron
trigger** declared per environment in [wrangler.jsonc](../../wrangler.jsonc)
(`"triggers": { "crons": ["* * * * *"] }`). OpenNext generates a `fetch`-only Worker
entry, and a cron declared without a `scheduled()` handler fires into nothing while
reporting success — that premise still holds — but [worker/index.ts](../../worker/index.ts)
takes ownership of the entry rather than deploying OpenNext's generated one, adding the
`scheduled()` handler the cron needs. So the cron is not handler-less: the entry is
ours precisely so it has one. (This replaced an earlier GitHub Actions schedule whose
target lived in a single repository variable, unable to cover both environments at
once — see [docs/deployment.md](../../docs/deployment.md).)

⛔ **The sweep's candidate set is batches with AT LEAST ONE CLAIM ROW, and that is a
safety boundary.** Scanning `bank_statement_uploads` instead would pick up every batch
ever uploaded — including every one from before automation existed — and drive each to a
model. A batch the pipeline never started is not stalled; it is untouched. The
consequence: a batch whose hop 0 was never accepted is invisible to the sweep, and stays
covered by the existing kickoff alerts and the admin fallback.

⚠️ **`resumeBatch` reports `not_configured` rather than `dispatched` when `BASE_URL` or
`PIPELINE_TOKEN` is unset**, because `dispatchNextHop` returns `void` and degrades to a
logged no-op — indistinguishable from success to its caller. Without that branch the
sweep would count resumes that never left. It was written against production's own state
between #512 (flag set) and #516 (secret set and proven); **production is now fully
configured**, so it is no longer the branch production takes — but the state it guards is
a *configuration* state rather than a moment, and local dev, a fresh environment and a
rotated-away secret all still reach it.

See [CLAUDE.md](../../CLAUDE.md)'s Document Intake pipeline table for how the lock is
used by the automatic trigger.

⚠️ **This paragraph used to continue "a reconciled batch still feeds no return figure in
practice: `lib/recompute/` now exists, but nothing mounts it, and its turnover input has
to come from the CIS side that is not yet wired." BOTH HALVES ARE FALSE**, and the second
half is false in the dangerous direction, so neither should be repeated:

- **`lib/recompute/` IS mounted.** `app/dashboard/questions/page.tsx` renders
  `AuthorizationFlow` once `buildQuestions` returns empty, and `POST /api/dashboard/authorize`
  recomputes server-side and snapshots the figures into `return_authorizations`.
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
| [card-statement.ts](../../lib/statement-parse/card-statement.ts) | Card prompt, response validation, balance gate, chain — the inverted identity, kept separate on purpose |
| [cis-statement.ts](../../lib/statement-parse/cis-statement.ts) | CIS prompt, response validation, deduction gate |
| [types.ts](../../lib/statement-parse/types.ts) | Domain types and the `Reconciled<T>` brand |

**The four decisions that carry the integrity story** — read these before changing anything in that directory:

1. **Exact integer pence, never floats.** The gate is an *equality* check, so float drift decides pass/fail rather than merely blurring a figure. This is what makes **zero tolerance** affordable: with floats you are forced into an epsilon, and an epsilon is exactly what lets a small genuinely-missing transaction through. Amounts therefore cross the wire as JSON **strings** — a JSON number is IEEE-754 the instant `JSON.parse` touches it.
2. **The model is never told the reconciliation rule.** A model that knows `opening + credits − debits = closing` will *satisfy* it, inventing the line that closes the gap, and the result arrives looking like success. `RECONCILIATION_LEAK_MARKERS` in protocol.ts plus a test per document type enforce this.
3. **Forbidding invention requires providing an alternative action** — hence `unreadable[]`. "Be complete" and "don't guess" are contradictory without an escape hatch, and completeness wins. A declared gap fails the gate *even when the arithmetic balances*, because that means the model silently absorbed it.
4. **The document's own columns, not a signed amount.** Separate `moneyIn`/`moneyOut`, mirroring the printed statement — see the sign warning on `BankTransaction` in [lib/bank-feed/types.ts](../../lib/bank-feed/types.ts).

**Four gates.** A bank statement reconciles on its running balance (tolerance zero): `opening + moneyIn − moneyOut = closing`. A card statement reconciles the same way structurally but on its **inverted** identity: `previous + purchases − payments = new` — a separate gate (`reconcileCardStatement`), never the bank one fed card figures. Both kinds additionally **chain** as a batch: each statement's closing/new balance must be the next one's opening/previous balance, *and* the periods must join up — the two are complementary, because a missing month whose transactions net to zero leaves the balances matching and only the dates reveal it (`reconcileBankBatch` / `reconcileCardBatch`). A CIS statement has no running balance, so it checks the two identities printed on its face: `liable === gross − materials − signed non-CIS adjustment` (exact) and `deducted === liable × rate` (±1p for contractors' rounding conventions). The CIS gate is a **misread detector, not a recomputation** — the contractor's printed figure is what they reported to HMRC and is never overwritten.

An unreconciled statement cannot reach a downstream step: `reconcile*()` is the only thing that can mint a `Reconciled<T>`, so passing raw parse output to a function that demands one is a **compile error** — that has not moved, and cannot: it is enforced at compile time, not by convention.

⚠️ **What DID move, 15 Sep 2026, is the unit this used to also protect at the batch level — read the difference precisely, because it is the whole of the "partial categorisation" plan.** Before, `assessBatchForGrouping` computed ONE verdict over the whole batch, so one unreconciled statement anywhere in it meant nothing in the batch reached categorisation: an unreconciled bank statement blocked a perfectly good credit-card chain sitting right next to it. It now computes a **per-family** verdict (`BatchGroupingVerdict`, carrying `chains` and `blocked`, in [parsed-status.ts](../../lib/bank-statements/parsed-status.ts)): a family — bank or credit card, keyed on `FileParseStatus.source` — is usable only when every one of ITS OWN files reconciled and ITS OWN chain joins, and a blocked family no longer discards a family that did. Categorisation runs on the usable chains alone; a blocked family's statements never enter a `chains` array (`BlockedFamily` carries no statements at all, so the compile-time guarantee above still holds one layer in — a blocked family cannot leak by construction, only by a classification mistake one step earlier). **Two statuses stay batch-wide blockers, unchanged:** `unparsed` and `no_file` still block the whole batch, because neither carries a `sourceType`, so there is no family to attribute either to — guessing one from a filename or a file's position is exactly the shortcut this plan's Ruling 3 forbade.

⚠️ **Do not read any of this as a gate moving.** No tolerance was introduced anywhere in this change (`git diff origin/develop -- lib/statement-parse/` is empty for the whole branch that produced it — the reconciliation library itself is untouched), and no figure is derived differently: a blocked family is simply absent from what reaches categorisation, an under-claim, never the over-claim or double-count the per-statement gate exists to catch.

**A partial verdict now reaches the customer, deliberately — never silently.** `loadCaseProposals` ([lib/live-questions/case-proposals.ts](../../lib/live-questions/case-proposals.ts)) gates on this same verdict and used to refuse to return anything unless every family was usable, because showing a partial set "with nothing on the screen to say so" would ask a subbie to confirm an understated spend without knowing it was understated. That refusal is gone: a lead with good bank statements and failed card statements is now asked to confirm expenses with their card materials and fuel missing — the behaviour this plan exists to deliver, not a regression of it. The clause the old refusal protected has not been dropped, only relocated: `BlockedDocumentsNotice` ([components/dashboard/BlockedDocumentsNotice.tsx](../../components/dashboard/BlockedDocumentsNotice.tsx)) is mounted on **both** question doors (`/dashboard/questions` and `/upload/[token]/questions`) and names the excluded family whenever `verdict.blocked` is non-empty. Describe the two together, never one without the other — a partial set with no notice mounted is the exact failure the old refusal existed to prevent.

**The admin lead page now distinguishes a partial categorisation from a fully held one.** `lib/admin/lead-detail.ts`'s `chain` field gained a `"partial"` member alongside the existing `"held"` — both are categorisable states (`parse.chain !== "held" && parse.chain !== "partial"` is the one guard that treats them alike), but `"partial"` means `verdict.blocked` named at least one excluded family while another family still produced proposals, so an operator reading "held" can no longer mean "produced nothing".

⛔ **THE OPS STALL ALERT IS GONE, AND WITH IT ALL AUTOMATIC PIPELINE MONITORING (Sep 2026).** `lib/ops/notify.ts` and every one of its ~25 call sites were deleted with the rest of the SMS notifications. A stalled batch, a blocked family, an exhausted hop ceiling and a dropped dispatch are now visible **only** in `console.error`, and a Worker's console is gone in minutes without Logpush — so nothing tells a human that a subbie is stuck one step short of paying. Finding one means opening `/admin`.

⚠️ **Why it went, and WHICH branch actually looped — the obvious answer is the wrong one.** The every-minute sweep cron calls `resumeBatch` on every batch with a claim row in the last 24 hours. The tempting culprit is the hop-ceiling branch, but that was **already guarded**: #537 (11 Sep) added the one-minute cron and the `stepCount < MAX_PIPELINE_STEPS_PER_BATCH` candidate filter in the same commit, so an exhausted batch was never re-selected on production.

⛔ **The branch that looped was `dispatch_failed`/`hop_not_scheduled`, raised by `dispatchNextHop` from inside `resumeBatch`, and it looped BECAUSE A FAILED DISPATCH WRITES NO CLAIM ROW.** `stepCount` therefore freezes below the ceiling, the ceiling filter can never retire the batch, and the sweep re-attempts it every minute for the whole 24-hour scan window: ~1,440 attempts, each formerly an SMS. The September bill was 8,000+ messages and $500+. The general lesson is worth more than the incident: **a ceiling only bounds a retry if the failing path increments the thing the ceiling counts.**

✅ **Closed by `PIPELINE_RESUME_GIVE_UP_AFTER_MS`** (30 minutes, [config/auto-pipeline.ts](../../config/auto-pipeline.ts)), applied in `listStalledPipelineBatches` as an upper bound on quiet time alongside the existing lower one. A batch making no progress for half an hour stops being a candidate and the admin fallback owns it. **Do instead:** any replacement alert still needs its own throttle or dedupe keyed on (batch, reason), and note the customer-facing half already survives — `BlockedDocumentsNotice` still names every blocked family on both question doors.

CIS parsing deliberately extracts **no identity fields** — no subcontractor UTR, NI, name or address. UTR/NI are not collected as app properties, and every field named in a prompt is a field sent to a third-party model (UK GDPR Art. 5(1)(c)).

> ⛔ **The DPA is in place; both the bank-statement and categorisation transports are wired.** Anthropic's DPA is
> incorporated by reference into the Commercial Terms and carries the EU SCCs plus the UK IDTA —
> evidence and the recurring sub-processor check live in [docs/anthropic-dpa.md](../../docs/anthropic-dpa.md).
> Anthropic is listed in [config/subprocessors.ts](../../config/subprocessors.ts) as **`active`** —
> [test/subprocessors-gate.test.ts](../../test/subprocessors-gate.test.ts) enforces that it stays in
> sync with whatever transport exists. Optional but recommended first: zero data retention (see the doc; note a
> ZDR org must parse with an Opus- or Sonnet-tier model, as Fable 5 requires 30-day retention).
> This applies equally to categorisation below — it is the same one-model-vendor posture, not a
> second thing to track.

## Traps


Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Calling `createUploadLink` without first asking `findActiveTokenForLead`** — it mints unconditionally. There is no "get or create": every call on a lead that already holds a live token produces a **second** live 90-day credential, and because `findActiveTokenForLead` returns only the most recently created row while `revokeUploadLink` is keyed on the lead id, the older one becomes unreachable but stays open. Stage 2 ("one lead per email", 15 Sep 2026) removed the *caller* that did this on the web capture path and taught `lib/leads/return-link.ts` to reuse first and mint only when there is none — **it did not change this helper**, so the next caller wired without that check reintroduces the duplicate-token half of the bug on its own. Nothing reports it: both tokens work, and the surplus one simply sits in `cis_documents` unreferenced. **Do instead:** ask `findActiveTokenForLead` first and mint only on null, the way `sendReturnLink` does; if you need to know whether *this* call generated a credential (for an audit row, say), keep the mint result in its own variable rather than collapsing it into the token.

- ⛔ **Rebuilding an "I have no CIS statements" control of any kind** — there were two,
  and BOTH were removed on 21 Sep 2026 (Gabriel: *"Remove this button and keep the
  dropzone uploader optional, as it already is, just like the credit card statements
  uploader"*). The one on `DocumentUploadCard` swapped the CIS drop zone for a "skipped"
  panel AND recorded `cis_skipped_at`, so the panel returned on every later visit: a
  subbie who pressed it once and then found a statement had **no way back to the zone**.
  `CisSkipButton` was the other, and it had already been dead — its mount sat inside
  `CisStepBody`'s NON-stepped return behind `stepped &&`, which the `if (stepped)` above
  has already taken, so it could not render on either branch. All three families are
  simply optional now: declining is pressing send with nothing in that zone, which needs
  no record. **Do instead:** if a station ever needs to know someone has nothing to send,
  derive it from what they did, never from a stored flag that outlives the moment. The
  two arrival markers (`submitted_at` / `statements_received_at`) documented above stay
  the only CIS evidence.
  - ⚠️ **THE `cis_skipped_at` CHAIN IS GONE FROM THE CODE (22 Sep 2026), BUT THE
    COLUMN IS STILL THERE.** `recordCisSkip`, `cisSkippedAt`, `loadCaseArtefacts`'s
    sixth count and `JourneyArtifacts.cisSkipped` were deleted together, in one pass,
    because they were a single type-checked chain: removing any one alone is either a
    compile error or a silently half-dead path. `cis_documents.cis_skipped_at` itself
    was deliberately **not** dropped — it holds real staging rows, a drop is
    irreversible, and `develop -> main` migrates quibo-live unattended — so
    `20260922120000_cis_documents_skipped_at_retired.sql` rewrites its comment to say
    so instead. **Do instead:** treat a surviving column with a RETIRED comment as
    unreadable history, never as a value waiting for a reader; dropping it is its own
    deliberate migration.
  - ⚠️ **The station half of the old trap was ALREADY stale before this.** There is no
    `cis_documents` station: the five-station rail (#586) collapsed the document stations
    into one `documents`, and `hasArtifact("documents")` is `statementBatchCount > 0` —
    **bank statements only**. So no skip marker was needed to pass the station even
    before the control went, which is why removing it strands nobody.

- **Passing a handler to `CisStatementUploadForm` from a Server Component to get its skip
  button** — the `onSkip` prop is real and renders "I'll do this later", which makes it
  look like the intended door. It is not reachable from any `/upload/[token]` page: those
  are Server Components, and any function prop throws at render as the masked React
  error #441, which neither `tsc` nor the jsdom suite can see because the tests render
  the form directly rather than across an RSC boundary. ⚠️ **This used to end "Do
  instead: mount `components/upload/CisSkipButton.tsx`", which is now advice to mount a
  DELETED file** — see the entry above. **Do instead:** nothing. There is no skip control
  to reach, and `onSkip` is a prop with no remaining caller rather than a door you are
  failing to open.

- **"Helpfully" telling the statement-parse model what the reconciliation gate checks** — adding `opening + money in − money out must equal the closing balance` to a prompt in [lib/statement-parse/](lib/statement-parse/) reads like an accuracy improvement and is the one edit that destroys the whole design. A model that knows the identity will **satisfy** it, inventing the transaction that closes the gap — so the gate passes, the figures look complete, and a fabricated expense lands on a tax return. Independent verification only works while the verifier's rule is unknown to the producer, which is why the prompt states absolute prohibitions ("every number must be printed on the document") and never a relationship between figures. Nothing about the output *looks* wrong when this breaks — that is the danger. `RECONCILIATION_LEAK_MARKERS` in [lib/statement-parse/protocol.ts](lib/statement-parse/protocol.ts) plus a "NEVER states the reconciliation rule" test per document type now fail CI on any such phrase; the marker list has its own non-empty test, because emptying it would make those assertions pass vacuously. Related trap in the same directory: reintroducing float money (`Math.round(parseFloat(s) * 100)`, or amounts as JSON numbers) silently forces a tolerance onto an equality check, and a tolerance is exactly what lets a small genuinely-missing transaction through.

- **Trusting `parsed_statements.outcome` as the answer to "did this file parse?"** — the
  column is a snapshot from whenever the row was written, and the `Reconciled<T>` brand
  cannot survive jsonb, so a stored `reconciled` may disagree with what the gate says
  today. Worse, the table is **append-only**: a retry that dies at the signed-URL mint
  writes a `failed` row with `parsed: null` *after* a good attempt, so a naive "latest row
  per path" drops that file out of the batch entirely — neither reconciled nor unparsed,
  silently vanishing from a tax year. Both rules now live in one place,
  `summarizeParsedFiles` ([lib/bank-statements/parsed-status.ts](lib/bank-statements/parsed-status.ts)),
  shared by the chain route, the admin lead page and the parse route's re-transmission
  guard — because a second surface with its own copy would drift, and what it would drift
  about is whether to send a customer's bank statement to a third party again. Related:
  `parsed_statements.detail` **does** contain a transcribed balance despite its old comment
  swearing it never would; that is acceptable in that table only (the sibling `parsed`
  column holds the whole transcription) and must never be copied into
  `admin_audit_log.metadata`, whose no-figures rule is real.

- **Renaming `ParsedCardTransaction`'s money fields to match the bank ones, or merging the
  two statement types into one** — both read as tidying and each re-opens the inversion.
  `purchasePence`/`paymentOrCreditPence` are deliberately NOT `moneyIn`/`moneyOut`: a bank
  statement closes on `opening + moneyIn − moneyOut = closing`, a card on `previous +
  purchases − payments = new` — the two identities are **inverted**, so a shared field name
  would let a card statement satisfy the bank gate while recording every purchase as
  income and the bill payment as an expense. The distinct names make the wrong reading a
  type error rather than a convention to remember; see the warning on
  `ParsedCardTransaction` in [types.ts](../../lib/statement-parse/types.ts) and the fifth
  trap in [CLAUDE.md](../../CLAUDE.md)'s reconciling-return list.

- **Requiring the bank contract's `documentKind`, "to match the card side"** — the two are
  asymmetric on purpose. The card contract requires it and refuses unconditionally on a
  mismatch, because the card family is brand new and has never faced a real document. The
  bank contract takes it as optional, refusing only when the model states one AND it
  contradicts the zone, because the bank path is **live in production** and a required
  field would fail every live bank parse the moment the model omitted it — for a check the
  bank side never needed before credit-card intake existed. Tightening the bank side to
  match breaks a working path to guard against a risk the card side, not the bank side,
  actually carries.

- **Reading "a failed file blocks the batch" as still true** — it stopped being true on
  15 Sep 2026. A family is usable when every one of ITS files reconciled and ITS chain
  joins, and a blocked family no longer discards a usable one. What did NOT change: no
  tolerance was introduced, no figure is derived, and `unparsed`/`no_file` still block
  batch-wide, because neither carries a `sourceType` to name a family with. **Do
  instead:** read `assessBatchForGrouping`'s verdict, which now carries both the usable
  `chains` and the `blocked` families.

- **Counting parsed files or the first proposal to answer "has AI Review finished?"** —
  one account can have proposals while another account or CIS upload is still being read.
  **Do instead:** use `loadAiReviewCompletion` and the shared `isAiReviewComplete`
  predicate over every active upload and live job. Unknown merchants are safe exclusions
  under "Not counting as expenses", not unfinished jobs. Gate Questions routes, writes,
  links and restored browser pages on that same result.

- **Writing copy, for a customer or for an operator, that asserts more than the code
  established** — this branch produced four separate instances in six tasks, so it is the
  trap of this area rather than a one-off: a failed row's headline said "we couldn't read
  this one" above a sentence explaining we had read it fine and only needed the summary
  page; the `generic` reason blamed the document for `transport_failed` and
  `file_unavailable`, which are our own failures; `wrong_document` said "this is not a
  statement" when its recon code also fires on a malformed model response about a
  perfectly good one; the ops SMS said the pipeline had stopped for the one reason that
  does not precede a stop. Each reads as harmless wording, and each sends a real person to
  do the wrong thing — the customer-facing ones send them to re-upload a document that
  was never the problem. **Do instead:** for every sentence, name the exact state that
  produces it and check the sentence is true in ALL of them, not just the one you had in
  mind. Where a code covers several causes, say the narrower true thing ("we could not
  tell what this is") rather than the wider likely one.

> The categorisation, live-questions, recompute and second-check traps moved to
> [expense-pipeline.md](expense-pipeline.md) on 7 Sep 2026 — they load with that code instead.

## Statement parsing — stage detail

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026. CLAUDE.md keeps the flag-state table, the
> two type-level invariants and the traps that produce a wrong-but-reconciling return.

⛔ **THE TOKENISED JOURNEY HAS ONE DOCUMENTS PAGE AGAIN, IN BOTH WORLDS, SINCE 22 SEP 2026 — and "TWO document pages since 14 Sep 2026 (#557)" is the claim most likely to be repeated from memory here, because it was true for eight days and this paragraph asserted it.** The split existed to give the rail's TWO document stations a page each; the five-station rail (#586) collapsed those into one `documents` station, which left the split with no reason and left production unable to take bank or credit card statements on the page every captured subbie actually lands on. Both worlds now render the same `DocumentUploadCard` (three zones: bank, CIS, credit card) through one `CisStepBody` with one layout and no `stepped` prop.

**What the flag still decides is only WHICH URL serves that page, and where it points afterwards** (`TOKEN_JOURNEY_STEPPED`, `config/token-journey.ts`, default-closed in code and set per environment; the production `/documents` route was observed serving on 22 Oct 2026):

- **Flag off:** [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx) IS the Documents page. `/upload/[token]/documents` redirects there so a link sent while the flag was on keeps working.
- **Flag on:** `/upload/[token]` is a state-aware redirector; the Documents page is `/upload/[token]/documents`. `/upload/[token]/return` closes the journey.
- **`/upload/[token]/bank` is a REDIRECT IN BOTH WORLDS**, not a page: to `/upload/[token]/documents` with the flag on and `/upload/[token]` with it off. It keeps old texts, bookmarks and open tabs working, which is the only reason the route still exists. ⚠️ Its token check stays ABOVE the redirect (a redirect is an answer, so bouncing an unknown token onward would confirm the route), and it records NO station visit (`redirect()` throws, so that would count an arrival nobody saw).

The `/cis` route gained a durable "I have no CIS statements" control writing `cis_skipped_at`, **lost it again on 21 Sep 2026** — all three drop zones are simply optional now — and lost the whole `cis_skipped_at` chain on 22 Sep 2026; see the trap below.

⚠️ **CONSOLIDATION COST THE MULTI-ACCOUNT FORM ON THIS JOURNEY, DELIBERATELY.** `StatementUploadForm` stacks several accounts on one page and posts each as its own batch carrying its own `accountLabel` and period; `DocumentUploadCard` posts ONE unlabelled batch per door. So a token-journey batch now has `account_label` NULL (as `AddMoreStatements`'s popover already did) and every bank file in a send shares the one `MAX_STATEMENT_TOTAL_MB` ceiling rather than getting one per account. **Do instead:** send in rounds — the card's "Send more statements" control reopens all three zones after a send, which is what replaced "Add another account". Nothing downstream reads `account_label` for a figure; it is display only (the admin batch table and the dashboard's document grouping).

⛔ **THE CLOSE IS WHERE THE MONEY IS, AND IT NEEDS NO SIGN-IN.** `/upload/[token]/return` shows the return we prepared as a **watermarked preview** (`POST /api/upload/return-preview` → `fillPreviewReturnPdf`: `PREVIEW: not for filing` on every page, identity stripped twice, and no name at all since `LeadStore` exposes no name reader), takes a card (`POST /api/billing/setup-intent` on the token proof), authorises the figure and charges the filing fee (`POST /api/dashboard/authorize` on the token proof), then runs the declaration gate, the SA100 identity form and the clean return, all on that one page. Its gate is `TOKEN_JOURNEY_STEPPED` **and** `PAPER_POST_FLOW_ENABLED` **and** `EXPENSE_TAXONOMY_SIGNED_OFF`, and deliberately **not** `CUSTOMER_DASHBOARD_ENABLED`. ⚠️ The preview route checks only the last two, so in production it serves a stamped preview while the page that would show it 404s. ⚠️ **The page gates on the FIGURE, never on position** (the redirector reaches `form` off one answered question) **and on the preview having actually rendered**, because that route refuses in three places — `turnover_above_short_form_limit`, `net_loss`, `unsupported_form_year` — which neither the page's own gate nor the authorise route can see. Offering a card for a document `/api/prepared-return` would then refuse is the most damaging possible moment to refuse. Between them they hand source documents over as **files + metadata only** at the point of upload (the two CIS arrival markers: the CIS-document-upload bullet above; the full door count: [CLAUDE.md](../../CLAUDE.md)'s Document Intake section). ⚠️ **The calculator had its own versions of both** — a bank-statement step and an in-flow `"cis"` step, inside `components/Calculator.tsx` — **until Stage 1 removed them, 14 Sep 2026**: `CALC_STEPS` no longer includes either, so these tokenised pages are now the only route in for both file kinds, in either world. Bank statements' ownership type still carries **three** proofs — this used to say two:
a calculator session (now unconstructed in production, for the same reason), that upload token, or a signed-in customer's own verified
`findAdoptableCases(profile.email)` match via `POST /api/dashboard/bank-statements/submit`
(`session_id` NULL marks either the token or the dashboard door, since neither has a
calculator session to bind to). The token door exists because 28 of 31 live leads are Meta/cohort imports with no session, so the session check rejected ~90% of real customers **in the store**, leaving `bank_statement_uploads` empty; it reuses the CIS link rather than minting a second one because 46 of 47 minted links expired unused. The dashboard door exists for the mirror-image gap: a returning signed-in customer has neither the anonymous calculator session nor a staff-minted link, so before it shipped `/dashboard` had nowhere to send a second upload from. Parsing and categorisation are separate, flag-gated steps downstream of that upload (see the table below) — neither feeds back into the calculator estimate, which stays a single-pass figure computed before any document is read. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). The return-declaration gate **is mounted** in the dashboard's `PreparedReturnFlow` (behind `PAPER_POST_FLOW_ENABLED`) — the calculator's own `"declaration"` step is gone since Stage 1 (14 Sep 2026), see the entry above — so `return_declarations` carries real records. Past that gate, the prepared return ends in **ONE page carrying both ways to file** ([ReturnReadyView](components/file-help/ReturnReady.tsx)): the printed SA100 + SA103S to sign and post, and a box-by-box online handover to type into the subbie's own HMRC account, next to HMRC's own sign-in link (`POST /api/prepared-return?format=boxes` → [lib/filing/online-handover.ts](lib/filing/online-handover.ts)). ⚠️ It was a **route choice** — a screen that made the subbie pick print or online before showing either — until 9 Sep 2026, when Rich's page 8 ("page with everything in it - hmrc form with hmrc link + download") collapsed it. Do not reintroduce the fork without taking it back to him. The two deadlines are the reason both routes are shown at all and they are **config, not prose** — `SA_PAPER_FILING_DEADLINE` / `SA_ONLINE_FILING_DEADLINE` in [config/hmrc-boxes.ts](config/hmrc-boxes.ts), statutory for the form year and to be bumped with it. Both routes are reshaped from the **same** `prepareSa103sReturn` call — no figure is recomputed for either — and both sit behind `PAPER_POST_FLOW_ENABLED` with **no second flag**. The handover sends **no identity or bank detail to the browser**: `onlineHandoverFrom`'s return value is a PII allow-list, built field by field, because `PreparedReturn` carries the subbie's name, UTR, NI number, date of birth, address and bank details and this payload goes straight to the client.

**Current state of the pipeline** — status only:

| Stage | State |
| --- | --- |
| Statement parsing ([lib/statement-parse/](lib/statement-parse/)) | Pure library, wired behind `AI_PARSE_ENABLED` ([config/ai-parse.ts](config/ai-parse.ts)), which is unset (off) *in code* but **now SET in both staging and production** (12 Aug 2026). **No longer "admin-triggered only" — that statement is now false.** A customer's upload can now drive parse and categorise with no operator click at all, via the legacy HTTP hop or the durable Queue consumer selected by `DURABLE_STATEMENT_QUEUE_ENABLED`, both behind `AUTO_PIPELINE_ENABLED` ([config/auto-pipeline.ts](config/auto-pipeline.ts)); the trigger is hooked into `writeBatch` ([lib/bank-statements/store.ts](lib/bank-statements/store.ts)) so all three upload doors reach it. **`AUTO_PIPELINE_ENABLED` is off in code, but SET to `"true"` in BOTH the `production` and `preview` blocks of [wrangler.jsonc](../../wrangler.jsonc)** (checked 14 Sep 2026) — this used to say "still unset in production", which stopped being true when it was flipped there too (10 Sep 2026); uploads now drive the chain unattended in both environments. ⚠️ For the legacy HTTP path, the flag alone is not enough: `kickOffStatementPipeline` reads `BASE_URL` and `PIPELINE_TOKEN` and returns early if either is missing, so an unset token leaves the journey exactly as manual as before — fail-safe, never an unauthenticated POST, but no automation either. Set it with `npx wrangler secret put PIPELINE_TOKEN --env preview` **from a real terminal**, because with no TTY `wrangler secret put` reads stdin and uploads an empty string while still printing success (see [.claude/rules/document-intake.md](.claude/rules/document-intake.md)'s "concurrency is now locked" note for the lease that serialises automatic runs against each other). The admin route **remains as the fallback**; its model-send boundary now uses the same guarded ledger begin and processing hold as automatic runs. `ANTHROPIC_API_KEY` is **present by name in BOTH environments** (`wrangler secret list`, checked 18 Aug 2026) — so the older "production is inert until the secret is set" line is wrong, but a listed **name is not evidence of a non-empty value**: a non-interactive `wrangler secret put` uploads `""` and still prints success, and only `readEnv`'s `length > 0` check notices (503 `not_configured`). A secret cannot be read back, so **prove it behaviourally** — `npm run probe:anthropic-key` asks the deployed Worker for a nonexistent batch, reaching the credential check and stopping at the batch lookup (404 `not_found` ⇒ non-empty; 503 ⇒ empty), transmitting nothing. **BOTH environments are now proven non-empty** — staging and then production, each returning 404 `not_found` on 18 Aug 2026, production confirmed from a `quibo.co.uk` tab with the host echoed in the result. They had to be proven **separately**: the secret is per-environment and the staging pass transferred nothing, which is how the distinction was first missed (see the corrections list). What is proven is **length, not validity** — the route checks `length > 0`, then hands the key to Anthropic, so a wrong-but-non-empty key passes this and fails later, at the model call, as an auth failure against a customer's file. Nothing has exercised the key against Anthropic yet, so **the first real parse is still the first proof that it works**. quibo-live has run **zero** parses (0 batches, 0 proposals, 18 Aug 2026), so the first real customer's upload is also this key's first exercise. Transport lives outside it in [lib/anthropic/](lib/anthropic/); Anthropic is an **active** sub-processor, published on /privacy. |

**Durable Queue transition (22 Oct 2026):** `DURABLE_STATEMENT_QUEUE_ENABLED`
selects the new one-message Queue consumer for automatic bank/card and CIS work;
it defaults off and is enabled per environment after the additive migrations and
Queue/DLQ exist. The customer status poll only reads state; it cannot restart a
model request. The guarded AI ledger begin applies on **both** transports and on
manual parse routes. A 12-minute AI deadline precedes the 14-minute claim lease;
an unfinished ledger request becomes a durable `needs_review` hold instead of an
automatic resend. See [the rollout runbook](../../docs/durable-statement-processing-rollout.md).

- **Treating a held statement as still needing attention** — holding is an acknowledged
  exclusion. Sorting warnings must distinguish it from a failure, while still checking
  whether the remaining statements form a valid chain. A held middle statement can
  leave a real gap; explain that gap and the excluded upload payments instead of
  asking the customer to resolve the held file again.


## Statement removal and saved AI results

`remove_customer_document` supersedes the original bank/card batch and creates a
replacement manifest. In the same transaction it copies the latest attempt and
latest actual transcription for remaining paths, including failures, and carries held-file decisions by path with
new manifest indexes. Original timestamps, model and protocol evidence remain;
reuse records no additional AI token usage. The source-row pointer preserves provenance.

`lib/bank-statements/document-removal.ts` reruns local reconciliation and merchant
grouping, then reuses the latest valid category only for an unchanged payment
multiset. Changed groups alone are categorised. Copied proposals do not count as a
fresh categorisation attempt: the runner and resume path require complete valid
coverage before retiring a replacement. Document recovery uses the one-attempt replacement allowance above; the legacy
technical retry RPC refuses documents that have consumed it. A gap created by removal still blocks the affected chain.

## Failed bank prompt recovery

A published prompt does not replace existing batch pins. The default-closed
`BANK_PROMPT_RECOVERY_ENABLED` admin control requires exact-manifest review and an
atomic audit. Live bank parsing registers an execution before fetching bytes; request
admission and saved attempts retain that identity. Never clear an unfinished execution
based on elapsed time or bypass the recovery generation fence. See
[recovery runbook](../../docs/failed-bank-prompt-recovery.md).

- **Rejecting a PDF because a graphics resource exists**: Type3 glyphs, opaque
  ExtGState and decorative artwork occur in ordinary statements. Inspect invoked
  operations and retain exact source/visibility checks; prove the actual layout
  with marked fixtures and private authorized source comparisons before claiming
  compatibility. Version changed verifier evidence and its SQL consumers together.
