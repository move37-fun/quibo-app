# Wiring the AI parse transport — design

> **Status:** approved 6 Aug 2026. Scope settled in the same session: admin-triggered,
> parse only (categorise follows separately), bank statements only.

`lib/statement-parse/` has been complete and merged since PR #194 and **nothing imports
it**. There is no transport, no route, no table and no feature flag, so no document is sent
anywhere and no parsed figure can reach any surface. `lib/expense-categorise/` is in the
same state. This document designs the transport that makes the first of them reachable.

The libraries do not change. They already expose exactly the seam a transport needs: a
prompt builder that takes no arguments, a response validator that takes a raw string, and
reconcilers that are the only functions able to mint a `Reconciled<T>`.

---

## 1. Scope

**In:** bank statements only, parsed on an admin action, stored, gated behind a
default-closed flag, with the sub-processor disclosure flipped in the same change.

**Out, deliberately:**

- **Categorisation.** `lib/expense-categorise/` consumes `Reconciled<ParsedBankStatement>[]`,
  so it cannot be wired until something produces one. It is the next PR, not this one.
  Keeping it out means the reconciliation gate is proven against real documents before
  anything is built on top of it.
- **CIS statements.** `lib/statement-parse/cis-statement.ts` is built, but CIS documents
  live in a different bucket (`cis-statements`), a different table (`cis_documents`), and
  pass a different gate (two printed identities, ±1p tolerance, no running balance). Wiring
  both roughly doubles the transport surface for no gain in this PR.
- **Any customer surface.** Nothing rendered to a subbie changes except the two marketing
  sentences in §7. Parsed figures reach staff only.

## 2. Why admin-triggered

Three options were considered: a customer-flow parse fired automatically after upload, an
admin-triggered parse, and a script.

**A customer-flow parse is the wrong first step and would be slow to build.** There are no
Queues, Durable Objects, or Workflows bound in `wrangler.jsonc` — this is a plain OpenNext
Worker. A multi-page statement parsed with thinking on can run well past Cloudflare's ~100s
origin timeout, so a synchronous customer request would 524. Doing it properly means a job
table, `ctx.waitUntil()`, a polling route, retry semantics, and customer-facing copy about
work in progress — a large amount of machinery in service of putting unsigned figures one
step from a customer.

**A script would escape the CI gate.** `test/subprocessors-gate.test.ts` documents its own
blind spot: it scans `app/` and `lib/` only, so a transport in `scripts/` would leave the
Anthropic entry sitting at `planned` with a live transport in the tree, and nothing would
fail. That is precisely the failure the gate exists to prevent, so putting the first
transport there would be perverse.

**Admin-triggered is the smallest change that makes the library genuinely reachable.** It
matches the First-20 concierge model, where each case is handled by hand anyway; latency is
visible to staff rather than to a subbie; the action is audited by the machinery that
already exists; and it lands in `app/`, where the gate can see it.

## 3. Flow

```
POST /api/admin/bank-statements/[batchId]/parse

  requireAdminApi()                    flag off -> 404, non-admin -> 403
  load batch from bank_statement_uploads

  per file in batch.files:
    createSignedUrls() -> fetch bytes -> base64
    log intent (fail-closed, see §6)
    Anthropic: buildBankStatementPrompt() + document|image block
    parseBankStatementResponse(text)          [library, unchanged]
    reconcileBankStatement(parsed)            [library, unchanged]
    persist one parsed_statements row

  if every file reconciled:
    reconcileBankBatch(all)                   [library, unchanged]

  return per-file outcomes + batch outcome
```

`SupabaseBankStatementStore.createSignedUrls()` **already exists** and its docblock states
it was written for "the future parse/categorise task". Nothing calls it today. It needs
promoting from a method on the concrete class onto the `BankStatementStore` interface so
the route can reach it through `getBankStatementStore()`; the memory stub returns `[]`.

## 4. One document per request — a size constraint that shapes the design

The upload flow permits **12 files × 15 MB, 90 MB aggregate** (`config/uploads.ts`). The
Anthropic Messages API caps a request at **32 MB**, and base64 inflates payloads by roughly
33% — a single 15 MB PDF arrives as ~20 MB on the wire.

A batch therefore **cannot** be sent in one request. Each file is its own request, and
`reconcileBankBatch` chains the results afterwards. This is not a workaround: the library
already separates the per-statement gate from the batch gate, so the split is the shape the
domain logic already has.

**The Files API is deliberately not used.** It would sidestep the size ceiling by letting a
request reference a `file_id` instead of carrying bytes. But files uploaded there **persist
at Anthropic until explicitly deleted**, which turns a transient transmission into a second
copy of a customer's bank statements held by a third party — and `app/privacy/page.tsx` is
about to describe this relationship to the person whose statements they are. Inline base64
keeps the honest sentence available: we transmit, nothing is retained there beyond the
model's own retention window.

**A file whose base64 payload exceeds the ceiling fails closed** with a stated reason. It is
not truncated, split, or downsampled: a partial statement passed to a completeness gate is
the one input that could reconcile while missing transactions.

PDFs are sent as a `document` content block; JPEG and PNG as an `image` block
(`ALLOWED_STATEMENT_MIME` permits exactly these three). The block precedes the text block.
PDFs are additionally bounded at 600 pages by the API.

**Files are processed sequentially, never in parallel.** A Worker has 128 MB of memory, and
a single file is held twice while in flight — once as raw bytes and once as its ~33%-larger
base64 encoding, so a 15 MB PDF occupies ~35 MB on its own. Fanning out over a 12-file batch
would exhaust memory before it saturated anything useful. `submitStatements` already reads
files sequentially for exactly this reason; the parse path follows it. The cost is
wall-clock time, which is acceptable precisely because §2 put a staff member rather than a
customer on the other end of the request.

## 5. Model, parameters, and the sampling trap

`claude-opus-5`, streamed, `max_tokens: 64000`.

**No sampling parameter is ever sent.** `temperature`, `top_p` and `top_k` are removed on
Opus 5 and a request carrying any of them returns a 400. This repo has already been bitten
by the near-miss: `lib/statement-parse/protocol.ts` exported `PARSE_TEMPERATURE = 0`
described as "sampling temperature for every parse call", which would have failed **every**
parse request at runtime, in a Worker, against real statements, with nothing in CI catching
it. The constant was removed in PR #200 and a test asserts the module exports no sampling
parameter. **This design adds the corresponding assertion on the request side**: a test
inspects the outgoing request body and fails if any sampling key is present. Variance is
controlled through the prompt and `output_config.effort`, and correctness through the gate.

**Streaming is required, not optional.** Thinking is **on by default** on Opus 5 (a change
from Opus 4.8, where omitting the parameter meant no thinking), and `max_tokens` caps
thinking *plus* response text together. A statement with 200 transactions produces a long
JSON body; a tight ceiling would truncate mid-array and surface as `stop_reason:
"max_tokens"` rather than as an obvious error. Streaming also avoids SDK HTTP timeouts at
this ceiling.

**Effort starts at the `high` default and is swept downward empirically.** This is an
unusually good case for tuning by measurement rather than judgement: the reconciliation gate
is a **hard, automated correctness oracle**. If a corpus of real statements still reconciles
at `medium` or `low`, the cheaper setting is demonstrably safe, and the sweep is a fact
rather than a preference. Record the chosen level and the corpus it was validated against.

**Zero data retention should be requested before real statements flow.** The default is
30-day retention, which is lawful, but ZDR is the better posture for bank data. Opus 5 is
ZDR-eligible. Note that Fable 5 is **not** — it mandates 30-day retention and returns 400
under ZDR — so the model choice and the retention posture are coupled.

**Prompt caching applies for free.** `buildBankStatementPrompt()` takes no arguments, so the
instruction block is byte-identical across every call. Opus 5's minimum cacheable prefix is
512 tokens. A `cache_control` breakpoint on the prompt block costs one line and makes every
file after the first in a batch cheaper.

## 6. Structured outputs — and the one trap that would silently wreck the design

Responses are constrained with `output_config.format` using a JSON schema that mirrors the
library's own zod shape. This drives malformed-JSON retries to near zero.

> ⛔ **Every amount field must be typed `string`, never `number`.**
>
> A JSON number becomes an IEEE-754 double the instant it is parsed. The entire integrity
> story of `lib/statement-parse/` rests on exact integer pence: the gate is an *equality*
> check with **zero tolerance**, which is only affordable because no float drift can occur.
> With floats you are forced into an epsilon, and an epsilon is exactly what lets a small
> genuinely-missing transaction through. Amounts cross the wire as strings for this reason,
> and a schema author writing the natural `"type": "number"` would destroy the guarantee
> while every test still passed and every statement still appeared to reconcile.
>
> A test asserts that no amount field in the schema is numeric.

`unreadable` stays **required** in the schema, mirroring the library's deliberate refusal to
default it to `[]`. Its docblock explains why: if the key is absent you cannot distinguish
"read everything confidently" from "forgot to report the gaps", and guessing the benign
reading defeats the escape hatch. A schema that made it optional would reintroduce exactly
that ambiguity.

**The library remains the authority.** `parseBankStatementResponse` still runs, still
validates, still fails closed. Structured outputs reduce the rate of unusable responses;
they do not replace validation, and nothing about the gate moves into the schema.

**The reconciliation rule is still never stated to the model.** `RECONCILIATION_LEAK_MARKERS`
already fails CI on any prompt phrase describing the identity. The schema is a new surface
that could leak it — a field description reading "must balance against the closing balance"
would be exactly the leak the markers exist to prevent. The schema's descriptions are
checked against the same marker list.

## 7. The flag, the disclosure, and the copy — all move together

**`config/ai-parse.ts`** introduces `AI_PARSE_ENABLED`, env-driven through `readEnv`,
unset ⇒ `false`, following `config/paper-post.ts`. Staging first; production is a separate,
later decision. While false the route `notFound()`s, so the endpoint effectively does not
exist.

**`config/subprocessors.ts` flips Anthropic from `planned` to `active` in this PR.** This is
enforced, not advisory — `test/subprocessors-gate.test.ts` fails CI otherwise, and it has
four independent detection signals. Adding `@anthropic-ai/sdk` to `package.json` trips the
dependency signal on its own. The privacy page renders from that config, so the entry's
bullet moves from "Would be processed in…" to present tense automatically; re-read the
rendered copy once after flipping.

The counterparty is **Anthropic Ireland, Limited**, not Anthropic PBC — the Commercial Terms
set it by customer residence and Allen Living Limited is registered in England & Wales. The
existing entry already records this, along with the two-leg transfer characterisation
(UK→EEA under adequacy, then EEA→US under the SCCs). Nothing there needs changing beyond
the status. Worth confirming before go-live that the Anthropic account is on **Commercial**
and not Consumer terms, since the DPA is incorporated only into the former.

**Two marketing sentences need splitting, not flipping.** Both bundle two claims:

- `app/page.tsx:49` — "Both the AI review and a one-tap bank connection via UK Open Banking
  are coming soon."
- `components/pseo/HowItWorks.tsx:19` — "Both the AI review and a one-tap UK Open Banking
  connection are coming soon."

Only the AI half becomes true. A blanket flip would claim a live bank feed that does not
exist and is still blocked on Plaid's commercial terms. `HowItWorks` renders on every pSEO
trade and town landing page, so the error would be wide.

**Two documentation files state the library is unwired and become wrong:** `CLAUDE.md`, and
`.claude/rules/document-intake.md` (whose "Statement parsing — built as a pure library,
UNWIRED" section and its ⛔ callout both describe the pre-transport state).

## 8. Audit — and a deliberate inversion of the existing order

`POST /api/admin/file-url` mints → logs → discloses, and its header explains the ordering:
`createSignedUrl` is an in-process HMAC, so a URL that is withheld cost nothing, whereas
logging first would leave a row asserting a disclosure that never happened.

**That reasoning inverts here.** The transmission *is* the disclosure, and it cannot be
recalled — once a customer's bank statement has been sent to a third-party processor, there
is no withholding it. So this route **logs before transmitting**, and a send that then fails
gets a follow-up `failed` row. A trail that occasionally over-reports an attempt is the
correct trade when the alternative is a silent, irreversible disclosure.

It is **fail-closed**, joining the three existing credential routes. No audit row ⇒ no
transmission. The justification is stronger here than for `file-url`: that route logs a
staff member reading a document they are already entitled to read; this one logs a
customer's financial data leaving the system boundary entirely.

New audit action: `statements_parsed`, with `outcome` covering `success | failed`.
Vocabulary additions go in `lib/admin/audit.ts` and a migration comment, following
`20260731120000_audit_upload_link_vocabulary.sql`. Metadata records the file path, byte
size, model id and token usage — **never** file contents, transcribed figures, or any part
of the model response. That extends the existing PII rule (metadata never holds message
bodies or note text) to the obvious new category.

## 9. Storage

New `parsed_statements` table, one row per **file**, not per batch.

| Column | Purpose |
| --- | --- |
| `id` | PK |
| `batch_id` | the `bank_statement_uploads` row |
| `lead_id` | denormalised, as elsewhere; no FK (audit-log precedent) |
| `file_path` | which object in the bucket this row describes |
| `outcome` | `reconciled` \| `failed` |
| `recon_code` | the `BankReconCode` when failed, else null |
| `parsed` | the validated `ParsedBankStatement` structure |
| `model` | model id actually used |
| `usage` | input / output / cache token counts |
| `parsed_at` | server-stamped |

Posture matches every other table: RLS enabled with **no policies**, grants revoked from
`anon, authenticated`, service-role only, append-only trigger. A re-parse writes a new row
rather than mutating one, so the history of what was sent and what came back is intact.

**The raw model text is not stored.** It is the same financial data in a second shape, and
holding two copies widens the retention surface for no diagnostic gain — the validated
structure plus the recon code answers every question the raw text would.

**Failed reconciliations are stored, with their issue code.** A failure is a finding, not an
absence: `BALANCE_MISMATCH` on one month is exactly the signal staff need, and discarding it
would make a failed parse indistinguishable from one never attempted.

## 10. Partial batches

Files are parsed independently and each gets its own row with its own outcome. The
batch-level chain (`reconcileBankBatch`) runs **only if every file reconciled**.

```
parsed_statements
  jan.pdf   reconciled
  feb.pdf   reconciled
  mar.pdf   failed        BALANCE_MISMATCH
  apr.pdf   reconciled

batch: PARTIAL (3/4)
batch chain: NOT RUN — gap at mar
```

This is the right shape for two reasons. Staff get a per-file diagnostic instead of one
opaque batch failure, and a re-run after fixing one statement does not pay to re-parse the
three that were fine. And the batch gate genuinely cannot run over a gap: its whole purpose
is chaining each statement's closing balance to the next one's opening balance and checking
the periods join up, so a missing month makes the chain meaningless rather than merely
incomplete.

**A partial batch cannot flow downstream.** `groupMoneyOut` takes
`Reconciled<ParsedBankStatement>[]`, and only a fully-chained batch should be handed to the
categorise step when it is built — otherwise a subbie's expenses would be proposed from a
year with a month missing, which under-claims silently.

## 11. Failure handling

Every failure mode fails closed and is recorded rather than swallowed:

| Failure | Behaviour |
| --- | --- |
| Signed URL unavailable | row not written, per-file error reported, batch marked partial |
| File exceeds the base64 ceiling | refused with a stated reason; never truncated or split |
| Audit row cannot be written | **nothing is transmitted** (§8) |
| Anthropic returns a non-2xx | per-file failure, reason recorded, no row in `parsed`; retryable |
| `stop_reason: "refusal"` | treated as a hard failure — checked *before* reading content |
| Response fails `parseBankStatementResponse` | per-file failure with the validator's own message |
| Reconciliation fails | row stored with `outcome: failed` and its `recon_code` |

`stop_reason` is checked before `content` is read. On a refusal the content array is empty
or partial, so code that indexes `content[0]` unconditionally throws — and a bank statement
is exactly the kind of financial document a classifier could plausibly decline.

**Nothing is logged that contains file contents or transcribed figures.** The existing rule
in `lib/bank-statements/store.ts` ("must NEVER log file contents") extends unchanged.

## 12. Tests

Pure-unit, no network:

- Request assembly per MIME type — PDF yields a `document` block, JPEG/PNG an `image` block,
  block precedes text.
- **No sampling parameter** appears in the request body (the §5 trap).
- **No amount field in the schema is numeric** (the §6 trap).
- Schema field descriptions carry no `RECONCILIATION_LEAK_MARKERS` phrase.
- Oversize file is refused rather than sent.
- `stop_reason: "refusal"` is handled before content access.

Route-level:

- Flag off ⇒ 404; non-admin ⇒ 403 (shared `requireAdminApi` behaviour).
- Audit write failure ⇒ no transmission, 503.
- Partial batch ⇒ per-file rows written, batch chain not run.

## 13. Sequencing

One PR. The flag flip, the sub-processor status change, the marketing copy split and the two
documentation corrections must land **together** — a transport merged without the disclosure
publishes a privacy policy that omits a recipient of a customer's bank statements, and the
gate is specifically built to make that impossible to do by accident.

Note the project's standing migration hazard: applying a migration to the shared
`quibo-test` project from a feature branch while other branches are in flight is what makes
the `develop` Deploy fail at "Apply database migrations". Only one branch should touch
`quibo-test` at a time.

## 14. Follow-on work, explicitly not in this PR

- **Categorise transport** — the next PR, consuming fully-reconciled batches.
- **CIS statement parsing** — separate bucket, table and gate.
- **Customer-facing parse** — needs the job/polling machinery described in §2.
- **ZDR confirmation** — an account-level action, not code.
- **Effort sweep** — run once a corpus of real statements exists on staging; record the
  chosen level and the evidence.
