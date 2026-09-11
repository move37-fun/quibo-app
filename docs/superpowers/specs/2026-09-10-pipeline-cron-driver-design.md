# Finishing a long statement batch: a Cloudflare cron driver

**Date:** 2026-09-10
**Status:** design approved, not yet implemented
**Supersedes nothing.** Extends the automatic pipeline
([2026-09-03-auto-parse-categorise-trigger-design.md](2026-09-03-auto-parse-categorise-trigger-design.md))
and the bounded-retry work
([2026-09-10-parse-visibility-and-bounded-retry.md](../plans/2026-09-10-parse-visibility-and-bounded-retry.md)).

## 1. The problem, and the measurement that settles it

A statement batch of more than ~14 files **cannot finish in one chain**, and the reason is a
hard platform limit rather than a bug in our code.

`dispatchNextHop` advances the pipeline by having the Worker `fetch` its own zone route. That
is a Worker invoking itself, and **Cloudflare caps a self-invocation chain at 16**
(`CF-EW-Via` decrements per invocation; at zero every further subrequest is refused with
**error 1019, "Worker hit loop limit"**). Our chain spends that budget like this:

| Invocation | What it is |
| --- | --- |
| 1 | the upload request (`submit-by-token`), which calls `kickOffStatementPipeline` |
| 2–15 | hops 0–13, one parse each |
| 16 | hop 14 — **refused, 1019** |

That is why five separate staging batches died after exactly 14 hops, and why the sixth did
too once we could finally read the error:

> `batch_unreadable — error code: 1019` (batch `0dd2de31`, 10 Sep 2026)

### 1.1 What was ruled out, with evidence

- **Not a dropped `waitUntil`.** `dispatch_failed` and `hop_not_scheduled` never fired once
  across six batches.
- **Not a broken trampoline.** It re-invokes through the public edge and `waitUntil` outlives
  the response — demonstrated by 14 consecutive successful hops, six times.
- **Not a missing batch row.** Present and readable throughout; the *same hop* succeeds in
  seconds when re-dispatched from a fresh chain.
- **Not a time budget.** The near-identical ~100–106s spans were coincidence: ≈7.5s per parse
  × 14. It is a **count**.

### 1.2 Why "just parse more files per hop" does not work

Batching files into each hop was the obvious fix and it was measured and rejected:

| Limit | Value | Source |
| --- | --- | --- |
| `ctx.waitUntil()` after the response | **30 seconds, hard** | Cloudflare Workers docs, verified on two pages |
| Worker self-invocation chain | 16 | error 1019 |
| Cron / Queue / DO-alarm invocation | 15 minutes wall-clock | Workers limits |
| Subrequests per invocation (Paid) | 10,000 | Workers limits — never our constraint |

Observed parse durations on staging are **5–15 seconds**. Two slow parses sit exactly at the
30s cliff and three are routinely over it, so files-per-hop is capped at about two — and even a
perfect 2 files/hop needs 12 parse hops + categorise + the upload = **14 invocations against a
limit of 16**, with no margin. It reduces the number of stalls; it cannot remove them.
Cloudflare's own `waitUntil` documentation says work that does not fit in 30 seconds should use
Queues instead.

## 2. Decision

**A Cloudflare cron trigger drives the remainder of a batch; the trampoline keeps the fast
start.** The upload still kicks the chain, so the first ~14 files begin immediately and the
subbie's progress list ticks file by file exactly as it does today. Anything left is picked up
within a minute by a `scheduled()` handler.

### 2.1 Why not a Queue (approach A)

A Queue removes the mid-batch pause entirely rather than shortening it to <60s. It was not
chosen because:

- It adds a Cloudflare product to the bill for a sub-minute gain.
- **Its retry semantics are a re-transmission risk.** A redelivered message would re-enter
  `advancePipeline`; the claim/lease partial unique index and `nextStep`'s terminal-file rule
  do guard that, but `max_retries` and a dead-letter policy would have to be decided rather
  than defaulted — and the failure mode is re-sending a customer's bank statement to a
  third-party model.
- The customer-visible difference is small: under this design files 1–14 start instantly, so
  only the tail waits.

Revisit A if a sub-minute pause proves unacceptable in practice.

### 2.2 Why not keep the GitHub Action

It works, but its floor is a 5-minute cron that drifts badly in practice, and
`PIPELINE_SWEEP_BASE_URL` is a **single repository variable** — it can hold staging or
production, never both. Production therefore has **no backstop at all** today. A cron trigger
is declared per environment in `wrangler.jsonc`, which fixes that structurally rather than by
remembering to add a second variable.

## 3. The design

### 3.1 The `scheduled()` handler calls the sweep over HTTP — it does not run the pipeline

This is the load-bearing simplification and the reason this design is small.

An earlier sketch had the handler run `advancePipeline` in a loop in process, exploiting the
15-minute wall-clock. That drags in a serious problem: **`readEnv()` resolves through
`getCloudflareContext()`**, which the generated `fetch` establishes via
`runWithCloudflareRequestContext`. A `scheduled()` handler runs *outside* that async-local
context, and the `process.env` fallback carries no bindings on Workers — so every flag and
every secret would silently take its unset branch. A silently-degraded path is exactly the
class of failure this pipeline keeps producing.

Instead the handler **POSTs the existing internal sweep route**, exactly as the GitHub Action
does. Consequences, all good:

- It receives `env` as a parameter, so it reads `env.BASE_URL` and `env.PIPELINE_TOKEN`
  directly. **No `readEnv`, no context plumbing, no change to `lib/env.ts`.**
- The sweep route runs in a normal `fetch` invocation, where everything already works.
- A scheduled event begins a **fresh invocation chain**, so the resumed leg gets a full budget
  of 16 again. This is precisely why the existing sweep already recovers batches today.
- The 15-minute wall-clock is not needed. The handler kicks and returns.

### 3.2 Components

**A custom worker entry.** A small file re-exporting the generated worker's `fetch` and its
three Durable Object classes (`DOQueueHandler`, `DOShardedTagCache`, `BucketCachePurge` — we
declare no DO bindings today, but dropping the re-exports would break the moment one is
added), plus a `scheduled()` handler. `main` in `wrangler.jsonc` points at it instead of
`.open-next/worker.js`.

**The handler contract.** Unset `BASE_URL` or `PIPELINE_TOKEN` ⇒ log and return, following the
repo's unset-means-off rule; never an unauthenticated POST and never a guessed relative URL.
POST the sweep route with the bearer, log the returned counts, and **never throw** — a
scheduled invocation has no caller to report to.

**The cron.** `triggers: { crons: ["* * * * *"] }` in **both** the `preview` and `production`
env blocks.

**The depth guard.** `chainDepth` is added to the step route's body, validated exactly as
`hop` is (a strict non-negative integer, never coerced). It does **not** name a step, so the
route's "the body cannot name the step" rule is preserved. `dispatchNextHop` passes
`chainDepth + 1`. When the incoming depth has reached the bound, `advancePipeline` completes
its step normally and then **does not dispatch** — logging that it is leaving the batch to the
sweep.

⚠️ **The guard does not alert.** Reaching it is routine for any batch over ~14 files. Without
this, every long batch pages ops with a spurious `batch_unreadable` once per leg, which is how
an alert channel gets ignored.

**The bound.** `MAX_CHAIN_DEPTH = 10`, a plain constant beside the other pipeline ceilings in
`config/auto-pipeline.ts`, with the derivation in its doc comment.

⚠️ **CORRECTED DURING IMPLEMENTATION — this section first said 12, and that left zero
margin.** The error is worth keeping visible, because it is the exact mistake the section
was written to warn about: it counted the cron path's invocations wrongly and then
congratulated itself on a margin it did not have.

The measured ceiling: hop 13 succeeded and hop 14 was refused with 1019. On the upload path
hop *N* is invocation *N+2*, so hop 13 is invocation 15 and **the 16th is refused — 15
usable invocations per chain.**

| Entry path | Invocations before the first hop | Last hop lands on |
| --- | --- | --- |
| Upload | 1 (the upload request) | invocation `2 + MAX` |
| Cron | 2 (scheduled handler, then sweep route — the step route **is** the first hop) | invocation `3 + MAX` |

The guard stops dispatch at `chainDepth >= MAX`, so hops run at depth `0..MAX` inclusive —
**MAX+1 hops per leg**. The cron path is the tighter one, and it is the path every long batch
actually takes: `3 + 12 = 15` sits exactly on the limit, while `3 + 10 = 13` leaves two.

A 25-step batch (24 parses + categorise) therefore runs in three legs — 11, 11, 3 — with two
sub-minute gaps. Choosing 12 would have saved one leg (~60s) at the price of a 1019 and a
spurious ops alert on every cron-resumed leg, which is the failure this guard exists to remove.

**Retirement.** `.github/workflows/pipeline-sweep.yml` is deleted along with the
`PIPELINE_SWEEP_BASE_URL` variable and `PIPELINE_SWEEP_TOKEN` secret. One mechanism, not two —
and that secret silently drifted out of sync for a day already, producing a red schedule
nobody read.

### 3.3 What deliberately does not change

- **`hop` stays the claim-row count.** `resumeBatch` derives its hop from that count and the
  `batch_steps` cap counts the same rows; `chainDepth` is a **separate** number describing
  position in the current chain. Conflating them would break both.
- `nextStep`, the lease, every spend ceiling, and the no-retry-on-failed-parse rule are all
  untouched.
- The admin fallback routes stay exactly as they are.

## 4. Risks, and how each is retired before it can bite

| Risk | How it is settled |
| --- | --- |
| `opennextjs-cloudflare build` / `deploy` may assume its own entry and ignore a custom `main` | **First task, before anything else.** `npm run preview` runs the built worker on the real Cloudflare runtime locally. If the CLI overrides `main`, this design is not viable and we stop and reconsider rather than improvise. |
| The handler's fetch to our own zone may be refused | `global_fetch_strictly_public` is already set, which is what makes a same-zone self-fetch legal (error 1042 otherwise). Confirmed on staging by deploying and watching a cron tick reach the sweep route. |
| A cron every minute is noisy or costly | 1,440 invocations/day, free, and each is one POST that usually returns `resumed: 0`. Negligible against `MAX_PIPELINE_STEPS_PER_DAY` (300), which the sweep cannot exceed anyway (`MAX_PIPELINE_RESUMES_PER_SWEEP` = 10). |
| The guard's bound is wrong | It is a reviewable constant with its derivation written down, asserted by a unit test against the platform limit it is derived from. |

## 5. Testing

**Unit.**
- The handler: unset `BASE_URL` or `PIPELINE_TOKEN` ⇒ no fetch at all; correct URL and
  `Bearer` header when configured; a non-200 is logged and does not throw; a thrown fetch does
  not escape.
- The depth guard: dispatches normally below the bound; at the bound the step still completes,
  `dispatchNextHop` is **not** called, and `notifyOpsPipelineStalled` is **not** called.
- The bound: asserted to leave margin below the platform's 16.

**End to end, on staging, as the acceptance criterion.** Upload a real 24-file batch (12 bank +
12 card, `scripts/gen-statements.mjs` and `scripts/gen-card-statements.mjs`) and require all
of:

1. all 24 files parsed and `reconciled`, and categorise run, with **no manual dispatch**;
2. **no `batch_unreadable` alert** and no 1019 anywhere — the guard should mean the chain never
   reaches the limit;
3. three legs (11 / 11 / 3), each gap **under ~90 seconds**, so the whole batch finishes within
   roughly six minutes of upload;
4. `bank_statement_pipeline_steps` shows a clean run to hop 24 with no `claimed` row left
   behind.

A run that completes only because someone poked it does not count.

## 6. Out of scope

- Queues (approach A) — recorded in §2.1 with the condition that would reopen it.
- Any change to files-per-hop — measured and rejected in §1.2.
- The `batch_unreadable` reporting itself, which shipped in PR #534 and is what made this
  diagnosis possible.
