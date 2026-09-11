# Pipeline Cron Driver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a statement batch of any legal size finish without a human, by having a Cloudflare cron trigger restart each leg and a depth guard end each leg cleanly instead of hitting Cloudflare's 16-invocation loop limit.

**Architecture:** The upload keeps kicking the existing `waitUntil` trampoline, so the first files start instantly. A new `scheduled()` handler on a custom OpenNext worker entry POSTs the *existing* internal sweep route once a minute — it never runs pipeline code itself, which is what keeps it clear of `getCloudflareContext`. A `chainDepth` counter threaded through the step route stops each leg at 12 hops, two below the platform's ceiling.

**Tech Stack:** Next.js 16 App Router on Cloudflare Workers via `@opennextjs/cloudflare@1.20.4`, TypeScript strict, Vitest, Biome, wrangler.

**Spec:** [docs/superpowers/specs/2026-09-10-pipeline-cron-driver-design.md](../specs/2026-09-10-pipeline-cron-driver-design.md)

## Global Constraints

- **British English** in all prose, comments, commit messages and our own identifiers (`organise`, `behaviour`, `analyse`). Never respell an external identifier: `authorization` headers, `scheduled`, `crons` stay as their source spells them.
- **Never commit to `develop` or `main`.** Branch → PR into `develop`. A PreToolUse hook blocks it mechanically. PRs are squash-merged, so the PR title is the Conventional Commit.
- **No green, no commit.** `npm test`, `npm run typecheck`, `npm run build` before a PR, plus `npm run preview` because this touches the Cloudflare runtime.
- **Node 24.15.0** (`.nvmrc`). Under Node 22 `PrepareReturnForm.test.tsx` fails inside undici and vitest will not start at all if `node_modules` was installed under a different major — reinstall after switching.
- **Assert `numFailedTestSuites` via `--reporter=json`.** The printed pass count hides a suite that crashed at import.
- **Cloudflare platform limits this plan is built on:** self-invocation chain **16** (error 1019); `ctx.waitUntil()` **30 seconds**; cron/queue invocation 15 minutes.
- **`MAX_CHAIN_DEPTH = 10`.** ⚠️ Corrected from 12 mid-execution — the original derivation was wrong and left zero margin. The arithmetic, which is now ground truth: hop 13 succeeded and hop 14 was refused, and on the upload path hop *N* is invocation *N+2*, so hop 13 = invocation 15 and **the 16th is refused ⇒ 15 usable invocations per chain**. The upload path spends 1 invocation before the first hop; the **cron path spends 2** (scheduled handler, then sweep route — the step route *is* the first hop). The guard stops dispatch at `chainDepth >= MAX`, so hops run at depth `0..MAX` inclusive = **MAX+1 hops per leg**, the last landing on invocation `3 + MAX` on the cron path. `3 + 12 = 15` is exactly at the limit; `3 + 10 = 13` leaves two. A 25-step batch is therefore three legs (11 / 11 / 3), not two.
- **Unset means off, never open.** Missing config degrades to the manual journey; it never means "no auth required".

---

## File Structure

| File | Responsibility |
| --- | --- |
| `worker/index.ts` (create) | The Worker entry. Re-exports OpenNext's `fetch` and its Durable Object classes, adds `scheduled()`. Contains no logic. |
| `worker/sweep-tick.ts` (create) | `sweepStalledBatches(env, fetchImpl)` — the whole cron behaviour, injectable and unit-testable. Deliberately imports nothing from `@/`. |
| `worker/sweep-tick.test.ts` (create) | Its tests, plus the drift guard pinning its path literal against `config/auto-pipeline.ts`. |
| `config/auto-pipeline.ts` (modify) | Adds `MAX_CHAIN_DEPTH` and `PIPELINE_SWEEP_PATH` beside the existing ceilings. |
| `app/api/internal/statement-pipeline/step/route.ts` (modify) | Accepts and validates `chainDepth`; passes it to `advancePipeline`. |
| `lib/bank-statements/pipeline-runner.ts` (modify) | `advancePipeline` takes `chainDepth`, stops at the bound instead of dispatching; `dispatchNextHop` carries it. |
| `lib/bank-statements/pipeline-kickoff.ts` (modify) | Sends `chainDepth: 0`. |
| `lib/bank-statements/pipeline-resume.ts` (modify) | Sends `chainDepth: 0` — a resumed leg is a fresh chain. |
| `wrangler.jsonc` (modify) | `main` → `worker/index.ts`; `triggers.crons` in both env blocks. |
| `.github/workflows/pipeline-sweep.yml` (delete) | Replaced by the cron. |

---

### Task 1: Prove a custom worker entry is viable

⛔ **GATING TASK. If this fails, STOP and report — do not improvise.** `opennextjs-cloudflare build` may assume its own entry and ignore a custom `main`. The whole design rests on it not doing that.

**Files:**
- Create: `worker/index.ts`
- Modify: `wrangler.jsonc` (the top-level `"main"` line, currently `".open-next/worker.js"`)

**Interfaces:**
- Consumes: nothing.
- Produces: `worker/index.ts` default-exporting `{ fetch }`, ready for Task 5 to add `scheduled`.

- [ ] **Step 1: Create the entry**

```ts
/**
 * The Worker entry.
 *
 * WHY THIS FILE EXISTS AT ALL: OpenNext generates `.open-next/worker.js` exporting
 * only `fetch`, and a Cloudflare cron trigger needs a `scheduled()` handler. A cron
 * declared without one fires into nothing and reports success — the class of silent
 * failure this pipeline keeps producing — so the handler has to live somewhere, and
 * this is the only place it can.
 *
 * IT CONTAINS NO LOGIC. Everything the cron does lives in ./sweep-tick.ts, which is
 * unit-testable without a Worker runtime.
 *
 * ⚠️ THE DURABLE OBJECT RE-EXPORTS ARE NOT DECORATIVE. The generated worker exports
 * DOQueueHandler, DOShardedTagCache and BucketCachePurge. We declare no DO bindings
 * today, so dropping them would appear to work — and would break the moment anyone
 * enables OpenNext's ISR queue or tag cache, with an error pointing at wrangler
 * rather than at this file.
 */
// ⚠️ @ts-ignore, NOT @ts-expect-error, and the difference is load-bearing.
// tsconfig sets allowJs and excludes only node_modules, so this import RESOLVES once a
// build has run and FAILS before one has. @ts-expect-error would therefore be an unused
// directive — itself an error — on any machine that has built, while passing in CI where
// typecheck runs first. @ts-ignore is tolerant of both states. The biome-ignore is
// required because the linter runs the `recommended` preset, which forbids @ts-ignore.
// biome-ignore lint/suspicious/noTsIgnore: the generated entry exists only after a build
// @ts-ignore
import worker from "../.open-next/worker.js";

// biome-ignore lint/suspicious/noTsIgnore: as above
// @ts-ignore
export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

export default {
  fetch: worker.fetch,
};
```

- [ ] **Step 2: Point wrangler at it**

In `wrangler.jsonc`, change the top-level `"main"`:

```jsonc
  "main": "worker/index.ts",
```

- [ ] **Step 3: Prove it boots on the real Cloudflare runtime**

Run: `npm run preview`

Expected: the build completes and the worker serves locally on workerd. Open the printed URL and load `/` — it must render the marketing page, proving the Next handler is still wired through our entry.

⛔ **If `opennextjs-cloudflare` overwrites `main`, errors that it cannot find its entry, or the page does not render: STOP.** Revert `main` to `".open-next/worker.js"`, delete `worker/index.ts`, and report that approach B is not viable with `@opennextjs/cloudflare@1.20.4`. The fallback is to keep the GitHub Action and tighten its interval, which is a different plan.

- [ ] **Step 4: Typecheck and lint in BOTH states — this is the flip-flop guard**

The build has now run, so `.open-next/worker.js` exists. Run:

```bash
npm run typecheck
npm run lint
```

Expected: typecheck clean, lint clean apart from the pre-existing unused `Profile`
warning from #491.

Then prove the other state — the one CI sees, where no build has happened:

```bash
rm -rf .open-next
npm run typecheck
```

Expected: **also clean.** If either state errors on the import, the suppression is the
wrong one; fix it before continuing rather than leaving a check that only passes on one
machine.

- [ ] **Step 5: Confirm the deploy path too**

Run: `npx wrangler deploy --env preview --dry-run`

Expected: completes without error and reports the bundled entry. A dry run uploads nothing.
(It rebuilds what step 4 deleted, which is fine.)

- [ ] **Step 6: Commit**

```bash
git add worker/index.ts wrangler.jsonc
git commit -m "chore(worker): take ownership of the Worker entry so a cron handler can exist"
```

---

### Task 2: The two constants

**Files:**
- Modify: `config/auto-pipeline.ts`
- Test: `config/auto-pipeline.test.ts`

**Interfaces:**
- Produces: `MAX_CHAIN_DEPTH: number` (12) and `PIPELINE_SWEEP_PATH: string` (`"/api/internal/statement-pipeline/sweep"`), both exported from `@/config/auto-pipeline`.

- [ ] **Step 1: Write the failing tests**

Append to `config/auto-pipeline.test.ts`:

```ts
describe("MAX_CHAIN_DEPTH", () => {
  it("leaves at least two invocations of margin below Cloudflare's limit", () => {
    // Cloudflare refuses a self-invocation chain past 16 with error 1019. Both entry
    // paths spend invocations before hop 0 — the upload spends 1, the cron spends 3
    // (scheduled -> sweep route -> step route) — so each leaves 14 hops. A bound
    // derived from the upload path alone would look safe and be wrong on the path
    // every long batch actually takes.
    const USABLE_INVOCATIONS_PER_CHAIN = 15; // the 16th is refused (error 1019)
    const CRON_INVOCATIONS_BEFORE_FIRST_HOP = 2; // scheduled handler, then sweep route
    const MARGIN = 2;
    expect(
      CRON_INVOCATIONS_BEFORE_FIRST_HOP + MAX_CHAIN_DEPTH,
    ).toBeLessThanOrEqual(USABLE_INVOCATIONS_PER_CHAIN - MARGIN);
  });

  it("is large enough that a full batch takes a handful of legs, not dozens", () => {
    // 24 files + categorise = 25 steps. Each leg costs a cron tick, so a tiny bound
    // would turn one batch into a minutes-long crawl.
    expect(MAX_CHAIN_DEPTH).toBeGreaterThanOrEqual(8);
  });
});

describe("PIPELINE_SWEEP_PATH", () => {
  it("is the sweep route's real path", () => {
    expect(PIPELINE_SWEEP_PATH).toBe("/api/internal/statement-pipeline/sweep");
  });
});
```

Add `MAX_CHAIN_DEPTH` and `PIPELINE_SWEEP_PATH` to the existing import from `./auto-pipeline` at the top of the file.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run config/auto-pipeline.test.ts`
Expected: FAIL — `MAX_CHAIN_DEPTH` and `PIPELINE_SWEEP_PATH` are not exported.

- [ ] **Step 3: Add the constants**

In `config/auto-pipeline.ts`, below `PIPELINE_STEP_PATH`:

```ts
/**
 * The sweep endpoint, for the same reason PIPELINE_STEP_PATH is a constant: the route
 * directory and every caller must agree, and a typo looks exactly like a sweep that
 * finds nothing.
 *
 * The Worker's cron entry deliberately does NOT import this — it keeps its own literal
 * so the entry bundle stays free of the app's module graph — but a test pins the two
 * together, so they cannot drift silently.
 */
export const PIPELINE_SWEEP_PATH = "/api/internal/statement-pipeline/sweep";

/**
 * How many hops one CHAIN may run before it stops and leaves the rest to the cron.
 *
 * ⚠️ THIS IS NOT MAX_PIPELINE_STEPS_PER_BATCH, and the two must never be merged.
 * That one bounds the WORK a batch may ever do, counted in claim rows. This one bounds
 * how deep a single self-invoking chain goes, and resets every time a fresh chain
 * starts. A batch of 25 steps runs as three legs of 11, 11 and 3 under this bound.
 *
 * WHY 10. Cloudflare refuses a self-invocation chain past 16 (error 1019, "Worker hit
 * loop limit" — `CF-EW-Via` decrements per invocation). Measured: hop 13 succeeded and
 * hop 14 was refused; on the upload path hop N is invocation N+2, so hop 13 is
 * invocation 15 and the SIXTEENTH is refused — 15 usable invocations per chain.
 *
 * Invocations are spent before the first hop, and the two entry paths differ:
 *
 *   upload -> hop 0                 1 spent, last hop on invocation 2 + MAX
 *   cron   -> sweep route -> hop N  2 spent, last hop on invocation 3 + MAX
 *             (the step route IS the hop, not a step before it)
 *
 * Hops run at chainDepth 0..MAX inclusive, so a leg is MAX+1 hops. The cron path is the
 * tighter one AND the one every long batch actually takes: 3 + 12 = 15 sits exactly on
 * the limit, while 3 + 10 = 13 leaves two. Sizing this against the upload path alone
 * looks safe and is wrong on the resumed path — which is how it was first set to 12.
 *
 * It is a plain constant rather than an env var for the reason the ceilings above give:
 * reviewable in a diff, and asserted by a unit test.
 */
export const MAX_CHAIN_DEPTH = 10;
```

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run config/auto-pipeline.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add config/auto-pipeline.ts config/auto-pipeline.test.ts
git commit -m "feat(pipeline): add the chain-depth bound and the sweep path constant"
```

---

### Task 3: The step route accepts `chainDepth`

**Files:**
- Modify: `app/api/internal/statement-pipeline/step/route.ts`
- Test: `app/api/internal/statement-pipeline/step/route.test.ts`

**Interfaces:**
- Consumes: nothing from Task 2 (the route does not read the bound; the runner does).
- Produces: the step route accepts a body of `{ batchId: string; hop: number; chainDepth?: number }` and calls `advancePipeline({ batchId, hop, chainDepth })`.

⚠️ **`chainDepth` is OPTIONAL, defaulting to 0, and that is deliberate.** During a deploy, a hop dispatched by the old code arrives at the new route with no `chainDepth`. Rejecting it would break every in-flight batch at the moment of release. A *present but malformed* value is still rejected, exactly as `hop` is.

- [ ] **Step 1: Write the failing tests**

Append inside the existing top-level `describe` in `route.test.ts`:

```ts
it("passes chainDepth through to advancePipeline", async () => {
  const response = await POST(
    authorisedRequest({ batchId: BATCH, hop: 4, chainDepth: 3 }),
  );

  expect(response.status).toBe(202);
  expect(h.advancePipeline).toHaveBeenCalledWith({
    batchId: BATCH,
    hop: 4,
    chainDepth: 3,
  });
});

it("defaults a missing chainDepth to 0 rather than refusing", async () => {
  // A hop dispatched by the previous deploy carries no chainDepth. Refusing it would
  // break every in-flight batch at the moment of release.
  const response = await POST(authorisedRequest({ batchId: BATCH, hop: 1 }));

  expect(response.status).toBe(202);
  expect(h.advancePipeline).toHaveBeenCalledWith({
    batchId: BATCH,
    hop: 1,
    chainDepth: 0,
  });
});

it.each([
  ["a non-integer chainDepth", { batchId: BATCH, hop: 0, chainDepth: 1.5 }],
  ["a negative chainDepth", { batchId: BATCH, hop: 0, chainDepth: -1 }],
  ["a string chainDepth", { batchId: BATCH, hop: 0, chainDepth: "0" }],
])("refuses %s", async (_label, body) => {
  const response = await POST(authorisedRequest(body));

  expect(response.status).toBe(400);
  expect(h.advancePipeline).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run app/api/internal/statement-pipeline/step/route.test.ts`
Expected: FAIL — `advancePipeline` is called without `chainDepth`, and the malformed values are accepted.

- [ ] **Step 3: Implement**

In `readStepBody`, widen the return type and add the field. Replace the function's signature and add the check after the `hop` check:

```ts
function readStepBody(
  body: unknown,
):
  | { ok: true; batchId: string; hop: number; chainDepth: number }
  | { ok: false; error: string } {
  const raw = (body ?? {}) as {
    batchId?: unknown;
    hop?: unknown;
    chainDepth?: unknown;
  };
  if (!isUuid(raw.batchId)) {
    return { ok: false, error: "batchId must be a uuid" };
  }
  if (
    typeof raw.hop !== "number" ||
    !Number.isInteger(raw.hop) ||
    raw.hop < 0
  ) {
    return { ok: false, error: "hop must be a non-negative integer" };
  }
  // OPTIONAL, unlike `hop`: a hop dispatched by the previous deploy carries none, and
  // refusing it would break every in-flight batch at the moment of release. A value
  // that IS present is validated exactly as strictly, and never coerced — a string
  // "0" that silently became 0 would make `chainDepth + 1` produce "01" downstream.
  if (raw.chainDepth !== undefined) {
    if (
      typeof raw.chainDepth !== "number" ||
      !Number.isInteger(raw.chainDepth) ||
      raw.chainDepth < 0
    ) {
      return {
        ok: false,
        error: "chainDepth must be a non-negative integer",
      };
    }
  }
  return {
    ok: true,
    batchId: raw.batchId,
    hop: raw.hop,
    chainDepth: raw.chainDepth ?? 0,
  };
}
```

Then in `POST`, destructure and pass it:

```ts
  const { batchId, hop, chainDepth } = parsed;
```

```ts
  const scheduled = scheduleBackground(() =>
    advancePipeline({ batchId, hop, chainDepth }),
  );
```

Update the route's header comment block, under "THE BODY CANNOT NAME THE STEP", by appending:

```
 * `chainDepth` joins it as the third and last field. It describes POSITION IN THIS
 * CHAIN, never which step to run, so the rule above is intact: the step is still
 * derived server-side by `nextStep`. It is not the same number as `hop` — `hop` is the
 * batch's claim-row count and survives a resume; `chainDepth` resets to 0 whenever a
 * fresh chain starts.
```

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run app/api/internal/statement-pipeline/step/route.test.ts`
Expected: PASS, including the pre-existing body-validation cases.

- [ ] **Step 5: Commit**

```bash
git add app/api/internal/statement-pipeline/step/route.ts app/api/internal/statement-pipeline/step/route.test.ts
git commit -m "feat(pipeline): carry a chain-depth counter on the step route body"
```

---

### Task 4: The runner stops at the bound

**Files:**
- Modify: `lib/bank-statements/pipeline-runner.ts`
- Modify: `lib/bank-statements/pipeline-kickoff.ts`
- Modify: `lib/bank-statements/pipeline-resume.ts`
- Test: `lib/bank-statements/pipeline-runner.test.ts`

**Interfaces:**
- Consumes: `MAX_CHAIN_DEPTH` from `@/config/auto-pipeline` (Task 2).
- Produces: `advancePipeline(input: { batchId: string; hop: number; chainDepth?: number })` and `dispatchNextHop(input: { batchId: string; hop: number; chainDepth: number; leadId?: string | null })`.

- [ ] **Step 1: Write the failing tests**

Append inside the main `describe` in `pipeline-runner.test.ts`:

```ts
it("carries an incremented chainDepth to the next hop", async () => {
  await advancePipeline({ batchId: BATCH, hop: 0, chainDepth: 2 });

  const [, init] = h.fetch.mock.calls[0];
  expect(JSON.parse(init.body)).toMatchObject({ hop: 1, chainDepth: 3 });
});

it("stops dispatching at the chain-depth bound, without alerting", async () => {
  // Reaching the bound is ROUTINE for any batch over ~14 files — it is how a leg
  // ends. Alerting here would page ops once per leg per batch and train them to
  // ignore the channel. The step itself still completes; only the dispatch stops.
  await advancePipeline({
    batchId: BATCH,
    hop: 0,
    chainDepth: MAX_CHAIN_DEPTH,
  });

  expect(h.runParseFile).toHaveBeenCalled();
  // The lease is released as normal — the step SUCCEEDED, only the dispatch stopped.
  expect(h.finishPipelineStep.mock.calls[0][1]).toBe("succeeded");
  expect(h.fetch).not.toHaveBeenCalled();
  expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
});

it("defaults chainDepth to 0 when a caller omits it", async () => {
  await advancePipeline({ batchId: BATCH, hop: 0 });

  const [, init] = h.fetch.mock.calls[0];
  expect(JSON.parse(init.body)).toMatchObject({ chainDepth: 1 });
});
```

Import `MAX_CHAIN_DEPTH` from `@/config/auto-pipeline` at the top of the test file.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run lib/bank-statements/pipeline-runner.test.ts`
Expected: FAIL — the body carries no `chainDepth`, and the bound is not honoured.

- [ ] **Step 3: Implement in `pipeline-runner.ts`**

Add `MAX_CHAIN_DEPTH` to the existing `@/config/auto-pipeline` import.

Widen `dispatchNextHop`'s input and body:

```ts
export async function dispatchNextHop(input: {
  batchId: string;
  hop: number;
  /**
   * Position in THIS chain — see MAX_CHAIN_DEPTH. Required here rather than optional,
   * because every caller knows the answer: a fresh chain passes 0, and a continuing
   * one passes its own depth plus one. An optional field would let a caller forget and
   * silently restart the count, which is exactly the bug the bound exists to prevent.
   */
  chainDepth: number;
  leadId?: string | null;
}): Promise<void> {
```

and inside the `fetch` call:

```ts
      body: JSON.stringify({
        batchId: input.batchId,
        hop: input.hop,
        chainDepth: input.chainDepth,
      }),
```

Widen `advancePipeline`'s input:

```ts
export async function advancePipeline(input: {
  batchId: string;
  hop: number;
  /** Position in this chain. Absent ⇒ 0, for a caller that predates the bound. */
  chainDepth?: number;
}): Promise<void> {
  const { batchId, hop } = input;
  const chainDepth = input.chainDepth ?? 0;
```

Replace the final dispatch (currently `await dispatchNextHop({ batchId, hop: hop + 1, leadId });`) with:

```ts
    // ON SUCCESS ONLY. A dispatch after a terminal decision or a refusal is the loop
    // this whole module is arranged to prevent. `leadId` is already resolved here,
    // so a `dispatch_failed` alert can name it instead of "unknown".
    //
    // ⚠️ AND ONLY WHILE THERE IS CHAIN LEFT. Cloudflare refuses a self-invocation
    // chain past 16 (error 1019), so a chain that keeps dispatching does not run
    // longer — it dies, and before this guard existed it died as an unreadable batch
    // read that alerted ops. Stopping here leaves the batch with no live claim, which
    // is precisely what the cron sweep looks for, so the next leg starts within a
    // minute. NOT ALERTED: this is the normal end of a leg, not a fault.
    if (chainDepth >= MAX_CHAIN_DEPTH) {
      console.log("[pipeline] chain depth reached; leaving the rest to the sweep", {
        batchId,
        hop,
        chainDepth,
      });
      return;
    }

    await dispatchNextHop({
      batchId,
      hop: hop + 1,
      chainDepth: chainDepth + 1,
      leadId,
    });
```

- [ ] **Step 4: Update the two fresh-chain callers**

In `lib/bank-statements/pipeline-kickoff.ts`, the kickoff POSTs the step route directly; add the field to its body alongside `hop: 0`:

```ts
      body: JSON.stringify({ batchId, hop: 0, chainDepth: 0 }),
```

In `lib/bank-statements/pipeline-resume.ts`, the `dispatchNextHop` call gains an explicit zero:

```ts
    // 0 — a resume is a FRESH chain. Its invocation budget is new, so continuing the
    // previous leg's count would stop it early for no reason.
    await dispatchNextHop({ batchId, hop, chainDepth: 0, leadId: batch.leadId });
```

⚠️ Read the surrounding lines before editing: match the existing argument names exactly rather than assuming.

- [ ] **Step 5: Run the whole bank-statements suite**

Run: `npx vitest run lib/bank-statements app/api/internal`
Expected: PASS, 0 failed.

- [ ] **Step 6: Commit**

```bash
git add lib/bank-statements config/auto-pipeline.ts
git commit -m "feat(pipeline): end a chain at the depth bound instead of hitting the loop limit"
```

---

### Task 5: The cron tick

**Files:**
- Create: `worker/sweep-tick.ts`
- Create: `worker/sweep-tick.test.ts`
- Modify: `worker/index.ts` (from Task 1)

**Interfaces:**
- Consumes: `PIPELINE_SWEEP_PATH` from Task 2 — **only in the test**, as a drift guard.
- Produces: `sweepStalledBatches(env: SweepEnv, fetchImpl?: typeof fetch): Promise<void>` and `type SweepEnv = { BASE_URL?: string; PIPELINE_TOKEN?: string }`.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it, vi } from "vitest";
import { PIPELINE_SWEEP_PATH } from "@/config/auto-pipeline";
import { SWEEP_PATH, sweepStalledBatches } from "./sweep-tick";

const ok = () =>
  vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => '{"ok":true,"candidates":0,"resumed":0}',
  });

describe("sweepStalledBatches", () => {
  it("posts the sweep route with the bearer", async () => {
    const fetchImpl = ok();

    await sweepStalledBatches(
      { BASE_URL: "https://staging.quibo.co.uk", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `https://staging.quibo.co.uk${PIPELINE_SWEEP_PATH}`,
    );
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer secret");
  });

  it("strips a trailing slash from BASE_URL", async () => {
    const fetchImpl = ok();

    await sweepStalledBatches(
      { BASE_URL: "https://quibo.co.uk/", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    expect(fetchImpl.mock.calls[0][0]).toBe(
      `https://quibo.co.uk${PIPELINE_SWEEP_PATH}`,
    );
  });

  it.each([
    ["no token", { BASE_URL: "https://quibo.co.uk" }],
    ["no base url", { PIPELINE_TOKEN: "secret" }],
    ["an empty token", { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "" }],
    ["neither", {}],
  ])("does not fetch at all with %s", async (_label, env) => {
    // Unset means OFF, never an unauthenticated POST and never a guessed relative URL.
    const fetchImpl = ok();

    await sweepStalledBatches(env, fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never throws when the sweep refuses", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => '{"ok":false}',
    });

    await expect(
      sweepStalledBatches(
        { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "wrong" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
  });

  it("never throws when the fetch itself rejects", async () => {
    // A scheduled invocation has no caller to report to; a rejection here is an
    // unattributable background crash.
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network unreachable"));

    await expect(
      sweepStalledBatches(
        { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "secret" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
  });

  it("keeps its path literal in step with the app's constant", () => {
    // The Worker entry deliberately imports nothing from `@/`, so the path is written
    // twice. This is the guard that stops the two drifting — a drift would be a sweep
    // that quietly 404s forever.
    expect(SWEEP_PATH).toBe(PIPELINE_SWEEP_PATH);
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run worker/sweep-tick.test.ts`
Expected: FAIL — `./sweep-tick` does not exist.

- [ ] **Step 3: Implement**

```ts
/**
 * What the cron trigger does, once a minute, in every environment.
 *
 * ---------------------------------------------------------------------------
 * IT CALLS THE SWEEP ROUTE OVER HTTP. IT DOES NOT RUN PIPELINE CODE.
 * ---------------------------------------------------------------------------
 * That is the design's load-bearing simplification, not laziness. `readEnv()` resolves
 * bindings through `getCloudflareContext()`, which the generated `fetch` handler
 * establishes via `runWithCloudflareRequestContext`. A `scheduled()` handler runs
 * OUTSIDE that async-local context, and the `process.env` fallback carries no bindings
 * on Workers — so pipeline code called from here would read every flag and every
 * secret as unset and silently take its off branch. Going over HTTP puts the work back
 * inside a normal request, where all of that already works.
 *
 * It also resets the invocation budget: a scheduled event begins a FRESH chain, which
 * is exactly why a swept batch can run another leg when the previous one ran out.
 *
 * This module imports nothing from `@/` on purpose — it is bundled into the Worker
 * entry, and pulling the app's module graph in would drag the Next runtime with it.
 * The one duplicated value, the path below, is pinned to the app's constant by a test.
 */

/** Mirror of PIPELINE_SWEEP_PATH in config/auto-pipeline.ts. A test pins the two. */
export const SWEEP_PATH = "/api/internal/statement-pipeline/sweep";

export type SweepEnv = {
  BASE_URL?: string;
  PIPELINE_TOKEN?: string;
};

export async function sweepStalledBatches(
  env: SweepEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const base = env.BASE_URL?.replace(/\/+$/, "");
  const token = env.PIPELINE_TOKEN;
  // UNSET ⇒ OFF. Never an unauthenticated POST, never a relative URL guessed at —
  // the rule kickOffStatementPipeline and dispatchNextHop already follow.
  if (!base || !token) {
    console.log("[pipeline-cron] not configured; nothing to do", {
      hasBaseUrl: Boolean(base),
      hasToken: Boolean(token),
    });
    return;
  }

  try {
    const response = await fetchImpl(`${base}${SWEEP_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    // The body is four integers and carries no customer data — see the sweep route.
    // Logged on every outcome because a 200 reporting `resumed: 0` and a 401 are very
    // different states that the status line alone does not distinguish for a reader.
    console.log("[pipeline-cron] swept", {
      status: response.status,
      body: await response.text(),
    });
  } catch (error) {
    // NEVER THROWS: a scheduled invocation has no caller to report to, and an
    // unhandled rejection here is an unattributable background crash.
    console.error("[pipeline-cron] sweep failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
```

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run worker/sweep-tick.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Wire it into the entry**

In `worker/index.ts`, add the import and the handler:

```ts
import { type SweepEnv, sweepStalledBatches } from "./sweep-tick";
```

```ts
export default {
  fetch: worker.fetch,
  /**
   * Cron trigger — see wrangler.jsonc's `triggers.crons`, and ./sweep-tick.ts for why
   * this goes over HTTP rather than calling the pipeline directly.
   */
  async scheduled(
    _event: unknown,
    env: SweepEnv,
    _ctx: unknown,
  ): Promise<void> {
    await sweepStalledBatches(env);
  },
};
```

- [ ] **Step 6: Typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add worker/
git commit -m "feat(pipeline): sweep stalled batches from a Worker cron handler"
```

---

### Task 6: Turn the cron on and retire the GitHub Action

**Files:**
- Modify: `wrangler.jsonc` (both `env.preview` and `env.production` blocks)
- Delete: `.github/workflows/pipeline-sweep.yml`

**Interfaces:**
- Consumes: `worker/index.ts`'s `scheduled` handler (Task 5).
- Produces: nothing other tasks read.

- [ ] **Step 1: Add the trigger to BOTH environments**

Inside `env.production`, alongside its `routes` and `vars`:

```jsonc
      // Restarts any statement batch whose chain ended at MAX_CHAIN_DEPTH, within a
      // minute. Declared PER ENVIRONMENT on purpose: this replaces a GitHub schedule
      // whose target lived in ONE repository variable, which could point at staging or
      // production but never both — so production had no backstop at all.
      //
      // The handler is worker/index.ts's `scheduled`. ⚠️ A cron declared on a Worker
      // with no `scheduled()` export fires into nothing and reports success; that is
      // why the entry is ours rather than OpenNext's generated one.
      "triggers": { "crons": ["* * * * *"] },
```

Add the same block to `env.preview` (one comment, not two — the second can read `// Same as production; see the note there.`).

- [ ] **Step 2: Delete the workflow**

```bash
git rm .github/workflows/pipeline-sweep.yml
```

- [ ] **Step 3: Verify the config parses and the triggers are seen**

Run: `npx wrangler deploy --env preview --dry-run`
Expected: completes without a config error. A dry run uploads nothing.

⚠️ **This step proves the file parses and NOTHING MORE — it cannot prove the trigger is
registered.** Measured on 2026-09-11: replacing the cron with the literal
`definitely-not-a-cron` and re-running this exact command still **exits 0 and never
mentions the value**. The dry run neither names nor validates cron expressions, so a green
run here cannot tell a correct trigger from a garbage one. (Wrangler's config schema does
recognise `triggers`/`crons`, so the key is at least valid config — that is the whole of
what this check establishes.)

**The only proof of registration is Task 7 step 3**: after a real deploy, `wrangler tail`
must show a `[pipeline-cron] swept` line within ~60 seconds. Do not treat this step's
success as evidence — "a cron that fires into nothing reports success" is the exact failure
this task exists to prevent, and this command cannot see it.

- [ ] **Step 4: Commit**

```bash
git add wrangler.jsonc .github/workflows/pipeline-sweep.yml
git commit -m "chore(pipeline): drive the sweep from a per-environment cron, not a GitHub schedule"
```

- [ ] **Step 5: Remove the now-dead repository secrets — AFTER the PR merges, not before**

```bash
gh variable delete PIPELINE_SWEEP_BASE_URL
gh secret delete PIPELINE_SWEEP_TOKEN
```

⚠️ Deleting these while the workflow still exists on `develop` turns the schedule red rather than off. Do it once the deletion has landed.

---

### Task 7: Prove it on staging

**Files:** none — this is the acceptance run from the spec's §5.

**Interfaces:**
- Consumes: everything above, deployed to staging.

- [ ] **Step 1: Run the full gauntlet under the pinned Node**

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run preview
```

Expected: 0 failed tests and `numFailedTestSuites: 0` via `--reporter=json`; typecheck clean; lint showing only the pre-existing unused `Profile` warning from #491; build and preview both succeeding.

- [ ] **Step 2: Open the PR and merge once green**

Title: `feat(pipeline): finish a long statement batch without a human`

- [ ] **Step 3: Confirm the cron is actually registered**

After the staging deploy completes:

```bash
npx wrangler deployments list --env preview
```

Then watch a tick reach the route:

```bash
npx wrangler tail --env preview --format json
```

Expected: within ~60 seconds, an event whose logs contain `[pipeline-cron] swept` with a `status: 200`.

⚠️ **A cron that fires into nothing reports success.** Seeing the log line is the evidence; a green deploy is not.

- [ ] **Step 4: Generate the fixtures**

```bash
npm run gen:card-statements -- ~/quibo-fixtures/card
```

The 12 bank statements are already committed at `test/fixtures/rich-specimen/bank/`.

- [ ] **Step 5: Upload a 24-file batch through the token door**

Read a live token from quibo-test:

```sql
select c.upload_token from cis_documents c join leads l on l.id = c.lead_id
where l.email like 'gabriel+intake%' order by c.created_at desc limit 5;
```

POST all 24 files to `https://staging.quibo.co.uk/api/bank-statements/submit-by-token` — bank files in the `files` field, card files in `cardFiles`. ⚠️ The field name is what stamps `sourceType`, so mixing them mislabels every row.

⚠️ Use a lead with fewer than 3 batches in the last 24 hours, or `MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY` refuses it.

- [ ] **Step 6: Assert every acceptance criterion**

```sql
select hop, step, file_index, outcome, created_at, finished_at
from bank_statement_pipeline_steps where batch_id = 'THE-BATCH-UUID' order by hop;
```

Require ALL of:
1. 25 rows, hop 0–24, every one `succeeded`, no `claimed` row left behind;
2. all 24 `parsed_statements` rows `reconciled`, and `categorise_proposals` non-empty;
3. **no `batch_unreadable` alert and no error 1019 anywhere** — check Twilio for any `statement pipeline stopped` message naming this batch;
4. three legs (11 / 11 / 3), each gap under ~90 seconds, whole batch inside ~6 minutes;
5. **no manual dispatch** — no `gh workflow run`, no admin click.

A run that completes only because someone poked it does not count.

- [ ] **Step 7: Record the outcome**

Update the Things task and `docs/document-intake-test-plan.md` §9 finding 11 with the result and the batch id.

---

## Rollback

Every task is independently revertable, but the fastest full rollback is:
1. Revert `main` in `wrangler.jsonc` to `".open-next/worker.js"` and redeploy — the cron stops firing because the handler is gone with the entry.
2. Restore `.github/workflows/pipeline-sweep.yml` and re-add `PIPELINE_SWEEP_BASE_URL` / `PIPELINE_SWEEP_TOKEN`.

The depth guard is safe to leave in place either way: with no sweep at all it stops a leg early and the batch waits for the watch-page poll, which is strictly better than dying at a 1019.
