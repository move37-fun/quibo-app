# Automatic parse and categorise on upload — design

**Date:** 2026-09-03
**Task:** `Ms9HbPrPEdxzNvthNek7fi` — "Trigger parse and categorise automatically when a
customer submits statements" (Campaign 3 launch, due 11 Sep)
**Parent decision:** `2026-09-03-campaign-3-full-build-design.md`, decision 6 — which
fixes *where* the hook goes and *that* it needs caps, idempotency and background
execution. This spec designs the mechanism, which that decision left open.
**Approved by Gabriel, 2026-09-03:** approach A (the `waitUntil` trampoline), ops alert
only.

---

## 1. The decision

A customer who uploads bank statements gets their questions and their figure with
nobody at Quibo doing anything. The operator click comes out of the middle of the
self-serve journey; the admin route stays as a fallback, so the human path is
**bypassed rather than removed**.

Rich's licence for this, 2026-09-02 (01:02:36):

> "Let's just get it so you're happy with it. The whole flow's there. The AI is
> working. Even if it's not great, as long as it's working, so we can go through a
> payment and then we can test it properly."

⚠️ **Do not re-apply the volume test.** The task was parked on 2026-08-28 on the
grounds that the campaign was not converting and volume did not make the click the
bottleneck. Both were re-measured on 2026-09-02 and are still unmet — three document
events in six weeks, 47 CIS links minted against one submission. Those conditions are
**moot, not unmet-and-waiting**: this is a product decision, not a throughput
threshold. The measurement was correct and is no longer the deciding question.

## 2. Non-goals

- **No customer-visible failure state.** Deferred deliberately — see decision 8.
- **No Cloudflare Queues, cron triggers or Durable Objects.** See decision 1.
- **No customer-facing notification** when the pipeline finishes. `/dashboard` already
  says "We'll let you know as soon as we have questions for you", which no code path
  makes true today; this spec does not make it true either. Recorded as a known
  falsehood in §9 rather than quietly inherited.
- **No CIS parsing.** That is decision 7 of the parent spec and its own task
  (`84Y8hTyd8D4EZuK7G7gW4X`), sequenced after this one.
- **No change to any regulated figure, gate or taxonomy.** `AI_PARSE_ENABLED`,
  `EXPENSE_CATEGORISE_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF` and
  `SECOND_CHECK_SIGNED_OFF` are read exactly as they are today.
- **No polling on any customer surface.** Status still changes on page load.

## 3. What the code actually is

Five findings from the pipeline audit. Each one invalidates something the parent
decision or the task note assumes, so they are recorded before the design.

**1. There are no async primitives at all.** Not few — zero. `waitUntil` appears
nowhere in the repo, and `wrangler.jsonc` declares no queues, no `triggers`/`crons`,
no Durable Objects, no KV/D1/R2 and no service bindings. Its complete inventory is
`main`, `compatibility_date`, three `compatibility_flags`, `assets`, `observability`
and two environments carrying only `routes` and `vars`. **Nothing background is proven
on this deployment.**

**2. `waitUntil` is nevertheless available today, with no new bindings.** OpenNext's
`getCloudflareContext()` returns `{ env, cf, ctx }` where `ctx` is the
`ExecutionContext` (`node_modules/@opennextjs/cloudflare/dist/api/cloudflare-context.d.ts:51`).
The repo reads `env` from it in three places and has never touched `ctx`. This is the
fact that decides the mechanism: deferred work needs no `wrangler.jsonc` change and no
customisation of the worker entry OpenNext generates at `.open-next/worker.js`.

**3. The parse route is per-FILE, not per-batch.** `POST
/api/admin/bank-statements/[batchId]/parse` takes a mandatory body `index` and parses
one file; its own header records that it used to loop and returned 524. With
`MAX_BANK_STATEMENT_FILES = 12` (`config/uploads.ts:62`), a full pipeline is **up to 14
sequential steps** — twelve Opus-5 `effort: "high"` streamed calls, then `chain`, then
`categorise`. That is minutes of wall clock. "Fire the trigger from the upload request"
cannot work in any form.

**4. There is no batch state to advance.** `bank_statement_uploads` has **no status
column** — the full column set is ids, `account_label`, period, `files` jsonb,
`file_count`, consent and `uploaded_at`. Batch state is *re-derived on every read* by
`summariseParsedFiles` + `assessBatchForGrouping` (`lib/bank-statements/parsed-status.ts`),
shared by five call sites specifically so they cannot drift. The upload row **is** the
batch; its `id` doubles as the storage path prefix. There is nothing to transition.

**5. The existing idempotency guards are documented as unlocked.**
`categorise/route.ts:86-89`: *"KNOWN LIMIT: the step-9 'already attempted' guard is
unlocked, same as the parse route's equivalent. Two admin tabs can both pass it before
either has written a row, and both will transmit."* There is no advisory lock, no
`SELECT … FOR UPDATE` and no unique constraint serialising a run. An auto-trigger
racing a human click is that same defect with money attached.

**Two corrections to the record while we are here.** There are **three** upload doors,
not two: the calculator-session route, the token route, and
`POST /api/dashboard/bank-statements/submit` (the signed-in customer door, whose
ownership proof is `findAdoptableCases(profile.email)` and is the strongest of the
three). Both `.claude/rules/document-intake.md` ("**TWO doors, one store**") and
`lib/bank-statements/store.ts:17` ("there are TWO ownership proofs") are stale on this,
though the store's own doc adds the third at line 34.

## 4. Mechanism — the `waitUntil` trampoline

**One internal route performs exactly one step per invocation.** It answers `202`
immediately, then inside `ctx.waitUntil` does its single unit of work and dispatches
the next hop — which also answers in milliseconds. Each invocation therefore holds
**one model call**, which is the same budget the admin route already survives
synchronously today, only moved off the response path.

```
writeBatch (all three doors)
  └─ await kickOffStatementPipeline(batchId)      ← returns in ms, errors swallowed
       └─ POST /api/internal/statement-pipeline/step  { batchId, step:"parse", fileIndex:0, hop:0 }
            ├─ 202 Accepted (immediately)
            └─ ctx.waitUntil:
                 1. claim the step   (unique-index insert; conflict ⇒ stop)
                 2. check the caps   (counts over claim rows; over ⇒ stop + alert)
                 3. run the step     (lib/bank-statements/pipeline.ts)
                 4. dispatch the next hop, await only its 202
                 5. terminal ⇒ record outcome; non-success ⇒ ops alert
```

**Why awaiting the dispatch is correct and not a nesting trap.** The repo's established
idiom for a side effect that must not fail the request is **await + swallow**, not
fire-and-forget — `submit-by-token/route.ts:112-119` awaits the ops SMS with the
comment *"Awaited so the Worker isn't torn down mid-request"*. A plain
fire-and-forget `fetch` can be discarded before it is dispatched. Awaiting works here
only because the receiving hop responds **before** doing its work: hop *N* waits for
hop *N+1*'s headers, which arrive in milliseconds, so the chain does not collapse back
into a single 100-second budget. **If a future edit makes the step route do its work
before responding, the whole mechanism silently reverts to the 524 the per-file split
was created to fix.** That ordering is load-bearing and is asserted by test.

**Why a self-`fetch` reaches a fresh Worker.** `compatibility_flags` includes
`global_fetch_strictly_public`, so a subrequest to our own hostname goes out through
the public edge and lands as a **new Worker invocation** rather than looping back
inside the same isolate. The flag is already set for unrelated reasons; the trampoline
depends on it. Recorded here because removing it would break this quietly.

**Base URL.** The self-dispatch target comes from `BASE_URL`, already read by
`app/robots.ts`. Unset ⇒ no dispatch, treated exactly like an unset
`OPS_ALERT_NUMBER`: alerts and automation are *off*, not broken.

### Approaches rejected

**Cloudflare Queues** is the correct long-term answer — durable, native retries, a
dead-letter queue. It needs a `queues` binding *and* a `queue()` handler, which means
customising the worker entry OpenNext generates. Unproven here, and a new deploy
surface eight days before launch. Revisit in a quiet week; the pipeline library this
spec extracts is the seam it would plug into, so the migration is a change of driver,
not of logic.

**An external driver (n8n)** needs zero Cloudflare surface, is already a disclosed
sub-processor with a live workflow and a shared-secret route pattern, and driving N
sequential HTTP calls with retries is what it is for. Rejected because orchestration
would leave the repo — unversioned, untested — and put a third party in the path that
gates a customer's ability to pay. `LEAD_FORM_TOKEN` still not being set on production
is a live demonstration of how that dependency fails.

**The customer's browser** is rejected even though `components/admin/StatementParseRunner.tsx`
already proves client-driven sequencing works (it walks indices strictly sequentially
with a `stopRef`, then calls `chain` once — a `Promise.all` there is commented as a
524). The customer closing the tab would stall the pipeline, which is the requirement.

## 5. Idempotency — a lease, taken by unique index

**New table `bank_statement_pipeline_steps` with a PARTIAL unique index on
`(batch_id, step, file_index) WHERE outcome = 'claimed'`, claimed by INSERT BEFORE the
work runs.** A conflicting insert means another runner holds that step, so this one
stops. On completion the row moves to `succeeded` or `failed`, which frees the slot.

This is the design's most load-bearing choice, and it is chosen because it **closes
finding 5 rather than adding a second unlocked guard.** The existing 409s
(`already_reconciled`, `already_categorised`) are read-then-decide and stay exactly as
they are — they are good error messages. The index is what makes concurrency safe, and
~~because both the automatic path and the admin fallback go through the same claim, a
racing human click and a running pipeline become mutually exclusive for free.~~

⛔ **THE STRUCK SENTENCE IS FALSE, AND IT WAS FALSE HERE BEFORE IT WAS ANYWHERE ELSE —
see §13.4.** The admin path does **not** go through the claim: `claimPipelineStep` has
one non-test caller, `advancePipeline`, while both admin routes call
`runParseFile`/`runCategorise` directly and take no lease. **What the lock actually
serialises is automatic runs against each other** — two hops of the self-invoking chain
can never both transmit the same file, and the caps in §6 are counted off those same
claim rows. **What it does not do:** close the pre-existing two-admin-tabs race (that is
unchanged by this build), or exclude a human clicking parse during an automatic run.
The rest of this section stands. The expiry paragraph below inherits the same
correction: a stale lease was never blocking the admin fallback, only a later automatic
attempt at the step.

⚠️ **The index must be PARTIAL, and this is the subtle part.** A plain
`UNIQUE (batch_id, step, file_index)` would make each step claimable exactly **once per
batch lifetime**, which silently breaks two paths that work today: the parse guard
refuses only *reconciled* files precisely so a **failed** one can be re-sent, and
`force: true` exists to re-run a reconciled one. Scoping uniqueness to live claims
keeps the lock while leaving retries possible.

⚠️ **A lease needs an expiry or a crashed runner blocks the step forever** — including
for the admin fallback, which is the thing meant to rescue it. A row left at `claimed`
for longer than `PIPELINE_LEASE_TTL_MS` (10 minutes, well above the ~90-second model
call it guards) is treated as expired and taken over, the takeover recorded as its own
row.

**This table is therefore NOT append-only, unlike its two siblings, and the difference
is deliberate.** `parsed_statements` and `categorise_proposals` are records of a
disclosure that cannot be recalled; forgetting one would forget that a customer's
document was transmitted. A lease is **operational state, not history** — it says who
holds a step right now. The disclosure record is untouched by this spec:
`admin_audit_log`, `parsed_statements` and `categorise_proposals` all stay append-only,
all still log-before-transmit, and the audit row remains the durable proof that a
transmission happened. So a trigger blocks `DELETE` outright and permits `UPDATE` of
`outcome`, `detail` and `finished_at` **only** — `batch_id`, `step`, `file_index` and
`created_at` are immutable, so a lease cannot be quietly re-pointed at another batch.

`file_index` is `-1` for the batch-scoped steps (`chain`, `categorise`) so one index
covers both granularities. A nullable column would not: Postgres treats NULLs as
distinct in a unique index, so every `chain` claim would succeed and the lock would
silently do nothing for exactly the two steps that are batch-wide.

RLS on, no policies, `revoke all from anon, authenticated` — service-role only, like
every other table. **No FK on `lead_id`**, matching the sibling tables' stated
reasoning.

Columns: `id`, `batch_id`, `lead_id`, `step`, `file_index`, `hop`, `outcome`,
`detail`, `created_at`, `finished_at`. `outcome` carries **no CHECK constraint**,
deliberately and for the documented reason — a vocabulary drift would take the pipeline
down, and the TypeScript union is the source of truth.

## 6. Caps — built first, not last

This is the **first unbounded spend path in the application**, and nothing in the app
rate-limits anything today. The admin click has been doubling as the spend gate.
Worse, the trampoline is self-invoking, so one bug is not a slow leak but a loop.

Three ceilings, all plain constants in `config/auto-pipeline.ts` so they are
reviewable in the diff and unit-testable, counted from claim rows:

| Cap | Value | Why |
|---|---|---|
| Steps per batch | `MAX_BANK_STATEMENT_FILES + 4` = 16 | 12 files + chain + categorise, plus two spare. The spare is headroom for a **manual** admin retry or a lease takeover, both of which append a claim row — this build has no automatic retry (§11) |
| Batches per lead per day | 3 | A subbie re-uploading repeatedly must not re-run the pipeline unboundedly |
| Steps per day, globally | 300 | ≈20 full batches. Far above expected launch volume (28 leads in six weeks) and low enough that a runaway loop stops |

Plus a `hop` counter in the request body, refused above the per-batch ceiling. The two
guards are deliberately different in kind: the claim table stops the *same* step
re-running, the hop counter stops a mutating loop that keeps selecting *new* steps.

**`AUTO_PIPELINE_ENABLED`** (`config/auto-pipeline.ts`) is env-driven, unset ⇒ false,
mirroring `AI_PARSE_ENABLED` and `PAPER_POST_FLOW_ENABLED`. It is **separate** from
`AI_PARSE_ENABLED` and `EXPENSE_CATEGORISE_ENABLED` — both already set in production —
so automation can be killed without killing the admin click, which is the fallback.

## 7. Audit — fail-closed, with a *named* system actor

Log-before-transmit is preserved exactly. Both admin routes invert the ordering used
by `file-url` and log first, refusing with `503 audit_unavailable` if the row did not
land, on the stated reasoning that *"the transmission IS the disclosure and it cannot
be recalled"*. An automatic run does not weaken that; it is the case where it matters
most, because no human is watching.

`AuditEntry.actor` is already `Profile | null`, and `admin_audit_log.actor_id` is a
nullable `uuid` with **no FK** (deliberate — deviation 1 of `20260728120000`). But a
bare `null` there already means *"identity couldn't be resolved"*, so automatic runs
must not reuse it: that would make a system action indistinguishable from a broken
one. They carry a reserved `actor_email` label instead, which `/admin/audit` already
treats as the display fallback when `actor_id` resolves to no profile.

Actions stay as they are: `statements_parsed` and `categorise_proposed`. Metadata
gains nothing beyond the existing `{ bytes, mime, model }` / `{ merchants, model,
batchId }` — the PII rule is unchanged, and no transcribed figure, merchant key or
amount goes near it.

## 8. Failure surfacing — ops alert only

**Gabriel's decision, 2026-09-03: ops alert only; the customer-visible state is
deferred.**

Reconciliation is **zero-tolerance** by design — `reconcileBankStatement` refuses on
any declared unreadable line, a missing balance, or a single penny of discrepancy,
with the stated reasoning that *"any epsilon here would exist only to swallow a real
discrepancy"*. So an unreconcilable batch is a **normal** outcome, not an edge case.

Today it renders **identically to a batch uploaded thirty seconds ago**:
`loadCaseProposals` collapses every non-ready verdict into one
`{ kind: "awaiting_processing" }`. With the operator removed, nobody notices and the
subbie waits forever, one step short of paying. That is the sharpest edge of this
build and it is being accepted knowingly for now.

What ships instead:

- `lib/ops/notify.ts` gains a **pipeline-outcome alert** — SMS to `OPS_ALERT_NUMBER`,
  no PII beyond a lead id and a batch id, fail-soft, on a stalled, capped or failed
  pipeline. It reuses a proven channel (SMS, not WhatsApp, because staff are outside
  any 24-hour customer-service window).
- The **documents-received** alert moves into `writeBatch`, which fixes a shipped bug:
  `notifyOpsDocumentsReceived` is called from only **two of the three** doors, so it is
  silent for a signed-in customer uploading from their own dashboard — the main
  self-serve path. The CIS door keeps its own call, since CIS does not go through
  `writeBatch`.
- The alert copy changes. It currently reads *"Run parse + categorise so they can be
  asked their questions"*, which becomes wrong the moment this ships.

## 9. Where the hook goes, and what gets extracted

**Hook `writeBatch`** (`lib/bank-statements/store.ts:511`), the private method all three
doors funnel through — not the routes. The task note is emphatic and the reason is
empirical: *"Per-route wiring has already produced exactly this bug once."* The store
learns one new call, mirroring how it would learn `notifyOpsDocumentsReceived`.

⚠️ **The kickoff must never fail an upload.** The files are already in the bucket and
the row is already inserted when it fires. It is `await`ed (so the Worker is not torn
down mid-dispatch) and swallows everything, exactly like the ops SMS. No `ctx`, no
`BASE_URL`, no token, flag off — every one of those is a silent no-op, so unit tests
and local dev behave identically to production-with-automation-off.

**Extract the orchestration into `lib/bank-statements/pipeline.ts`.** `runParseFile`,
`runChain` and `runCategorise` move out of the three admin routes (343 + 470 + 152
lines, mostly guards), which become thin admin-auth wrappers over the same functions.
Every non-admin guard — flag, key, batch lookup, idempotency, audit-before-transmit —
lives in the shared function, so the human fallback and the automatic path **cannot
drift**. Two implementations of "transmit a customer's bank statement to a model" is
the outcome to avoid; this is the fix-at-cause shape.

Step selection is a **pure function** — `nextStep(files, parsedStatuses, proposals)` —
so the state machine is unit-testable without a network, a clock or a model. It reads
the same derived predicates the routes already use (`summariseParsedFiles`,
`assessBatchForGrouping`, `summariseProposals`); it does not add a sixth copy.

**One small tidy, flag it if unwanted:** `timingSafeEqual` is duplicated in four files
(`lib/whatsapp/incoming.ts`, `app/api/bank-feed/link/route.ts`,
`app/api/cis-documents/link/route.ts`, `app/api/leads/from-lead-form/route.ts`). This
build needs a fifth caller. Rather than add a fifth copy of a bearer-comparison
routine, it moves to `lib/crypto/timing-safe.ts` and all five call sites use it — a
mechanical change to a pure eight-line function.

**The internal route's own secret** is `PIPELINE_TOKEN`, deliberately not
`LEAD_FORM_TOKEN` or `CIS_OPS_TOKEN`, on the reasoning already written into
`from-lead-form/route.ts:10-11`: *"revoking one door must never close the other."*
Unset ⇒ locked, not open.

## 10. Testing

| What | How |
|---|---|
| Step selection | Pure unit tests over `nextStep` — every combination of unparsed / reconciled / failed files, chained and unchained batches, proposals present |
| Caps | Pure predicates over counts; a test per ceiling, including the boundary |
| Claim conflict | The store method returns a distinct `already_claimed` result rather than throwing, asserted directly |
| The lease permits retries | A **failed** step can be re-claimed, and a reconciled one can be re-claimed under `force` — the two paths a non-partial unique index would have broken |
| The lease expires | A row stuck at `claimed` past `PIPELINE_LEASE_TTL_MS` is takeable; one inside the TTL is not |
| The lease is immutable where it matters | `batch_id` / `step` / `file_index` / `created_at` cannot be updated, and no row can be deleted |
| Trampoline ordering | **The step route responds before its work runs.** Asserted, because a future edit reversing it silently restores the 524 |
| Door coverage | A test that all three doors reach the kickoff, since a per-door regression is the specific bug this shape exists to prevent |
| Kickoff is non-fatal | An upload still succeeds with no `ctx`, no `BASE_URL`, no token and the flag off |
| Audit | A system-actor row carries the reserved label, not a bare null; a failed audit write still refuses to transmit |

**What no test can prove:** that `waitUntil` behaves on the real runtime. `npm run
preview` is the check (it runs the worker on the Cloudflare runtime locally), and
staging is the proof — see the criterion below, which is the whole reason that staging
step is not a formality. Note also that `ANTHROPIC_API_KEY` is proven **non-empty** in
both environments but has never been exercised against a real parse in production —
quibo-live has run zero parses. **The first real customer upload is still the first
proof the key works**, and it will now happen with no operator watching, which is why
§8's alert is part of this build rather than a follow-up.

### Enablement — the staging proof, and its exact pass/fail

Enablement is a decision, not a build task; the ordered steps live at the foot of the
plan (`docs/superpowers/plans/2026-09-03-auto-parse-categorise-trigger.md`). One of them
carries a criterion sharp enough to belong here, because getting it wrong means shipping
the one defect this design cannot detect from the inside.

**The first thing staging actually runs is a TWO-FILE specimen batch** (step 2 of that
list, after setting the flag and the token) (`scripts/gen-statements.mjs` — its
statements reconcile exactly; AI-generated ones land `unreconciled` with no visible
error). Two files, never one.

- **PASS:** both files appear in `parsed_statements`, then categorise runs, then
  `/dashboard/questions` reaches `answer_questions` — with no admin click anywhere.
- **⛔ FAIL — and this is the shape to watch for: the batch stops at EXACTLY ONE parsed
  file, with NO ops alert.** That is `waitUntil` being accepted by the platform and then
  dropped, and it is the only thing that produces that signature. Hop 0 ran (it is the
  awaited kickoff fetch), it parsed file 1 and dispatched hop 1, hop 1 answered 202 —
  and its scheduled work never ran. Silence is the diagnostic half: every *refused* hop
  already alerts (`dispatch_failed`, `kickoff_failed`), and a hop that answers 202
  without scheduling alerts too (`hop_not_scheduled`, from the `scheduled` field the
  step route echoes). A stop with **no** alert at all means the hop was accepted,
  reported as scheduled, and still did not run. Do not enable production on it; the
  answer is Cloudflare Queues (§4/§12), not a retry.
- **A ONE-FILE BATCH PROVES NOTHING** and must not be used. Its chain terminates at hop
  1 either way: with `waitUntil` working, hop 1 finds nothing left to parse and moves to
  categorise; with `waitUntil` dropped, hop 1 never runs. A healthy single-parse result
  is indistinguishable from the failure. Two files is the smallest batch where a second
  parse must happen, so the second file is the observation.

Everything else at enablement is per-environment configuration, and the two traps there
are already in CLAUDE.md's corrections list: `wrangler secret put` with no TTY uploads
an empty string and still prints success, and a secret takes ~60–90s to propagate, so
probe repeatedly and require a consistent answer.

## 11. Risks

1. **`waitUntil` is unproven here.** Mitigated by one model call per invocation — the
   same budget the admin route survives synchronously today. The trampoline strictly
   relaxes the existing constraint rather than testing a new one.
2. **A self-invoking chain is a spend risk, not a leak.** Mitigated by §6, built first.
   The flag is default-closed and separate from the two already open in production.
3. **A dropped hop stalls a batch mid-pipeline.** The admin route remains the manual
   fallback and the ops alert names the batch. There is **no automatic retry** in this
   build — a queue would give one natively, which is the strongest argument for
   approach B later. The lease TTL (§5) is what keeps a stall *recoverable* rather than
   permanent: it frees the step for the human fallback instead of leaving it held by a
   runner that is never coming back.
4. **Unreconciled batches are common and invisible to the customer.** Accepted,
   §8. This is the item to revisit first after launch.
5. **Migration sequencing.** The new table touches shared `quibo-test`; applying it from
   a feature branch while another branch is in flight is what makes the `develop`
   Deploy fail at "Apply database migrations". Only one branch touches it at a time.

## 12. Deferred, with reasons

- **Customer-visible pipeline state**, §8 — the first thing to pick up afterwards.
- **Cloudflare Queues**, §4 — the pipeline library is the seam it plugs into.
- **Automatic retry** of a failed step. A failed parse is already re-sendable (the parse
  guard refuses only *reconciled* files), so this is a driver feature, and the driver
  is the part being replaced later.
- **Splitting parse from categorise.** The task note allows it only for a correctness
  reason — a subbie uploading three months piecemeal — never for a spend one, since at
  this volume the cost argument is worth roughly nothing. The linear pipeline already
  handles it correctly: `categorise` refuses an incomplete or unchained batch, and
  refuses a superseded one, so a later batch supersedes rather than races.
- **Making "We'll let you know" true.** No transactional email path exists in the
  application at all, which is why item 11 of the parent spec is the designated slip.

## 13. Deviations from this design, as built

Recorded on 2026-09-04 (Task 10), after all nine build tasks landed. Each is a
departure from what §§4–9 above describe, not a bug — the design's own words are kept
above unedited so the reasoning that led to them stays visible, and this section is
where "what actually shipped, and why it moved" lives instead.

1. **There is no `chain` step, though §5 sketched one.** §5 says `file_index` is `-1`
   for "the batch-scoped steps (`chain`, `categorise`)", and §6's caps table prices a
   batch at "12 files + chain + categorise, plus two spare" (`MAX_BANK_STATEMENT_FILES
   + 4` = 16). As built, `PipelineStepName` (`lib/bank-statements/pipeline-lease.ts`)
   is only `"parse" | "categorise"` — there is no third value, no third claim, and no
   HTTP hop for it. The `POST /api/admin/bank-statements/[batchId]/chain` route stays
   exactly as it was: **read-only**, writing no row and taking no audit entry, because
   what it reports is `assessBatchForGrouping` (`lib/bank-statements/parsed-status.ts`)
   — a pure function over already-stored `parsed_statements` rows, not a transmission.
   The automatic trampoline calls that same function **in process**, inside
   `advancePipeline` (`lib/bank-statements/pipeline-runner.ts`), to decide whether the
   batch is ready for categorise — there is nothing left for a dedicated step to claim
   or dispatch. So both a batch-wide HTTP hop and a lease claim for it disappeared, and
   the per-batch cap actually shipped as `MAX_BANK_STATEMENT_FILES + 3` = 15
   (`config/auto-pipeline.ts`), not `+ 4` = 16 — the "two spare" headroom for a manual
   admin retry or a lease takeover is unchanged; only the chain step's own claim is
   gone, since it was never claimable to begin with.

2. **The step route's body is `{ batchId, hop }`, not `{ batchId, step, fileIndex,
   hop }`.** §4's mechanism diagram sketches the first hop as `POST
   /api/internal/statement-pipeline/step { batchId, step:"parse", fileIndex:0, hop:0
   }`. As built (`app/api/internal/statement-pipeline/step/route.ts`), the body is
   validated to carry only a uuid `batchId` and a non-negative integer `hop` —
   `readStepBody` rejects anything else, and the route's own header states the reason
   in caps: **"THE BODY CANNOT NAME THE STEP."** `nextStep` derives the step and file
   index server-side from the batch's own persisted state (`summariseParsedFiles` +
   `proposalsAttempted`), the same derivation `advancePipeline` already needs to decide
   what to run. Letting a caller name the step instead would let a forged or replayed
   request choose **which customer document to re-transmit** — the request is
   bearer-authenticated (`PIPELINE_TOKEN`), not tied to a specific document, so a
   captured or replayed token would otherwise be a way to pick a target rather than
   merely restart a known one.

3. **`PIPELINE_STEP_PATH` lives in `config/auto-pipeline.ts`, not beside
   `dispatchNextHop`.** The design does not fix where the constant lives; placing it in
   `lib/bank-statements/pipeline-runner.ts` next to the function that uses it most
   (`dispatchNextHop`) reads as the natural home and was tried first. It creates a real
   import cycle: `lib/bank-statements/store.ts` imports `kickOffStatementPipeline`
   (`pipeline-kickoff.ts`) to fire hop 0, `pipeline-kickoff.ts` needs the path constant,
   and `pipeline-runner.ts` — the obvious place to put it — already imports
   `lib/bank-statements/store.ts` to read a batch inside `advancePipeline`. That closes
   the loop: store → kickoff → runner → store. `config/auto-pipeline.ts` is a leaf
   module (it imports only `readEnv` and `MAX_BANK_STATEMENT_FILES`), already imported
   by every part of the pipeline for the gate and the caps, so it is the one place both
   the kickoff and the runner can read the path from without creating a cycle. Both
   modules' own headers record this reasoning (`pipeline-kickoff.ts`'s "Deliberately
   NOT the same function as `dispatchNextHop`" note, and `config/auto-pipeline.ts`'s
   "IT LIVES HERE, IN A LEAF MODULE, ON PURPOSE" comment on the constant itself).

4. **⛔ THE LEASE DOES NOT SERIALISE A HUMAN CLICK AGAINST AN AUTOMATIC RUN. §5 SAID IT
   DID, AND THAT WAS WRONG IN THE SPEC BEFORE IT WAS WRONG ANYWHERE ELSE.** This is not
   a build deviation like the three above — the code is right and the design was not,
   which is why it is recorded here rather than fixed in the code. §5 asserted that
   "because both the automatic path and the admin fallback go through the same claim, a
   racing human click and a running pipeline become mutually exclusive for free". They
   do not. As built, `claimPipelineStep` (`lib/bank-statements/pipeline-lease.ts`) has
   exactly ONE non-test caller — `advancePipeline`
   (`lib/bank-statements/pipeline-runner.ts`) — and both admin routes call
   `runParseFile` / `runCategorise` **directly, taking no lease**. So the lock
   serialises **automatic runs against each other and nothing else**: two hops of the
   self-invoking chain cannot both transmit the same file, and the §6 caps are counted
   off the same rows. The two-admin-tabs race the design set out to close is
   **unchanged** by this branch, and an admin clicking parse during an automatic run is
   **not** excluded.

   **The build's choice is right anyway, and reverting to the design would be the
   mistake.** The admin click is the human fallback everything else here leans on — the
   ops alert's own copy ends "Run parse + categorise from /admin", and §11's answer to a
   dropped hop is that route. Making it claim a lease changes that fallback into
   something that can be refused: a stale claim, a Supabase blip returning
   `unavailable`, or a lease held by a runner that has already died would each turn a
   rescue click into a silent no-op, on the exact path a customer is stuck on. It would
   also mean the admin routes could no longer be described as "everything a background
   runner needs, plus admin auth" — they would gain a distributed-lock dependency that
   exists for automation's sake. The correct scope for a lock introduced by the
   automatic trigger is the automatic trigger.

   **What was actually deferred is the ORIGINAL race** — two admin tabs both passing
   `already_reconciled` / `already_categorised` and both transmitting. It predates this
   branch, is unchanged by it, and stays recorded as a KNOWN LIMIT on `runCategorise`'s
   own doc comment and in `.claude/rules/document-intake.md`. Closing it means making
   the admin routes claim too, which is a decision about the fallback and belongs to
   whoever takes that on — not a side effect of shipping automation.

   Corrected in four places on 2026-09-04 (Task 11): this section, `pipeline-lease.ts`'s
   header, the migration header, and the intake rule. The lease TTL's stated purpose
   travelled with the same false premise ("so a crashed runner cannot hold a step
   against the admin fallback") and was corrected alongside it in
   `config/auto-pipeline.ts`, `pipeline-lease.ts`, `pipeline-runner.ts`, the migration
   and the rule — a stale lease blocks a **later automatic attempt**, never a human.
