# Admin UI trigger for the statement-parse routes — design

**Date:** 2026-08-10
**Status:** approved, ready for an implementation plan
**Things task:** "Add an admin UI trigger for the statement-parse routes" (project: Self-filing engine)

## Problem

The AI statement-parse transport merged on 6 Aug 2026 (PR #215) and **nothing invokes
it**. Both routes are reachable only by `curl` carrying an admin session cookie:

```
POST /api/admin/bank-statements/[batchId]/parse   body {"index": 0}   → parses ONE file
POST /api/admin/bank-statements/[batchId]/chain                       → batch verdict
```

That was by design — the transport's design doc never promised UI — but it leaves the
feature merged and unusable by staff. This work closes the gap between "shipped" and
"someone can actually run it".

**One request parses one file deliberately.** `MAX_BANK_STATEMENT_FILES` is 12 (a full
tax year), and twelve sequential Opus calls at high effort cannot finish inside
Cloudflare's ~100s origin timeout. The earlier batch-in-one-request shape 524'd
mid-loop, orphaned rows with no report, and re-transmitted every already-parsed file on
retry. **Any UI must therefore drive the files one at a time and then call `chain` —
never fan out.**

Both routes 404 unless `AI_PARSE_ENABLED` is set (staging only at present), and the
parse route 503s without `ANTHROPIC_API_KEY`.

## Scope

**In:** a per-batch parse panel in the Bank statements card on
`app/admin/leads/[id]/page.tsx`; per-file parse state read from `parsed_statements` on
page load; a server-enforced guard against re-transmitting an already-reconciled file;
two of the three deferred findings from the PR #215 review.

**Out:** CIS statement parsing (bank statements only); any recompute or downstream use
of a reconciled batch; a `failedFiles` list on the chain response (see below).

## Two findings that shape the design

### `parsed_statements.detail` already contains transcribed figures

The column comment says "Operator-facing diagnostic. NEVER file contents or a
transcribed figure." It is not true: `lib/statement-parse/bank-statement.ts:300` builds
`` `the printed closing balance is ${formatPence(...)}` `` and the parse route writes
`outcome.issues[0].detail` straight into the column.

**This is not a leak to plug.** The same row's `parsed` jsonb holds the *entire*
transcribed statement, so one balance in `detail` is strictly less than what already
sits beside it. The comment is over-strict for its own table, and a false guarantee in a
comment is exactly the kind of thing a later session trusts.

**Decision:** correct the comment (a doc fix, no behaviour change) and **render `detail`
in the UI**. "The printed closing balance is £X but the transcribed lines account for
£Y" is precisely what makes a failure actionable for staff.

**Accepted cost, recorded here so it is a decision and not an oversight:** this puts a
transcribed figure on the admin page *without* an audit row, where opening the same
document through `FileLink` would have written `file_opened`. It is accepted because the
staff member is already entitled to that document, the figure is a diagnostic rather
than the transcription, and the transmission that produced it is already audited by the
parse route.

### The chain route's dedup rule must not be duplicated

`POST .../chain` implements a subtle rule inline: *keep the latest row that carries a
transcription, tracked separately from whether the file was attempted at all* (a later
`failed` row with `parsed: null` must not erase an earlier good transcription), and
**re-run `reconcileBankStatement` rather than trusting the stored `outcome` column**
(the `Reconciled<T>` brand does not survive a round trip through jsonb).

A second surface reading the same table with its own rule would drift, and the two would
disagree about what "parsed" means. The rule is therefore **extracted to one pure
module** shared by every consumer.

## Architecture

One new pure module, one new client component, three small route/store changes.

### `lib/bank-statements/parsed-status.ts` (new, pure, no DB)

```ts
export type FileParseStatus =
  | { kind: "unparsed" }
  | { kind: "reconciled"; statement: Reconciled<ParsedBankStatement> }
  | { kind: "failed"; reconCode: string | null; detail: string | null };

export function summariseParsedFiles(
  filePaths: string[],
  rows: ParsedStatementRecord[],
): FileParseStatus[];
```

Returns one status per file, **index-aligned with `filePaths`**. Applies the append-only
dedup rule and re-derives reconciliation by running `reconcileBankStatement` over the
stored `parsed` — never reading the `outcome` column as truth. The reconciled variant
carries the branded statement so the chain route can still feed `reconcileBankBatch`.

Three consumers call it — the chain route, the lead detail page, and the parse route's
new guard — so they agree by construction rather than by three matching comments.

### `components/admin/StatementParseRunner.tsx` (new, client)

The per-batch panel inside the existing Bank statements card: one row per file (name,
status, recon code, detail), a **Parse** button, and a **Stop** button while running.

## Data flow

### On page load

`getLeadDetail` gains one parallel `fetchWhere("parsed_statements", "lead_id", id)`,
the same shape as its siblings. (`parsed_statements` carries `lead_id`, so this is one
query for the whole page, not one per batch.)

The page runs `summariseParsedFiles` **server-side** and passes the client component a
narrowed, serialisable shape:

```ts
{ path: string; name: string; status: "unparsed" | "reconciled" | "failed";
  reconCode: string | null; detail: string | null }
```

The branded statement and the full transcription **never cross to the browser**.

`BankFile` types both `name` and `path` as optional, so the narrowing must decide both
cases explicitly:

- **missing `name`** → falls back to `File {i + 1}`, matching what the surrounding card
  already renders.
- **missing `path`** → the row is listed but **not parsable**: it is excluded from the
  outstanding set and shows "No stored file". A file with no path cannot be signed or
  transmitted, and silently dropping it from the list would make the batch look shorter
  than it is. Its index is still **kept**, never compacted — for the same reason
  `createSignedUrls` never `.filter`s, since shifting indices would pair a later file's
  index with an earlier file's path.

### Index alignment (load-bearing)

`bank_statement_uploads.files` (jsonb) is the single source of the file list:
`getBatch`, `createSignedUrls`, and the lead page's `bankStatements[].files` all read
that same column. So the index the UI sends selects the same file the route transmits.
If those ever diverge, the route fetches and transmits the **wrong file's bytes under
the right file's path** — a misattributed disclosure that cannot be recalled. This gets
its own test.

### On Parse

The component computes the outstanding indices (`unparsed` + `failed`) and walks them
**one at a time**, awaiting each before starting the next.

Sequential, not parallel, because: Stop is only meaningful with one file in flight; the
bottleneck is the model, not our concurrency; and twelve simultaneous Opus calls is a
rate-limit problem for no real gain.

Each file's row flips to *Parsing…* then to its outcome. After the last file the
component calls `POST .../chain` once for the batch verdict, then `router.refresh()` so
the server-rendered state matches what is on screen.

A per-file failure shows its `reconCode` and `detail` inline and **the loop continues** —
one unreadable statement must not abandon the other eleven.

### Stop, and resumption

**Stop halts the loop after the in-flight file — never mid-transmission**, since a
request already sent cannot be unsent. Closing the tab does the same thing.

Every completed file is already durable in `parsed_statements`, so pressing Parse again
resumes on exactly the outstanding set. There is deliberately **no `beforeunload`
warning**: it would imply work is at risk when none is.

### Re-parse of a reconciled file

Not swept up by the batch button. It is a **per-file action behind a confirm that names
the cost**: "This re-sends this statement to Anthropic." Retrying a failure is the
obvious intent; re-sending a statement that already reconciled is a fresh disclosure
with nothing to gain, so it costs a deliberate click.

### When `AI_PARSE_ENABLED` is false

The card renders **exactly as it does today** — no parse column, no runner. The routes
404 in that state, so a visible control would assert a capability the environment does
not have.

## Route and store changes

### `POST /api/admin/bank-statements/[batchId]/parse`

**Gains a strict-boolean optional `force`.** A non-boolean is a 400, never coerced —
the `FilingTradingPeriod` precedent, where a default would state something the caller
never said.

Before minting any signed URL, before the audit row, and before transmission, the route
reads the batch's rows and asks `summariseParsedFiles`:

- **read returns `null` → 503 `read_failed`.** A read failure must not be mistaken for
  "no rows yet", because that mistake authorises a re-transmission — the same
  distinction the chain route already makes. This does mean a transient DB blip blocks a
  *first* parse; that is the right direction, since a refusal costs a retry while a
  wrong transmission costs a disclosure that cannot be recalled.
- **file already `reconciled` and `force` is not `true` → 409 `already_reconciled`**,
  logged **best-effort** as `statements_parsed` / `denied`. Deliberately *not*
  fail-closed, unlike the transmission path: nothing was disclosed, so withholding a
  refusal protects nothing. A forced re-parse logs normally as a success, so the trail
  distinguishes the two.

**`recordParsedStatement`'s boolean return is captured** and surfaced as
`stored: boolean` on `FileReport`. Today it is discarded, so a file can respond
`outcome: "reconciled"` with no row actually stored — visible only in a Worker log. With
the card reading state from the table that becomes an outright contradiction (the run
says reconciled, the refresh shows nothing), so the UI reports "parsed but not recorded
— retry".

### `BankStatementStore`

**Gains `createSignedUrl(uploadId, index)`.** Today every single-file call mints signed
URLs for the whole batch: driving 12 files one at a time mints 144 ten-minute URLs to
use 12.

It re-reads and indexes rather than taking a path, which keeps the "this URL belongs to
this batch" binding a path-taking variant would lose. The batch-wide `createSignedUrls`
stays for any other caller, and its index-alignment contract (never compact the array —
a null slot means *that* file's URL is unavailable) carries over unchanged.

### `POST /api/admin/bank-statements/[batchId]/chain`

Refactored onto the shared summariser with **no behaviour change** — its existing tests
are the proof. No `failedFiles` field is added: the third deferred finding is
**redundant** now that per-file rows are read directly from `parsed_statements`, and
this UI is the route's only caller.

## Error handling

A `messageFor(code)` map in the component, following `UploadLinkButton`'s pattern of
branching on **server error codes, never human prose**:

| Code | Copy |
| --- | --- |
| `audit_unavailable` | Can't log this — retry |
| `not_configured` | `ANTHROPIC_API_KEY` isn't set |
| `read_failed` | Can't check what's already parsed — retry |
| `already_reconciled` | Already parsed (another tab got there first) |
| `404` | Parsing is off in this environment |
| anything else | Could not parse this file. |

## Testing

The pure module carries the weight:

- **`lib/bank-statements/parsed-status.test.ts`** — the dedup trap (a later `failed` row
  with `parsed: null` must **not** erase an earlier good transcription); re-derivation
  disagreeing with a stored `outcome`; `unparsed` vs attempted-and-failed; index
  alignment against the file list.
- **Parse route** — 409 without `force`; 200 with `force`; non-boolean `force` → 400;
  `read_failed` → 503 **before any transmission**; `stored: false` propagation.
- **Chain route** — existing tests stay green unchanged (that is the no-behaviour-change
  proof).
- **Store** — `createSignedUrl(id, i)` resolves the same path as `createSignedUrls(id)[i]`.
- **Component** (precedent: `AutoRefresh.test.tsx`) — the loop drives only outstanding
  indices, in order; Stop halts after the in-flight file; error codes map to copy.

## Deliberately not built

- **No lock.** The 409 blunts a two-tab race but does not eliminate it — both tabs could
  pass the check before either stores a row. Stated, not fixed, in the same spirit as
  "revocation is NOT built" for upload links.
- **CIS statement parsing stays unwired.** Bank statements only.
- **Nothing downstream changes.** A reconciled batch still feeds no recompute and no
  return figure. This makes an existing capability *runnable*, not *connected*.
