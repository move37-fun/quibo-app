# CIS statement parsing — the route, not the library

**Date:** 2026-09-03
**Task:** "Wire the CIS statement parser into a route and trigger it on upload"
(Things `84Y8hTyd8D4EZuK7G7gW4X`, project *Campaign 3 launch*, due 11 Sep 2026)
**Parent spec:** [`2026-09-03-campaign-3-full-build-design.md`](2026-09-03-campaign-3-full-build-design.md),
decision 7 and work item 7.

---

## 1. The problem, stated accurately

Gabriel on the 2 September call, 00:49:27:

> "The CIS AI parsing feature isn't set up right now. It's almost set up. It's not
> connected."

Verified on 2026-09-03 against `origin/develop` at `9712a58`: that description is exactly
right, and the gap is a route, not a library.

`lib/statement-parse/cis-statement.ts` is complete, pure and tested. It exports
`buildCisStatementPrompt()`, `parseCisStatementResponse()` and `reconcileCisStatement()`,
carries a two-identity misread detector, derives its rates from `config/tax-rates.ts`, and
has both a full test file and a specimen generator (`scripts/gen-cis-statements.mjs`, plus
`scripts/gen-cis-statements.verify.test.ts`).

It has **zero production callers.** A grep for those three exports across `app/`, `lib/`,
`config/`, `components/` and `scripts/` returns only the library itself, its test file, and
the generator's verification test. There is no parse route under
`app/api/admin/cis-documents/` — that directory holds `link/` and `revoke/` and nothing
else — and `app/admin/cis-documents/page.tsx` is seven lines of `AdminTablePage` with no
parse action.

So a CIS statement today uploads as a file and a human reads it.

## 2. Three findings the task note predates

The note was written before PR #462 landed, and these change the build.

**The route's precondition is already in place.** PR #462 (1 Sep 2026,
`20260901120000_cis_documents_file_metadata.sql`) gave `cis_documents` a `files` jsonb in
the *same* `{name, type, size, path}` shape `bank_statement_uploads.files` has carried
since 20260701130000 — which is the shape the bank parse route depends on, range-checking
an index and reading `files[i].path` without touching storage.

**Signed URLs need no new store method.** `lib/admin/files.ts` already exports a generic
`createSignedUrl(bucket, path, expiresIn)` over `ADMIN_BUCKETS`, which includes
`cis-statements`. The `CisDocumentStore` interface has no signed-URL method and does not
need one.

**Three gaps the note does not mention.**

1. **There is no CIS JSON Schema.** `lib/anthropic/parse-statement.ts` hardwires *both*
   `buildBankStatementPrompt()` and `BANK_RESPONSE_JSON_SCHEMA` into its request, so the
   transport cannot carry a CIS parse as it stands.
2. **`parsed_statements` is bank-specific by its own column comment** — `batch_id` is
   documented as "The bank_statement_uploads batch this file belongs to".
3. **There is no admin surface to hang a parse action on.** The bank side drives its parse
   from a 340-line `components/admin/StatementParseRunner.tsx` rendered **inline in the
   Bank statements card on `/admin/leads/[id]`** (line 534), behind
   `AI_PARSE_ENABLED && parse`. The CIS documents card on the same page has no equivalent.

   ⚠️ **`/admin/bank-statements/[batchId]` is NOT that surface** — it is the line-by-line
   *categorisation review* screen, reached from a "Review every transaction →" link, and
   deliberately **not** gated on either AI flag because it only reads stored rows. An
   earlier draft of this spec had the parse runner living there and proposed a
   `/admin/cis-documents/[documentId]` page to mirror it. That was wrong in a way that
   would have built the wrong thing: the mirror of the bank pattern is a runner in the
   lead page's card, not a new page.

## 3. Scope

**In:** the admin-triggered parse route, its storage, the transport change, a shared
per-file runner, and that runner rendered in the lead page's CIS documents card.

**No new page.** See §2, finding 3: the bank parse runner lives inline in the lead page's
Bank statements card, so the mirror is a runner in the CIS card beside it. A
`/admin/cis-documents/[documentId]` page would be mirroring the categorisation-review
screen, which is a different thing serving a different purpose.

**Out, deliberately:** the on-upload trigger — the second half of the task's title.

The task note's own sequencing says to build this *after* the automatic bank parse trigger
and "hook it the same way — at the store layer, not per-route", and the parent spec lists
item 7 as depending on item 6. Item 6 has **not** landed: there is no parse or categorise
trigger anywhere in `lib/bank-statements/store.ts` on `origin/develop`.

Item 6 is where caps, idempotency and background execution get decided — this is the first
unbounded spend path in the application, and nothing in the app rate limits anything today.
Inventing a second, competing shape here and then reconciling the two would be worse than
waiting. When item 6 lands, the CIS trigger hooks `lib/cis-documents/store.ts` the same way,
and this route stays as the fallback human path, exactly as the parent spec asks for the
bank route.

**Consequence to accept:** until then, CIS statements are parsed by an operator clicking,
while bank statements will parse automatically. Aaron is expecting one or two cases, so that
is survivable, and Rich's licence is explicit — "even if it's not great, as long as it's
working."

## 4. Design

### 4.1 Storage — a new `parsed_cis_statements` table

Mirrors `parsed_statements`' posture exactly: one row per **file** rather than per
submission, failures stored **with** their recon code, no raw model text, RLS enabled with
no policies and the PostgREST grants revoked, append-only so a re-parse writes a new row,
and no FK on `lead_id` so history cannot be nulled from under us by a delete elsewhere.

It is keyed on `document_id` (a `cis_documents.id`), not `batch_id`.

Columns: `id`, `document_id` (uuid not null), `lead_id` (uuid, no FK), `file_path` (text not
null), `outcome` (text not null, check in `('reconciled','failed')`), `recon_code` (text, no
CHECK — the `CisReconCode` union in `lib/statement-parse/types.ts` is the source of truth,
and a vocabulary drift enforced in the database would take the parse route down),
`detail` (text, operator-facing, never contents or a transcribed figure), `parsed` (jsonb,
integer pence), `model` (text not null), `usage` (jsonb), `parsed_at` (timestamptz default
`now()`). Indexes on `document_id` and `lead_id`. Idempotent DDL (`if not exists`) like the
rest of the schema.

**Why not reuse `parsed_statements`.** **Seventeen** non-test modules read that table or
its store, including `lib/case-status/store.ts` and `app/dashboard/page.tsx` — which decide
what a *customer* sees about their own case — plus `lib/live-questions/case-proposals.ts`
and `lib/categorise-review/load.ts` downstream. A CIS row landing there would carry a `parsed` jsonb of a
different shape (`ParsedCisStatement` has no `transactions`) and a `recon_code` from a
different vocabulary (`CisReconCode`, not `BankReconCode`), with no discriminator column for
those readers to tell the two apart. Adding one means auditing all seven callers to honour
it, and any that forgot would misread a CIS row as a bank statement. Separate tables make
the two unmixable by construction, which is the same instinct as the `Reconciled<T>` brand.

#### 4.1.1 It must be declared in the erasure map

`lib/privacy/erasure-map.ts` is the reviewable declaration of every store holding lead data
and what erasure must do to each. `parsed_cis_statements` gets an entry alongside
`parsed_statements`, with the same shape and for the same reason:

```
name: "parsed_cis_statements", kind: "table",
linkedBy: "lead_id (no FK)", disposition: "explicit"
```

It carries a `lead_id` with no FK — deliberately, per §4.1 — so a lead delete leaves it
orphaned and fully populated with figures transcribed from the customer's own document.
That is precisely the class of residue the map exists to record: the obvious implementation
of erasure (delete the `leads` row and let the cascades run) would report success while
this table kept everything.

⚠️ **Nothing enforces this.** There is no completeness test tying `ERASURE_TARGETS` to the
schema, so a new lead-data table can be added with no failure anywhere — which is exactly
why it is called out here rather than left to be noticed. Adding the entry is part of this
work, not a follow-up.

### 4.2 Store and status

`lib/cis-documents/parsed-store.ts`, mirroring `lib/bank-statements/parsed-store.ts`:

- `recordParsedCisStatement(...)` returns a boolean `stored` and **never throws**. False
  means the work happened — and the document *was* transmitted — but nothing persisted, so
  a reload will show the file as outstanding. Reporting an outcome without that flag would
  be a success claim with no row behind it.
- `getParsedCisStatementsForDocument(documentId)` returns `rows | null`, where **`null` is
  a read failure, distinct from "no rows yet"**. That distinction is what lets the route
  refuse rather than let a transient database blip authorise re-transmitting a document
  that already parsed.

`summariseParsedFiles` is **not** directly reusable: its `FileParseStatus` carries
`Reconciled<ParsedBankStatement>` and it takes `ParsedStatementRecord[]`. Since one runner
now drives both document types, it needs one status type, so:

- generify `FileParseStatus<T>` and `summariseParsedFiles<T>`, and move the generic pair to
  a neutral home under `lib/statement-parse/` — which also stops a CIS module importing
  from `lib/bank-statements/`;
- leave `assessBatchForGrouping` and `BatchGroupingVerdict` where they are. They read
  balances and periods, so they are bank-specific and have no CIS meaning.

The summariser's two-map logic (`latestRow` answers "was this attempted at all",
`latestParsed` answers "what is the newest actual transcription") and its self-sufficient
`parsedAt` ordering must survive the move unchanged — both exist to stop a later failure
erasing an earlier good attempt.

### 4.3 Transport — extract a shared core, keep two named doors

In `lib/anthropic/parse-statement.ts`, extract a private
`sendForParse({bytes, mime, apiKey, prompt, schema, client})` and keep two thin named
wrappers over it:

- `sendStatementForParse` — the bank's existing entry point, signature unchanged;
- `sendCisStatementForParse` — the new CIS one.

`PARSE_MODEL`, the token ceiling, the effort setting, `buildStatementBlock` and the
`max_tokens` truncation handling stay shared. Each document type keeps its own prompt and
schema paired together at one call site, so neither can be sent with the other's.

Two named wrappers rather than one parameterised export: the bank call site is live, and
leaving its signature alone means the refactor cannot change what the working path sends.

### 4.4 `CIS_RESPONSE_JSON_SCHEMA` — derived, never hand-written

Export the existing `cisResponseSchema` from `cis-statement.ts` (it is currently
module-private), generalise `response-schema.ts`'s `buildSchema()` to take a zod schema, and
export both `BANK_RESPONSE_JSON_SCHEMA` and `CIS_RESPONSE_JSON_SCHEMA` from it.

This keeps the three non-obvious post-processing steps in exactly one place —
`expandTypeArrays`, `closeObjects`, `deepFreeze`. `expandTypeArrays` is the one that matters
most: its header records that zod 4.5 switching from `anyOf` to `type: ["string","null"]`
silently broke the parse, because the schema still typechecked, still said string-or-null,
and every unit test asking only "is this field a number?" still passed. Hand-writing a
second schema walks straight back into that, and would also lose the amounts-are-strings
guarantee that makes the reconciliation gate's zero tolerance affordable.

### 4.5 The route — `POST /api/admin/cis-documents/[documentId]/parse`

One file per request, mirroring
`app/api/admin/bank-statements/[batchId]/parse/route.ts`. Guard order is copied
deliberately, because each guard there encodes a specific failure that has already happened:

1. `requireAdminApi()` — the dashboard gate and the admin role in one call.
2. `AI_PARSE_ENABLED` — 404 when off, so the endpoint effectively does not exist.
3. Body validation: `index` must be a non-negative integer (400, before the document is
   read); `force` must be a **strict** boolean, never coerced — a truthy string silently
   meaning "yes" would turn a typo into a fresh disclosure.
4. `ANTHROPIC_API_KEY` present, else 503 `not_configured`.
5. Load the `cis_documents` row; 404 if absent.
6. Resolve the file list (see 4.5.1) and range-check `index` against it.
7. **Re-send guard.** Read the parsed rows: `null` ⇒ 503 `read_failed`; already reconciled
   and not forced ⇒ a best-effort `denied` audit row plus 409 `already_reconciled`. This
   runs *before* the signed URL, the audit row and the transmission, because what it
   prevents is an irreversible disclosure. It lives in the route, not the UI, because the
   UI is one caller among several — curl still works, and two browser tabs are two callers.
8. Signed URL for the one file, via `createSignedUrl("cis-statements", path)`.
9. Fetch the bytes; a failure records `file_unavailable`.
10. **Audit, then transmit, fail-closed.** No audit row ⇒ no transmission (503
    `audit_unavailable`). The order inverts `file-url`'s on purpose: there, a withheld
    signed URL costs nothing, so logging first risks a row asserting a disclosure that
    never happened. Here the transmission *is* the disclosure and cannot be recalled, so a
    trail that occasionally over-reports an attempt is the right trade. Metadata carries
    size, MIME and model — never contents and never a transcribed figure.
11. `sendCisStatementForParse`; on failure, a `failed` audit row and a `transport_failed`
    record.
12. `parseCisStatementResponse` — `invalid_response` on failure.
13. `reconcileCisStatement` — on `unreconciled`, store `failed` with the first issue's code
    and detail; otherwise store `reconciled`.
14. Respond with the same `FileReport` shape the bank route returns (`path`, `outcome`,
    `reconCode`, `detail`, `stored`), so the shared runner drives it unchanged.

**No `chain` sibling route.** A CIS payment-and-deduction statement has no running balance
— `lib/statement-parse/types.ts` says so in its opening comment — so there is nothing to
chain, and a batch-wide verdict has no CIS meaning.

#### 4.5.1 The `files: []` fallback is load-bearing

Counted on quibo-live (read-only) on 2026-09-03: **47 `cis_documents` rows, exactly 1
submitted, and that one submission holds 0 files in its jsonb.** It predates the 1 Sep
column, and no backfill is possible from the database alone because sizes live only on the
storage objects.

So a route that range-checks `index` against `files.length` alone cannot parse the only real
CIS submission that exists in production. When `files` is empty the route falls back to
`listCisFiles(leadId, token)`, per that migration's own note that the bucket listing remains
the source of truth for rows written before the column. New submissions take the jsonb path,
which gives stable ordering; older ones take the listing.

⚠️ **`listCisFiles` returns `[]` on a storage error**, so a listing failure and a genuinely
empty folder are indistinguishable to a caller. On this path that direction is safe — an
empty list means the index range-check refuses with a 400 and nothing is transmitted — but
it is the opposite posture to the parsed-rows read in step 7, which must distinguish the two
because *there* conflating them would authorise a re-transmission. Do not "fix" one to match
the other: they fail in opposite directions on purpose. The 400 in this case is misleading
about its cause, which is a diagnostic cost worth accepting over a second storage read.

#### 4.5.2 Audit vocabulary: reuse `statements_parsed`

The CIS route logs `statements_parsed` with `subjectId` prefixed `cis-statements/${path}`.
The bank route already namespaces by bucket the same way (`bank-statements/${path}`), so the
document class stays recoverable from the trail.

A distinct action would read slightly better in a query, and it is not worth what it costs:
`admin_audit_log.action` is bare `text` with no CHECK, and its vocabulary lives *only* in a
column comment which is last-writer-wins and **cannot append** — so adding one action means
a new migration restating the entire superset, where dropping a single line silently erases
an action from the deployed comment.

#### 4.5.3 Reusing `AI_PARSE_ENABLED` means this ships live

Approved by Gabriel on 2026-09-03. The flag is already set in **both** staging and
production, so this route is reachable as soon as it deploys.

That is the right call in principle: the flag gates the *transport*, and the disclosure
decision behind it — that a customer's financial documents may go to Anthropic for
transcription — is the same decision, already taken and already published on /privacy, where
Anthropic is listed as an active sub-processor. A new dark-by-default gate would also risk
shipping a route that does nothing on 11 Sep because nobody remembered to flip it.

Two facts that make it safe enough: the route is admin-triggered only, so nothing transmits
without a staff click, and the CIS prompt explicitly forbids transcribing the subbie's tax
identifiers (see 6.2). `config/ai-parse.ts`' doc comment names only the bank route today and
must be updated to name both — otherwise the next reader will believe the flag gates less
than it does.

### 4.6 One shared runner

Extract from `StatementParseRunner.tsx` the per-file loop, the live-state map, `isOutstanding`,
`messageFor`, `describe`, `detailText` and `FileRow` into a shared component parameterised by:

- an endpoint builder (so the URL is the caller's business),
- the file list,
- an **optional** post-run batch step.

The bank passes its chain check as that step; CIS passes none. `isOutstanding`'s reason for
existing must survive the extraction — it reads live state ahead of the `files` prop,
because props would leave the button showing stale work right after a run.

**The existing `StatementParseRunner.test.tsx` must stay green with no edits.** That is the
behaviour-preservation proof for touching UI that currently drives a working bank parse; if
a test needs changing to pass, the extraction changed behaviour and is wrong.

### 4.7 Where the runner renders

In the **CIS documents card** on `app/admin/leads/[id]/page.tsx`, beside the existing
`FileLink` list, gated `AI_PARSE_ENABLED && parse` exactly as the Bank statements card
gates its runner at line 534 — a visible control while the transport is off would assert a
capability the environment lacks.

The lead-detail aggregator (`lib/admin/lead-detail.ts`) gains the CIS parse view on its
existing `CisDocSummary`, mirroring how `BankBatchParse` reaches the bank card. Note that
`CisDocSummary.files` is currently built by `listCisFiles` (a bucket listing) and does not
read the new `files` jsonb; the parse view must resolve its file list the same way the
route does (§4.5.1) so the card and the route agree on what index means.

There is also a **privacy boundary to mirror**: `lib/admin/bank-parse-view.ts` exists because
`FileParseStatus`' reconciled variant carries the entire transcription and props cross to
the browser. The CIS view mapper must narrow the same way — path, name, status kind, recon
code, detail, and never the statement.

## 5. Tests

- **Store:** `recordParsedCisStatement` returning false rather than throwing on a write
  failure; `getParsedCisStatementsForDocument` distinguishing `null` (read failure) from
  `[]` (no rows).
- **Status:** the generified summariser keeps its index alignment, its `no_file` kind for a
  null path (dropping such a file shifts every later index and pairs a file's index with a
  different file's path — in the parse route that means transmitting the *wrong* document
  under the right path), and its two-map behaviour.
- **Route**, mirroring the bank route's guard matrix: 404 when the flag is off, 404 for an
  unknown document, 400 for a missing/non-integer/negative `index`, 400 for a non-boolean
  `force`, 400 for an out-of-range index, 503 `not_configured` with no key, 503
  `read_failed` on a parsed-rows read failure, 409 `already_reconciled` without `force` plus
  its `denied` audit row, 503 `audit_unavailable` with **no transmission** when the audit
  write fails, the `files: []` listing fallback, and both persistence paths (reconciled, and
  unreconciled storing the first issue's code).
- **Schema:** `CIS_RESPONSE_JSON_SCHEMA` derives from `cisResponseSchema`, closes every
  object, emits `anyOf` rather than a `type` array for all nullable fields (the zod 4.5
  regression guard), and keeps every amount a string.
- **Prompt:** assert the CIS prompt still forbids transcribing the subcontractor's UTR, NI
  number, verification number, name and address. See 6.2.
- **Erasure map:** assert `parsed_cis_statements` is present in `ERASURE_TARGETS` with
  `disposition: "explicit"`. The existing test file has no completeness check, so this
  assertion is the only thing that will hold the entry in place (§4.1.1).
- **Runner:** the existing bank tests unchanged, plus CIS cases covering a run with no batch
  step.

Nothing transmits in a unit test — `sendForParse` takes an injectable client, as
`sendStatementForParse` already does.

## 6. Risks

### 6.1 The first real CIS parse is the key's first exercise against this prompt

`ANTHROPIC_API_KEY` is proven **non-empty** in both environments (probed 18 Aug 2026), and
that is proof of length, not of validity. quibo-live has run zero parses of any kind. So the
first real CIS document is simultaneously the first proof the key works and the first
exercise of the CIS prompt against a real statement. Expect the first run to be watched, not
fired and forgotten.

### 6.2 The identity-field prohibition is the one instruction worth a test

`CIS_RULES` ends by forbidding the model from transcribing the subcontractor's UTR, NI
number, verification number, name or address — because we already hold UTR and NI from the
upload form as pgcrypto ciphertext, so re-deriving them buys nothing (UK GDPR Art. 5(1)(c)).
A regression there is a materially larger disclosure than a wrong figure, and unlike a wrong
figure nothing downstream would notice. Hence an explicit assertion rather than trust.

### 6.3 The operator asymmetry, restated

Once item 6 lands, bank statements parse on upload and CIS statements will not. That gap
closes when the CIS trigger is hooked at `lib/cis-documents/store.ts`, and this route
remains the fallback human path either way.

## 7. Follow-ups this spec deliberately does not do

- **The on-upload trigger** — item 6 first, then hook the CIS store the same way (§3).
- **Consuming parsed CIS figures downstream.** Storing them is what makes the operator
  surface survive a reload and makes the no-re-send guard possible; nothing in the return
  pipeline reads `parsed_cis_statements` yet. The obvious future consumer is the second
  check's materials rule, which today compares a claim against the customer-declared
  `cis_materials_declared` rather than against what the statement actually prints. That is a
  tax-correctness change and belongs in its own task.
- **`lib/admin/files.ts`' stale header**, which still says "the cis_documents table has no
  file list" — untrue since PR #462. A one-line doc fix, noted rather than smuggled in.
