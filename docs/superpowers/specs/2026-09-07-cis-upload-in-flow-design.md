# CIS statement upload, in the flow — design

**Date:** 7 September 2026
**Status:** approved in chat, pending review of this document
**Rich's page:** 4 of 8 (the "Fwd:" thread, 4 Sep 2026)

## 1. What Rich asked for

His whole instruction for this page is one sentence:

> Then forth page they need load CIS statements for April 25 to April 26

Two things in that matter and are easy to lose. It is **in the flow**, immediately
after page 3 (capture, which now creates the account — see
`2026-09-07-capture-creates-account-design.md`), and it names a **period**:
6 April 2025 to 5 April 2026, i.e. tax year 2025/26.

The period is stated to the subbie, not asked. Rich named it; 2025/26 is the only
tax year Aaron has signed off; and the calculator deliberately stopped asking which
tax year on 2 Sep 2026 ("just assume it's this year"). Re-introducing a year picker
here would reverse that decision for no gain.

## 2. Two decisions taken before design

Both were put to Gabriel on 7 Sep 2026 and answered.

**Files only.** Page 4 collects statement files and nothing else. The
tax-identity fields the existing CIS form asks for — UTR, NI number, full name, date
of birth, address, postcode, phone — stay out. `prepare_return` (Rich's page 8)
already collects them for the SA100, and asking for a National Insurance number
before the subbie has seen their refund figure contradicts the v3.3 direction in
Rich's own pack: *"The earlier form tried to capture too much."*

**Skippable, with a way back.** The existing bank-statement step already has
`onSkip`, and page 4 mirrors it. Rich's "they need load CIS statements" stays the
default path; it is not a wall. A subbie whose statements are not on their phone
right now keeps their account and their 90-day link instead of abandoning the funnel
at the point where we have their details and nothing else.

## 3. Why not the obvious approaches

**Rejected: mount the existing `CisUploadForm`.** It is the heavy, identity-bearing
submission. It would collect the PII decision 2 excludes, mount `DeclarationGate` a
second time (see the double-mount trap in CLAUDE.md), and claim the upload token.

**Rejected: a new `cis_statement_uploads` table** mirroring `bank_statement_uploads`.
It gives the tidiest ownership story, but `parsed_cis_statements.document_id`
references a **`cis_documents`** row, so files landing in a new table would sit
outside the CIS parse pipeline entirely. Rewiring signed-off parsing is not something
a funnel-sequencing task should drag in.

**Chosen: fill the `cis_documents` row that capture already minted.** Every
`cis_documents` row *is* an upload token (`upload_token text not null unique`), and
`provisionCapturedLead` mints one for every web capture. Its `utr_encrypted`,
`ni_encrypted`, `consent_at` and `submitted_at` columns are all nullable, so a
statements-only row is already schema-legal. `files jsonb` was added on 1 Sep 2026.
The parse pipeline needs no change, because `document_id` is exactly this row.

## 4. Architecture

### 4.1 The step

Add `"cis"` to `CALC_STEPS` (`lib/calculator/steps.ts`) between `"capture"` and
`"upload"`, giving the sequence:

```
input → result → capture → cis → upload → done → …
```

`"upload"` keeps its current meaning: the **bank-statement** step. It is Rich's page
5 and is not being renamed, because renaming it would churn `clampStep`, `resume.ts`,
their tests, and any live `?step=upload` URL for no behavioural gain.

`onCaptured` in `components/Calculator.tsx` currently does `if (id) setStep("upload")`.
It becomes `if (id) setStep("cis")`. The no-id branch still goes straight to `done`.

`"cis"` must be clamped exactly as `"upload"` is. `clampStep` lives in
`lib/calculator/resume.ts` (its tests are in `clamp-step.test.ts`, which is why it
reads as a separate module and is not), and already maps a requested
`"upload"`/`"capture"` to `ctx.hasLeadId ? "upload" : "done"`. `"cis"` joins that arm,
so a hand-edited or shared `?step=cis` on a cold load cannot render a step with no
lead behind it.

### 4.2 Ownership — how an anonymous subbie is authorised

**No session exists at page 4.** Capture deliberately mints none (granting a session
on a typed address would open an existing subbie's claim). So page 4 authorises the
same way the bank-statement step already does: the functional `qb_sid` cookie plus the
lead id.

The session id is read from the cookie via `getOrCreateFunctionalSessionId()`, **not**
from React state. This is load-bearing: the step is reachable by a restore after a
reload, and `resume.ts` persists `leadId` but deliberately never the token, so state
would be empty on that path. Capture already minted the cookie, so this is a plain
read.

`bank_statement_uploads.session_id` is documented as *"must match the lead's
session_id (binding + audit)"*, and `POST /api/bank-statements/submit` requires both
`leadId` and `sessionId`. Page 4's route applies the same binding.

### 4.3 Which `cis_documents` row

Nothing dedupes unspent tokens — the store's own comment notes a lead can hold
several live links. The rule is therefore explicit: **the most recent unexpired,
unrevoked row for the lead**; if there is none, mint one with `createUploadLink`.

A web-captured lead has exactly one row at page 4, from `provisionCapturedLead`, so
this rule is unambiguous in the case that matters. Scoping to the lead rather than to
a token matches how `revokeUploadLink` already reasons.

### 4.4 The route

`POST /api/cis-documents/statements`, multipart, files only:

| Field | Meaning |
| --- | --- |
| `leadId` | the captured lead |
| `sessionId` | `qb_sid`, must match the lead's `session_id` |
| `consent` | `"true"` / absent (see §4.6) |
| `files` | 1–`MAX_STATEMENT_FILES` statement files |

It re-validates with `validateStatementFiles` server-side, never trusting the client
guard, and uploads to the private **`cis-statements`** bucket — the same bucket the
heavy submission uses, so nothing downstream learns a second location.

It must **never** log file contents, storage paths, or the upload token.

Deliberately **no** by-token variant. The tokenised `/upload/[token]` page already has
its own CIS door; page 4 is in-flow only, so a second token route would add a door
without adding a journey.

### 4.5 The `submitted_at` seam — the one schema change

This is the part that a naive implementation gets wrong, and it is customer-facing.

`submitted_at` is currently the **sole** proof that a customer uploaded anything, in
two places:

- `lib/admin/overview.ts` — *"A `cis_documents` row exists from the moment a link is
  minted, so `submitted_at` is what proves the customer uploaded anything."*
- `lib/case-status/progress.ts` / `store.ts` — `cisDocumentSubmitted`, which drives
  the **subbie's own** case status between `awaiting_documents` and
  `documents_received`.

Setting it from a files-only upload is wrong: `submitCisDocuments` claims the token
atomically, so `resolveToken` would report `used` and close the identity-bearing door
on the emailed link. Leaving it null is also wrong, and worse — the subbie's own case
status would say their documents had not arrived while we held twelve of their
statements.

The column is carrying two meanings that page 4 pulls apart. So separate them:

- **New nullable column `cis_documents.statements_received_at`** — server-stamped when
  files-only statements land. It does **not** claim the token.
- `submitted_at` keeps its exact current meaning: the full, identity-bearing
  submission was claimed.
- The two "did documents arrive?" readers above treat **either** marker as arrival.
- `resolveToken`, `findLeadForUnexpiredToken` and `revokeUploadLink` are untouched, so
  single-use, the repeatable bank-statement door and revocation all behave exactly as
  documented today.

`lib/admin/tables.ts` and `lib/admin/lead-detail.ts` also surface `submitted_at`.
They gain `statements_received_at` alongside it rather than instead of it, so an
operator can still tell a files-only upload from a full submission — which is the
whole point of splitting the column.

A token that has received statements is still reported as **not** `used`. That is
correct and intended: the subbie has sent documents, but the identity door has never
been opened, and `/estimate/[token]` and the bank-statement door already tolerate
`used` anyway, so nothing else changes shape.

### 4.6 Consent

`bank_statement_uploads` carries its own `consent` column and its route server-stamps
`consent_at`. Page 4 mirrors that, and needs no new column: `cis_documents.consent_at`
already exists and is nullable. One checkbox, server-stamped on success, never read
from the client as a timestamp.

### 4.7 The component

A new lightweight form under `components/cis-documents/`, reusing `SelectedFiles` for
the chosen-files list and `validateStatementFiles` for the client-side guard.

It renders: the period (6 April 2025 – 5 April 2026) as a statement, a file picker,
the selected-file list, the consent checkbox, a submit button, and a skip link. It
does **not** render `DeclarationGate` and has no identity fields.

Copy names what a CIS statement is, because a subbie who has never filed will not
recognise the term — the monthly payment and deduction statement their contractor
gives them.

## 5. What this deliberately does not do

- No session minted and no email sent at page 4, for the same reasons as capture.
- No token claimed, so the emailed link keeps working in full.
- No identity collected.
- No `DeclarationGate`.
- No change to `submitCisDocuments`, `resolveToken`, `findLeadForUnexpiredToken`,
  `revokeUploadLink`, or any parse-pipeline code.
- No change to the tokenised `/upload/[token]` page, which stays exactly as it is for
  imported leads.
- No credit-card intake. That is Rich's page 5 and genuinely new work.

## 6. Error handling

- **Validation failure** (too many files, wrong MIME, over size): 400 with the
  friendly string `validateStatementFiles` returns; the step stays put with the files
  still selected.
- **Session/lead mismatch, or a lead that cannot be found:** a single generic refusal.
  As with `findLeadForUnexpiredToken`, the customer-facing message must not
  distinguish the causes.
- **Storage failure part-way through a batch:** the request fails and no
  `statements_received_at` is stamped, so the subbie is invited to retry rather than
  being told documents arrived when some did not. Re-uploading the same filenames is
  safe — the heavy path already uploads with `upsert: true`.
- **A failed upload never blocks the funnel.** The skip route stays available, because
  a subbie stuck behind our storage bug still has an account and a live link.

## 7. Testing

- `lib/calculator/steps.ts`: `"cis"` parses; an unknown step still returns null.
- `clampStep` (in `resume.ts`, tested from `clamp-step.test.ts`): a cold-load
  `?step=cis` clamps exactly as `?step=upload` does, with and without a lead id.
- `components/Calculator.tsx`: capture with an id advances to `cis`, not `upload`;
  capture with no id still goes straight to `done`; `cis` continues to `upload`; skip
  from `cis` continues to `upload`.
- The new form: renders the period, refuses an empty selection, surfaces a validation
  error, and offers skip. No identity field and no declaration gate are present —
  asserted as absences, because re-adding either would look like a correctness win.
- The route: rejects a missing/mismatched `sessionId`, rejects an over-cap batch,
  stamps `statements_received_at` and `consent_at` on success, and leaves
  `submitted_at` null.
- `lib/case-status/progress.ts`: a lead with only `statements_received_at` reads as
  `documents_received`.
- `lib/admin/overview.ts`: the same lead is counted as having uploaded.
- A test pinning that a statements-only upload leaves the token **not** `used`, since
  that is the invariant §4.5 exists to protect.

## 8. Risks

- **The split column is the main one.** Two readers are updated here; a third added
  later that checks only `submitted_at` would silently under-report files-only
  uploads. The column comment on `statements_received_at` must say so, in the
  migration, where a future reader will actually meet it.
- **`MAX_STATEMENT_FILES` is 24**, comfortably above the twelve monthly statements a
  tax year needs, and `MAX_STATEMENT_TOTAL_MB` (90) is the real bound. No change
  needed — noted because the CIS cap being *looser* than the bank one
  (`MAX_BANK_STATEMENT_FILES` is 12) is the opposite of what the comment above them
  first suggests.
- **Ops has no export.** Statements arriving through page 4 land in the same bucket
  and the same table as before, so this adds no new gap — but "Export to Aaron" is
  still not built, and page 4 will increase the volume waiting on it.
