# Automatic parse and categorise on upload — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer who uploads bank statements reaches their questions and their figure with nobody at Quibo clicking anything.

**Architecture:** A `waitUntil` trampoline. One internal route performs exactly one pipeline step per invocation: it answers `202` immediately, then inside `ctx.waitUntil` claims a lease, runs its single unit of work, and dispatches the next hop — which also answers in milliseconds. Kicked off from `writeBatch`, the private store method all three upload doors converge on. The three admin routes become thin auth wrappers over the same extracted functions, so the human fallback and the automatic path cannot drift.

**Tech Stack:** Next.js 16 App Router (`force-dynamic` routes), TypeScript strict, Supabase (service-role client, RLS-on-no-policies), Cloudflare Workers via OpenNext, Vitest, Biome.

**Spec:** [`docs/superpowers/specs/2026-09-03-auto-parse-categorise-trigger-design.md`](../specs/2026-09-03-auto-parse-categorise-trigger-design.md)

## Global Constraints

- **British English** in all authored prose, comments, commit messages and our own identifiers: `categorise`, `organise`, `normalise`, `behaviour`, `licence` (noun). Never respell an external identifier (`authorization` header, `unauthorized` wire codes).
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Work on `feature/auto-parse-categorise-trigger`, already cut from `origin/develop` at `9712a58`.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit. `npm run build` before the PR.
- **Use `/usr/bin/git`**, not bare `git` — the RTK hook rewrites `git` to `rtk git` and the worktree guard refuses it.
- **Every new env key must be added to the `AppEnv` interface in `lib/env.ts`** or `readEnv` will not type-check.
- **Unset env ⇒ off, never an error.** The `OPS_ALERT_NUMBER` precedent: local dev and preview have no value and an upload must behave identically there.
- **Fail-closed on audit, log before transmit.** Never reorder these: the transmission is the disclosure and cannot be recalled.
- **No PII in audit metadata or ops alerts** — no file contents, transcribed figure, merchant key, narrative or amount. A lead id and a batch id only.
- **New regulated figures are out of scope.** `AI_PARSE_ENABLED`, `EXPENSE_CATEGORISE_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF`, `SECOND_CHECK_SIGNED_OFF` and `SCOTTISH_RATES_SIGNED_OFF` are read exactly as they are today.
- **Only one branch may apply a migration to shared `quibo-test` at a time** — a concurrent one makes the `develop` Deploy fail at "Apply database migrations".
- **Tests live beside their subject** as `*.test.ts`. `vitest.config.ts` excludes `**/.claude/worktrees/**`; if you ever re-set `exclude`, spread `configDefaults.exclude`.

## Deviations from the spec, decided while writing this plan

Both are simplifications. Record them in the spec when the PR lands.

1. **There is no `chain` step.** The spec listed parse → chain → categorise. The `chain` *route* is read-only, writes nothing, takes no audit row, and exists to serve the admin UI: what it computes is `assessBatchForGrouping` over the stored statements. The pipeline calls that function **in process**, so a batch-wide HTTP hop and a lease claim both disappear. A full pipeline is therefore 12 parses + 1 categorise = **13 steps**, and the per-batch cap becomes `MAX_BANK_STATEMENT_FILES + 3` (15) rather than +4.
2. **The step route's body is `{ batchId, hop }` — the step is derived server-side, never supplied.** The spec sketched `{ batchId, step, fileIndex, hop }`. Letting a caller name the step means a forged or replayed request could select *which* customer document to re-transmit. `nextStep` decides, from state, and the body cannot influence it.

---

### Task 1: Extract `timingSafeEqual` to one module

`timingSafeEqual` is copied into four files and this build needs a fifth caller. Rather than add a fifth copy of a bearer-comparison routine, it moves to one module and all callers use it.

**Files:**
- Create: `lib/crypto/timing-safe.ts`
- Create: `lib/crypto/timing-safe.test.ts`
- Modify: `lib/whatsapp/incoming.ts:36` (delete the local copy, import instead)
- Modify: `app/api/bank-feed/link/route.ts:32` (same)
- Modify: `app/api/cis-documents/link/route.ts:26` (same)
- Modify: `app/api/leads/from-lead-form/route.ts:40` (same)

**Interfaces:**
- Consumes: nothing.
- Produces: `timingSafeEqual(a: string, b: string): boolean`

- [ ] **Step 1: Write the failing test**

Create `lib/crypto/timing-safe.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import { timingSafeEqual } from "./timing-safe";

describe("timingSafeEqual", () => {
  it("accepts identical strings", () => {
    expect(timingSafeEqual("abc123", "abc123")).toBe(true);
  });

  it("rejects different strings of equal length", () => {
    expect(timingSafeEqual("abc123", "abc124")).toBe(false);
  });

  it("rejects different lengths without throwing", () => {
    // Length is not itself secret here (the tokens we compare are fixed-length
    // secrets), but a throw would turn a malformed header into a 500 instead of
    // a 401.
    expect(timingSafeEqual("short", "muchlongervalue")).toBe(false);
  });

  it("rejects when either side is empty", () => {
    expect(timingSafeEqual("", "abc")).toBe(false);
    expect(timingSafeEqual("abc", "")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run lib/crypto/timing-safe.test.ts`
Expected: FAIL — cannot resolve `./timing-safe`.

- [ ] **Step 3: Read one existing copy and reproduce it verbatim**

Run: `sed -n '30,48p' app/api/leads/from-lead-form/route.ts`

Create `lib/crypto/timing-safe.ts` with the body you just read, unchanged, plus the module doc:

```ts
/**
 * Constant-time string comparison for bearer secrets.
 *
 * ONE COPY, DELIBERATELY. This routine was duplicated in four files
 * (lib/whatsapp/incoming.ts, app/api/bank-feed/link, app/api/cis-documents/link,
 * app/api/leads/from-lead-form) before the statement pipeline needed a fifth caller.
 * Five copies of a credential comparison is five places for one to drift into an
 * early-return `===`, which is the whole thing this exists to avoid.
 *
 * Length inequality returns false immediately rather than throwing: the secrets we
 * compare are fixed-length, so length is not the secret, and a throw would turn a
 * malformed Authorization header into a 500 instead of a 401.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
```

⚠️ If the copy you read differs from this body, **the copy wins** — reproduce it and adjust the test. Do not "improve" a credential comparison as part of a move.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npx vitest run lib/crypto/timing-safe.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Migrate the four call sites**

In each of the four files: delete the local `function timingSafeEqual(...)` and add `import { timingSafeEqual } from "@/lib/crypto/timing-safe";` in correct alphabetical position among the `@/lib` imports (Biome enforces import order).

- [ ] **Step 6: Prove nothing regressed**

Run: `npx vitest run && npm run typecheck && npm run lint`
Expected: all pass. `rtk proxy grep -rn "function timingSafeEqual" lib/ app/` must now return **exactly one** hit, in `lib/crypto/timing-safe.ts`.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add lib/crypto app/api/bank-feed/link/route.ts app/api/cis-documents/link/route.ts app/api/leads/from-lead-form/route.ts lib/whatsapp/incoming.ts
/usr/bin/git commit -m "refactor(crypto): keep one timing-safe comparison instead of four copies"
```

---

### Task 2: Config — the flag, the caps and the lease TTL

**Files:**
- Create: `config/auto-pipeline.ts`
- Create: `config/auto-pipeline.test.ts`
- Modify: `lib/env.ts` (add `AUTO_PIPELINE_ENABLED` and `PIPELINE_TOKEN` to `AppEnv`)

**Interfaces:**
- Consumes: `MAX_BANK_STATEMENT_FILES` from `config/uploads.ts` (value 12), `readEnv` from `lib/env.ts`.
- Produces:
  - `AUTO_PIPELINE_ENABLED: boolean`
  - `MAX_PIPELINE_STEPS_PER_BATCH: number` (15)
  - `MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY: number` (3)
  - `MAX_PIPELINE_STEPS_PER_DAY: number` (300)
  - `PIPELINE_LEASE_TTL_MS: number` (600_000)
  - `isWithinPipelineCaps(counts: PipelineCapCounts): PipelineCapVerdict`
  - `interface PipelineCapCounts { stepsForBatch: number; batchesForLeadToday: number; stepsToday: number }`
  - `type PipelineCapVerdict = { kind: "within" } | { kind: "exceeded"; cap: "batch_steps" | "lead_batches_today" | "steps_today" }`

- [ ] **Step 1: Write the failing test**

Create `config/auto-pipeline.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import {
  isWithinPipelineCaps,
  MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
  MAX_PIPELINE_STEPS_PER_BATCH,
  MAX_PIPELINE_STEPS_PER_DAY,
} from "./auto-pipeline";
import { MAX_BANK_STATEMENT_FILES } from "./uploads";

const within = { stepsForBatch: 0, batchesForLeadToday: 0, stepsToday: 0 };

describe("pipeline caps", () => {
  it("leaves room for every file plus categorise plus two spare", () => {
    // 12 parses + 1 categorise = 13 for a full batch; the spare is headroom for a
    // manual admin retry or a lease takeover, both of which append a claim row.
    // There is no `chain` step — assessBatchForGrouping runs in process.
    expect(MAX_PIPELINE_STEPS_PER_BATCH).toBe(MAX_BANK_STATEMENT_FILES + 3);
  });

  it("admits a batch that has used no steps", () => {
    expect(isWithinPipelineCaps(within)).toEqual({ kind: "within" });
  });

  it("admits the last permitted step of a batch", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH - 1,
      }),
    ).toEqual({ kind: "within" });
  });

  it("refuses one step past the per-batch cap", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
      }),
    ).toEqual({ kind: "exceeded", cap: "batch_steps" });
  });

  it("refuses a lead that has already run today's batches", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        batchesForLeadToday: MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "lead_batches_today" });
  });

  it("refuses once the global daily ceiling is reached", () => {
    expect(
      isWithinPipelineCaps({ ...within, stepsToday: MAX_PIPELINE_STEPS_PER_DAY }),
    ).toEqual({ kind: "exceeded", cap: "steps_today" });
  });

  it("reports the per-batch cap first when several are exceeded", () => {
    // Deterministic precedence so an alert names one cause, not "some cap".
    expect(
      isWithinPipelineCaps({
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
        batchesForLeadToday: MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
        stepsToday: MAX_PIPELINE_STEPS_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "batch_steps" });
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run config/auto-pipeline.test.ts`
Expected: FAIL — cannot resolve `./auto-pipeline`.

- [ ] **Step 3: Add the two env keys**

In `lib/env.ts`, inside the `AppEnv` interface, next to `OPS_ALERT_NUMBER`:

```ts
  /**
   * Whether a customer's upload automatically drives parse and categorise
   * (config/auto-pipeline.ts). Unset ⇒ OFF, and the admin click remains the only
   * trigger. Deliberately SEPARATE from AI_PARSE_ENABLED and
   * EXPENSE_CATEGORISE_ENABLED, both of which are already set in production: killing
   * automation must not kill the human fallback that rescues a stalled batch.
   */
  AUTO_PIPELINE_ENABLED?: string;

  /**
   * Bearer secret for POST /api/internal/statement-pipeline/step, the trampoline the
   * pipeline hops through. Its OWN secret, never LEAD_FORM_TOKEN or CIS_OPS_TOKEN —
   * revoking one door must never close another. Unset ⇒ locked, not open, and the
   * kickoff becomes a silent no-op.
   *
   * ⚠️ Set it in a REAL terminal. With no TTY, `wrangler secret put` reads the value
   * from stdin, uploads an EMPTY STRING and still prints success.
   */
  PIPELINE_TOKEN?: string;
```

- [ ] **Step 4: Write the config module**

Create `config/auto-pipeline.ts`:

```ts
/**
 * ============================================================================
 *  AUTOMATIC PARSE AND CATEGORISE — GATE AND SPEND CEILINGS
 * ============================================================================
 *
 *  Whether a customer's bank-statement upload drives the pipeline with no
 *  operator click, and the ceilings that bound what that can cost.
 *
 *  ⚠️ THIS IS THE FIRST UNBOUNDED SPEND PATH IN THE APPLICATION. Nothing in the
 *  app rate-limits anything today — the admin click has been doubling as the
 *  spend gate. Worse, the trampoline is SELF-INVOKING, so a bug here is a loop
 *  rather than a slow leak. The caps are therefore not polish: they are the
 *  reason this is safe to enable at all.
 *
 *  The ceilings are plain constants rather than env vars ON PURPOSE — they are
 *  reviewable in a diff and asserted by unit test, where an env var would be
 *  changeable without review and untestable. Only the on/off gate is env-driven.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";
import { MAX_BANK_STATEMENT_FILES } from "./uploads";

/**
 * Global gate. Set the non-secret var AUTO_PIPELINE_ENABLED="true" per
 * environment in wrangler.jsonc. Unset ⇒ false, so every environment is dark by
 * default and "on for staging" stays a separate decision from "on for production".
 *
 * While false the kickoff is a no-op and the internal step route 404s, so the
 * admin routes remain the only way a document reaches a model.
 */
export const AUTO_PIPELINE_ENABLED =
  readEnv("AUTO_PIPELINE_ENABLED") === "true";

/**
 * Steps one batch may ever claim: every file parsed, then categorise, plus two
 * spare.
 *
 * There is no `chain` step — the chain ROUTE is read-only and exists for the admin
 * UI; what it computes is assessBatchForGrouping, which the pipeline calls in
 * process. The two spare cover a manual admin retry or a lease takeover, each of
 * which appends a claim row. This build has no automatic retry.
 */
export const MAX_PIPELINE_STEPS_PER_BATCH = MAX_BANK_STATEMENT_FILES + 3;

/**
 * Batches per lead per day. A subbie re-uploading repeatedly must not re-run the
 * pipeline unboundedly — re-uploading is a normal response to "that didn't work",
 * so this is an expected path rather than an abusive one.
 */
export const MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY = 3;

/**
 * Global steps per rolling 24 hours: roughly 20 full batches. Far above expected
 * launch volume (28 leads arrived in six weeks) and low enough that a runaway loop
 * stops on its own rather than being noticed on an invoice.
 */
export const MAX_PIPELINE_STEPS_PER_DAY = 300;

/**
 * How long a claimed step may be held before another runner may take it over.
 *
 * A crashed runner would otherwise hold a step forever — including against the
 * admin fallback, which is the thing meant to rescue it. Ten minutes is well above
 * the ~90-second model call it guards, so a slow-but-alive parse is never stolen.
 */
export const PIPELINE_LEASE_TTL_MS = 600_000;

export interface PipelineCapCounts {
  /** Claim rows already recorded for this batch, at any outcome. */
  stepsForBatch: number;
  /** Distinct batches of this lead that have claimed a step in the last 24h. */
  batchesForLeadToday: number;
  /** Claim rows recorded across all leads in the last 24h. */
  stepsToday: number;
}

export type PipelineCapVerdict =
  | { kind: "within" }
  | {
      kind: "exceeded";
      cap: "batch_steps" | "lead_batches_today" | "steps_today";
    };

/**
 * Pure predicate over counts, so every ceiling is testable without a database.
 *
 * Precedence is fixed and narrowest-first, so an ops alert can name ONE cause. A
 * verdict of "some cap was hit" would send someone to read three queries.
 */
export function isWithinPipelineCaps(
  counts: PipelineCapCounts,
): PipelineCapVerdict {
  if (counts.stepsForBatch >= MAX_PIPELINE_STEPS_PER_BATCH) {
    return { kind: "exceeded", cap: "batch_steps" };
  }
  if (counts.batchesForLeadToday >= MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY) {
    return { kind: "exceeded", cap: "lead_batches_today" };
  }
  if (counts.stepsToday >= MAX_PIPELINE_STEPS_PER_DAY) {
    return { kind: "exceeded", cap: "steps_today" };
  }
  return { kind: "within" };
}
```

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx vitest run config/auto-pipeline.test.ts && npm run typecheck`
Expected: PASS (7 tests), typecheck clean.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add config/auto-pipeline.ts config/auto-pipeline.test.ts lib/env.ts
/usr/bin/git commit -m "feat(pipeline): add the auto-pipeline gate and its spend ceilings"
```

---

### Task 3: The lease — migration and store

**Files:**
- Create: `supabase/migrations/20260903120000_bank_statement_pipeline_steps.sql`
- Create: `lib/bank-statements/pipeline-lease.ts`
- Create: `lib/bank-statements/pipeline-lease.test.ts`

**Interfaces:**
- Consumes: `getServiceSupabase` from `lib/supabase/service.ts` (confirm the exact export name with `rtk proxy grep -rn "export function getServiceSupabase" lib/`), `PIPELINE_LEASE_TTL_MS` from Task 2.
- Produces:
  - `type PipelineStepName = "parse" | "categorise"`
  - `interface ClaimInput { batchId: string; leadId: string | null; step: PipelineStepName; fileIndex: number; hop: number }`
  - `type ClaimResult = { kind: "claimed"; id: string } | { kind: "already_claimed" } | { kind: "unavailable" }`
  - `claimPipelineStep(input: ClaimInput): Promise<ClaimResult>`
  - `finishPipelineStep(id: string, outcome: "succeeded" | "failed", detail: string | null): Promise<boolean>`
  - `countPipelineClaims(batchId: string, leadId: string | null): Promise<PipelineCapCounts | null>`
  - `BATCH_WIDE_FILE_INDEX = -1`

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260903120000_bank_statement_pipeline_steps.sql`:

```sql
-- One row per attempt at one pipeline step, and the LOCK that serialises them.
--
-- WHY A LEASE AND NOT A RE-READ. The parse and categorise routes each guard against
-- running twice by reading state and deciding, and both guards are documented as
-- UNLOCKED: two admin tabs can pass either before one has written a row, and both
-- will transmit a customer's bank statement to a third-party model. Automating the
-- trigger makes that race routine rather than theoretical, so the fix is a lock.
--
-- WHY THE UNIQUE INDEX IS PARTIAL. A plain unique (batch_id, step, file_index) would
-- make each step claimable exactly ONCE PER BATCH LIFETIME, which silently breaks two
-- paths that work today: the parse route refuses only RECONCILED files, precisely so a
-- failed one can be re-sent, and `force` exists to re-run a reconciled one. Scoping
-- uniqueness to LIVE claims keeps the lock while leaving retries possible.
--
-- WHY THIS TABLE IS NOT APPEND-ONLY, unlike parsed_statements and
-- categorise_proposals. Those record a disclosure that cannot be recalled; forgetting
-- a row would forget that a customer's document was transmitted. A lease is
-- OPERATIONAL STATE — who holds a step right now — and it must be releasable or a
-- crashed runner holds a step forever, including against the admin fallback meant to
-- rescue it. The disclosure record is untouched: admin_audit_log, parsed_statements
-- and categorise_proposals all stay append-only and all still log before transmitting.
--
-- So DELETE is blocked outright and UPDATE is permitted on outcome / detail /
-- finished_at ONLY. batch_id, step, file_index and created_at are immutable, so a
-- lease can never be quietly re-pointed at a different batch.
--
-- NO FK on lead_id, matching the sibling tables: history must not become nullable from
-- under us by a delete elsewhere.

create table if not exists public.bank_statement_pipeline_steps (
  id          uuid primary key default gen_random_uuid(),

  -- The bank_statement_uploads row. That row IS the batch; there is no batch table.
  batch_id    uuid not null,

  -- Denormalised, no FK. Nullable because BatchRow.leadId is.
  lead_id     uuid,

  -- 'parse' | 'categorise'. NO CHECK CONSTRAINT, deliberately and for the same reason
  -- parsed_statements.recon_code has none: a vocabulary drift would take the pipeline
  -- down, and the TypeScript union is the source of truth.
  step        text not null,

  -- Which file, for a parse. -1 for a batch-wide step (categorise).
  --
  -- ⚠️ NOT NULLABLE, and -1 rather than NULL is the whole point: Postgres treats NULLs
  -- as DISTINCT in a unique index, so a nullable column would let every batch-wide
  -- claim succeed and the lock would silently do nothing for exactly the step that is
  -- batch-wide.
  file_index  integer not null,

  -- Trampoline hop that claimed it. Bounds a mutating loop that keeps selecting NEW
  -- steps, which the unique index alone cannot catch.
  hop         integer not null,

  -- 'claimed' | 'succeeded' | 'failed' | 'expired'. No CHECK, as above.
  outcome     text not null default 'claimed',

  -- Short operator-facing cause. NEVER a transcribed figure, merchant key or amount.
  detail      text,

  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

-- THE LOCK. One live claim per (batch, step, file).
create unique index if not exists bank_statement_pipeline_steps_live_claim_idx
  on public.bank_statement_pipeline_steps (batch_id, step, file_index)
  where outcome = 'claimed';

create index if not exists bank_statement_pipeline_steps_batch_id_idx
  on public.bank_statement_pipeline_steps (batch_id);

-- Serves both daily ceilings, which are rolling-window counts over created_at.
create index if not exists bank_statement_pipeline_steps_created_at_idx
  on public.bank_statement_pipeline_steps (created_at desc);

create index if not exists bank_statement_pipeline_steps_lead_id_idx
  on public.bank_statement_pipeline_steps (lead_id);

alter table public.bank_statement_pipeline_steps enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as parsed_statements and categorise_proposals.
revoke all on public.bank_statement_pipeline_steps from anon, authenticated;

-- Row-level, not per-statement, because it compares OLD and NEW.
create or replace function public.tg_bank_statement_pipeline_steps_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'bank_statement_pipeline_steps rows are not deletable';
  end if;
  if new.batch_id   is distinct from old.batch_id
     or new.lead_id    is distinct from old.lead_id
     or new.step       is distinct from old.step
     or new.file_index is distinct from old.file_index
     or new.hop        is distinct from old.hop
     or new.created_at is distinct from old.created_at then
    raise exception 'only outcome, detail and finished_at may be updated';
  end if;
  return new;
end;
$$;

drop trigger if exists bank_statement_pipeline_steps_guard
  on public.bank_statement_pipeline_steps;
create trigger bank_statement_pipeline_steps_guard
  before update or delete on public.bank_statement_pipeline_steps
  for each row execute function public.tg_bank_statement_pipeline_steps_guard();

revoke all on function public.tg_bank_statement_pipeline_steps_guard()
  from anon, authenticated;

comment on table public.bank_statement_pipeline_steps is
  'One row per attempt at one automatic pipeline step, and the lease that serialises '
  'them. NOT append-only — a lease is operational state, and the disclosure record '
  'stays in admin_audit_log / parsed_statements / categorise_proposals. See '
  'docs/superpowers/specs/2026-09-03-auto-parse-categorise-trigger-design.md.';
```

- [ ] **Step 2: Write the failing test**

Create `lib/bank-statements/pipeline-lease.test.ts`. Mock the service client the way the sibling store tests do — check the existing pattern first with `rtk proxy grep -n "vi.mock" lib/bank-statements/parsed-store.test.ts` and follow it rather than inventing a second mocking style.

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
const update = vi.fn();

vi.mock("@/lib/supabase/service", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      insert: (row: unknown) => insert(row),
      update: (patch: unknown) => update(patch),
    }),
  }),
}));

import { BATCH_WIDE_FILE_INDEX, claimPipelineStep } from "./pipeline-lease";

beforeEach(() => {
  insert.mockReset();
  update.mockReset();
});

const parseClaim = {
  batchId: "11111111-1111-1111-1111-111111111111",
  leadId: "22222222-2222-2222-2222-222222222222",
  step: "parse" as const,
  fileIndex: 0,
  hop: 0,
};

describe("claimPipelineStep", () => {
  it("claims a free step", async () => {
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: { id: "claim-1" }, error: null }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "claimed",
      id: "claim-1",
    });
  });

  it("reports a live claim held elsewhere rather than throwing", async () => {
    // 23505 is Postgres' unique-violation code. The partial index turning a race
    // into this error IS the lock; a throw here would surface as a 500 on a path
    // whose correct behaviour is to stop quietly.
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: null, error: { code: "23505" } }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "already_claimed",
    });
  });

  it("reports any other write failure as unavailable, never as claimed", async () => {
    // Fail-closed: an unavailable verdict must stop the pipeline. Treating a write
    // error as a successful claim would transmit with no lock and no record.
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: null, error: { code: "08006" } }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "unavailable",
    });
  });

  it("uses -1 for a batch-wide step so the unique index still bites", async () => {
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: { id: "claim-2" }, error: null }),
      }),
    });

    await claimPipelineStep({
      ...parseClaim,
      step: "categorise",
      fileIndex: BATCH_WIDE_FILE_INDEX,
    });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ step: "categorise", file_index: -1 }),
    );
    expect(BATCH_WIDE_FILE_INDEX).toBe(-1);
  });
});
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts`
Expected: FAIL — cannot resolve `./pipeline-lease`.

- [ ] **Step 4: Write the lease store**

Create `lib/bank-statements/pipeline-lease.ts`. Mirror the error handling of `lib/bank-statements/parsed-store.ts` — read it first (`sed -n '78,150p' lib/bank-statements/parsed-store.ts`) and match its shape.

```ts
/**
 * The lease that serialises automatic pipeline steps.
 *
 * `claimPipelineStep` INSERTS BEFORE THE WORK RUNS. The partial unique index in
 * migration 20260903120000 means at most one live claim exists per (batch, step,
 * file), so a conflicting insert is not an error to report but the lock working: the
 * caller stops. Because the admin routes go through the same claim, a racing human
 * click and a running pipeline are mutually exclusive.
 *
 * FAIL-CLOSED. Every other failure is `unavailable`, which stops the pipeline.
 * Treating a write error as a successful claim would transmit a customer's bank
 * statement with no lock and no record of the attempt.
 */

import {
  type PipelineCapCounts,
  PIPELINE_LEASE_TTL_MS,
} from "@/config/auto-pipeline";
import { getServiceSupabase } from "@/lib/supabase/service";

/** Postgres unique-violation. Here it means "someone else holds this step". */
const UNIQUE_VIOLATION = "23505";

/**
 * `file_index` for a step that covers the whole batch.
 *
 * -1 rather than NULL because Postgres treats NULLs as distinct in a unique index,
 * so NULL would let every batch-wide claim succeed — the lock silently absent for
 * exactly the step that is batch-wide.
 */
export const BATCH_WIDE_FILE_INDEX = -1;

export type PipelineStepName = "parse" | "categorise";

export interface ClaimInput {
  batchId: string;
  leadId: string | null;
  step: PipelineStepName;
  fileIndex: number;
  hop: number;
}

export type ClaimResult =
  | { kind: "claimed"; id: string }
  | { kind: "already_claimed" }
  | { kind: "unavailable" };

export async function claimPipelineStep(
  input: ClaimInput,
): Promise<ClaimResult> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return { kind: "unavailable" };

    const { data, error } = await svc
      .from("bank_statement_pipeline_steps")
      .insert({
        batch_id: input.batchId,
        lead_id: input.leadId,
        step: input.step,
        file_index: input.fileIndex,
        hop: input.hop,
        outcome: "claimed",
      })
      .select("id")
      .single();

    if (error) {
      if (error.code === UNIQUE_VIOLATION) return { kind: "already_claimed" };
      console.error("[pipeline] claim failed", {
        batchId: input.batchId,
        step: input.step,
        error: error.message,
      });
      return { kind: "unavailable" };
    }
    return { kind: "claimed", id: String(data.id) };
  } catch (error) {
    console.error("[pipeline] claim threw", { batchId: input.batchId, error });
    return { kind: "unavailable" };
  }
}
```

Then add, in the same file:

- `finishPipelineStep(id, outcome, detail)` — `update({ outcome, detail, finished_at: new Date().toISOString() }).eq("id", id)`, returning `false` on error and never throwing. Releasing the lease is what lets a retry claim again, so a failure here is logged loudly.
- `expireStalePipelineClaims(batchId)` — `update({ outcome: "expired", detail: "lease expired", finished_at: now }).eq("batch_id", batchId).eq("outcome", "claimed").lt("created_at", new Date(Date.now() - PIPELINE_LEASE_TTL_MS).toISOString())`. Call it immediately before a claim so a crashed runner cannot hold a step forever. The retried insert is still protected by the index, so at most one racer wins.
- `countPipelineClaims(batchId, leadId)` — three `head: true` count queries (batch total; distinct batches for this lead in the last 24h; all rows in the last 24h) returning `PipelineCapCounts`, or `null` on **any** read failure. `null` must stop the pipeline: counting a failed read as zero would disable every ceiling exactly when the database is unhealthy.

Add these three tests alongside the four above:

```ts
describe("finishPipelineStep", () => {
  it("releases the lease so a retry can claim again", async () => {
    update.mockReturnValue({ eq: async () => ({ error: null }) });

    await expect(finishPipelineStep("claim-1", "succeeded", null)).resolves.toBe(
      true,
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "succeeded", detail: null }),
    );
    // finished_at must be stamped, or a released row is indistinguishable from a
    // live one in the audit trail.
    expect(update.mock.calls[0][0]).toHaveProperty("finished_at");
  });

  it("returns false and logs rather than throwing on a write failure", async () => {
    // A held lease after a failed release blocks the admin fallback until the TTL,
    // so this is logged loudly — but it runs inside waitUntil with no request to
    // fail, so it must not throw.
    update.mockReturnValue({ eq: async () => ({ error: { message: "x" } }) });

    await expect(finishPipelineStep("claim-1", "failed", "read_failed")).resolves.toBe(
      false,
    );
  });
});

describe("expireStalePipelineClaims", () => {
  it("only expires claims older than the TTL", async () => {
    const eq2 = vi.fn().mockReturnValue({ lt: async () => ({ error: null }) });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    update.mockReturnValue({ eq: eq1 });

    await expireStalePipelineClaims(parseClaim.batchId);

    // Scoped to this batch AND to live claims AND to rows past the TTL. Dropping
    // any one of the three would expire a lease held by a runner that is still
    // working, and two runners would then transmit the same document.
    expect(eq1).toHaveBeenCalledWith("batch_id", parseClaim.batchId);
    expect(eq2).toHaveBeenCalledWith("outcome", "claimed");
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "expired" }),
    );
  });
});

describe("countPipelineClaims", () => {
  it("returns null when any of the three counts cannot be read", async () => {
    // Fail-closed. Counting a failed read as zero would disable EVERY ceiling
    // exactly when the database is unhealthy — the moment a loop is most likely.
    // The runner treats null as "stop", so this is the safe direction.
    mockCountsWithFailureOn("stepsToday");

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toBeNull();
  });

  it("returns all three counts when the reads succeed", async () => {
    mockCounts({ batch: 4, leadBatches: 1, today: 22 });

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toEqual({
      stepsForBatch: 4,
      batchesForLeadToday: 1,
      stepsToday: 22,
    });
  });
});
```

Write `mockCounts` / `mockCountsWithFailureOn` as local helpers over the same `from()`
mock — whichever shape the existing sibling tests use for `head: true` counts. Check
first: `rtk proxy grep -n "head: true" lib/ --include=*.test.ts`.

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `npx vitest run lib/bank-statements/pipeline-lease.test.ts && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 6: Apply the migration to quibo-test and confirm the guard bites**

⚠️ Confirm no other branch is mid-flight against `quibo-test` first.

Apply via the `supabase` MCP server (test project), then prove the two properties the trigger exists for — a `DELETE` must raise, and an `UPDATE` of `batch_id` must raise, while an `UPDATE` of `outcome` must succeed. A migration that runs is not evidence the guard works.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add supabase/migrations/20260903120000_bank_statement_pipeline_steps.sql lib/bank-statements/pipeline-lease.ts lib/bank-statements/pipeline-lease.test.ts
/usr/bin/git commit -m "feat(pipeline): add the step lease that serialises automatic runs"
```

---

### Task 4: `nextStep` — the pure state machine

The pipeline's only decision, isolated so it is testable with no network, no clock and no model.

**Files:**
- Create: `lib/bank-statements/pipeline-steps.ts`
- Create: `lib/bank-statements/pipeline-steps.test.ts`

**Interfaces:**
- Consumes: `FileParseStatus`, `assessBatchForGrouping` from `lib/bank-statements/parsed-status.ts`; `BatchProposalSummary` from `lib/bank-statements/proposal-status.ts`.
- Produces:
  - `type PipelineStep = { kind: "parse"; fileIndex: number } | { kind: "categorise" }`
  - `type PipelineStopReason = "no_files" | "file_unusable" | "parse_failed" | "batch_unchained"`
  - `type PipelineDecision = { kind: "run"; step: PipelineStep } | { kind: "done" } | { kind: "stop"; reason: PipelineStopReason }`
  - `nextStep(statuses: readonly FileParseStatus[], proposals: Pick<BatchProposalSummary, "attempted">): PipelineDecision`

- [ ] **Step 1: Write the failing test**

Create `lib/bank-statements/pipeline-steps.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import type { FileParseStatus } from "./parsed-status";
import { nextStep } from "./pipeline-steps";

/**
 * A reconciled status needs a Reconciled<ParsedBankStatement>, whose brand is a
 * declared unique symbol that cannot be produced outside reconcileBankStatement. The
 * cast is confined to this helper: nextStep never inspects the statement's contents,
 * only its `kind`, so a real one would buy nothing but a fixture the size of a bank
 * statement.
 */
function reconciled(): FileParseStatus {
  return {
    kind: "reconciled",
    statement: {} as never,
  };
}

const untouched = { attempted: false };

describe("nextStep", () => {
  it("stops on an empty batch rather than treating it as finished", () => {
    // assessBatchForGrouping deliberately calls a zero-file batch `incomplete`
    // rather than vacuously ready. Reporting `done` here would mark a batch with no
    // statements as processed.
    expect(nextStep([], untouched)).toEqual({
      kind: "stop",
      reason: "no_files",
    });
  });

  it("parses the first unparsed file", () => {
    expect(
      nextStep([reconciled(), { kind: "unparsed" }, { kind: "unparsed" }], untouched),
    ).toEqual({ kind: "run", step: { kind: "parse", fileIndex: 1 } });
  });

  it("stops on a pathless file, which can never be transmitted", () => {
    // `no_file` means the stored jsonb has no path, so the batch can never complete.
    // Retrying would burn the cap for nothing.
    expect(nextStep([reconciled(), { kind: "no_file" }], untouched)).toEqual({
      kind: "stop",
      reason: "file_unusable",
    });
  });

  it("stops on a failed parse rather than re-sending it", () => {
    // This build has no automatic retry, and a re-send is a fresh disclosure of a
    // customer's document. The admin fallback exists for exactly this.
    expect(
      nextStep(
        [reconciled(), { kind: "failed", reconCode: "balance_mismatch", detail: null }],
        untouched,
      ),
    ).toEqual({ kind: "stop", reason: "parse_failed" });
  });

  it("prefers an outstanding parse over stopping on a later failure", () => {
    // Files are parsed in order, so an earlier unparsed file is the next step even
    // when a later one has already failed. Stopping first would leave the operator
    // a half-parsed batch with no explanation of why it halted early.
    expect(
      nextStep(
        [{ kind: "unparsed" }, { kind: "failed", reconCode: "x", detail: null }],
        untouched,
      ),
    ).toEqual({ kind: "run", step: { kind: "parse", fileIndex: 0 } });
  });

  it("categorises once every file has reconciled and the batch chains", () => {
    expect(nextStep([reconciled()], untouched)).toEqual({
      kind: "run",
      step: { kind: "categorise" },
    });
  });

  it("is done when categorise has already been attempted", () => {
    // `attempted` rather than `proposals.length > 0`: a batch whose rows all failed
    // to rebuild must not read as never-attempted and be re-sent.
    expect(nextStep([reconciled()], { attempted: true })).toEqual({
      kind: "done",
    });
  });
});
```

⚠️ The "categorises once every file has reconciled" and "is done" cases pass a fixture whose statement is `{}`, which `assessBatchForGrouping` will route through `reconcileBankBatch`. Run the test before writing the implementation: if a `{}` statement makes the batch `unchained` rather than `ready`, build the fixture with a real reconciled statement instead — reuse whatever `lib/bank-statements/parsed-status.test.ts` already does (`rtk proxy grep -n "reconciled" lib/bank-statements/parsed-status.test.ts`). Do **not** weaken the assertion to match a broken fixture.

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run lib/bank-statements/pipeline-steps.test.ts`
Expected: FAIL — cannot resolve `./pipeline-steps`.

- [ ] **Step 3: Write the state machine**

Create `lib/bank-statements/pipeline-steps.ts`:

```ts
/**
 * What the pipeline should do next for one batch.
 *
 * PURE, so the whole state machine is testable with no network, no clock and no
 * model. It reads the SAME derived predicates the admin routes already use —
 * summariseParsedFiles and assessBatchForGrouping — rather than adding a sixth
 * opinion about whether a batch is ready. There is no persisted batch status to
 * consult: bank_statement_uploads has no status column, and state is re-derived on
 * every read by design.
 *
 * There is no `chain` step. The chain ROUTE is read-only, writes nothing and takes no
 * audit row; what it computes is assessBatchForGrouping, called here in process.
 *
 * IT STOPS RATHER THAN RETRYING. A failed parse, a pathless file and an unchained
 * batch each end the run and hand over to the admin fallback. Re-sending is a fresh
 * disclosure of a customer's document to a third-party processor, so it is a human
 * decision, not a loop's.
 */

import { assessBatchForGrouping, type FileParseStatus } from "./parsed-status";
import type { BatchProposalSummary } from "./proposal-status";

export type PipelineStep =
  | { kind: "parse"; fileIndex: number }
  | { kind: "categorise" };

export type PipelineStopReason =
  | "no_files"
  | "file_unusable"
  | "parse_failed"
  | "batch_unchained";

export type PipelineDecision =
  | { kind: "run"; step: PipelineStep }
  | { kind: "done" }
  | { kind: "stop"; reason: PipelineStopReason };

export function nextStep(
  statuses: readonly FileParseStatus[],
  proposals: Pick<BatchProposalSummary, "attempted">,
): PipelineDecision {
  if (statuses.length === 0) return { kind: "stop", reason: "no_files" };

  // Outstanding parses come first, IN ORDER, even when a later file has already
  // failed: stopping early would leave a half-parsed batch and an alert that blames
  // the wrong file.
  const unparsed = statuses.findIndex((status) => status.kind === "unparsed");
  if (unparsed !== -1) {
    return { kind: "run", step: { kind: "parse", fileIndex: unparsed } };
  }

  // Nothing outstanding, so any non-reconciled file is terminal for this run.
  if (statuses.some((status) => status.kind === "no_file")) {
    return { kind: "stop", reason: "file_unusable" };
  }
  if (statuses.some((status) => status.kind === "failed")) {
    return { kind: "stop", reason: "parse_failed" };
  }

  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") {
    // `incomplete` is unreachable here — every file reconciled — but a non-ready
    // verdict must never fall through to categorise, which would group a batch that
    // does not join up.
    return { kind: "stop", reason: "batch_unchained" };
  }

  return proposals.attempted
    ? { kind: "done" }
    : { kind: "run", step: { kind: "categorise" } };
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npx vitest run lib/bank-statements/pipeline-steps.test.ts && npm run typecheck`
Expected: PASS (7 tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/bank-statements/pipeline-steps.ts lib/bank-statements/pipeline-steps.test.ts
/usr/bin/git commit -m "feat(pipeline): decide the next pipeline step from derived batch state"
```

---

### Task 5: Extract `runParseFile`; the admin parse route becomes a wrapper

**Files:**
- Create: `lib/bank-statements/pipeline.ts`
- Create: `lib/bank-statements/pipeline.test.ts`
- Modify: `app/api/admin/bank-statements/[batchId]/parse/route.ts` (delete the orchestration, delegate)

**Interfaces:**
- Consumes: everything the route imports today — `AI_PARSE_ENABLED`, `logAdminAction`, `PARSE_MODEL`, `sendStatementForParse`, `summariseParsedFiles`, `getParsedStatementsForBatch`, `recordParsedStatement`, `getBankStatementStore`, `readEnv`, `parseBankStatementResponse`, `reconcileBankStatement`. Plus `Profile` from `lib/admin/session.ts`.
- Produces:
  - `interface ParseFileInput { batchId: string; index: number; force: boolean; actor: Profile | null }`
  - `type ParseFileResult = { kind: "ok"; report: FileReport } | { kind: "refused"; code: ParseRefusalCode; status: number; message?: string }`
  - `type ParseRefusalCode = "disabled" | "not_configured" | "not_found" | "index_out_of_range" | "read_failed" | "already_reconciled" | "audit_unavailable"`
  - `runParseFile(input: ParseFileInput): Promise<ParseFileResult>`
  - `FileReport` re-exported from here (the route keeps exporting it for its existing consumers).

- [ ] **Step 1: Read the whole route before touching it**

Run: `cat 'app/api/admin/bank-statements/[batchId]/parse/route.ts'`

The 60-line header is the reasoning behind the ordering you are about to move. **It moves with the code**, into `lib/bank-statements/pipeline.ts`. A refusal that loses its comment is how the log-before-transmit ordering gets "tidied" later.

- [ ] **Step 2: Write the failing test**

Create `lib/bank-statements/pipeline.test.ts`. Mock `@/lib/anthropic/parse-statement`, `@/lib/bank-statements/parsed-store`, `@/lib/bank-statements/store` and `@/lib/admin/audit`. Cover, at minimum:

```ts
it("refuses without transmitting when the audit row cannot be written", async () => {
  // The sharpest invariant in the file. logAdminAction returning false must stop the
  // send, because the transmission IS the disclosure and cannot be recalled.
  logAdminAction.mockResolvedValue(false);

  const result = await runParseFile({
    batchId: BATCH,
    index: 0,
    force: false,
    actor: null,
  });

  expect(result).toEqual({
    kind: "refused",
    code: "audit_unavailable",
    status: 503,
  });
  expect(sendStatementForParse).not.toHaveBeenCalled();
});

it("logs before it transmits", async () => {
  // Order, not merely presence: both calls happening in the wrong order is the bug.
  const calls: string[] = [];
  logAdminAction.mockImplementation(async () => {
    calls.push("audit");
    return true;
  });
  sendStatementForParse.mockImplementation(async () => {
    calls.push("send");
    return { ok: true, text: RECONCILING_JSON, usage: null };
  });

  await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

  expect(calls).toEqual(["audit", "send"]);
});

it("treats a parsed-statements read failure as fail-closed, not as no rows", async () => {
  // A transient blip must not authorise re-transmitting a file that already parsed.
  getParsedStatementsForBatch.mockResolvedValue(null);

  await expect(
    runParseFile({ batchId: BATCH, index: 0, force: false, actor: null }),
  ).resolves.toEqual({ kind: "refused", code: "read_failed", status: 503 });
});

it("refuses a file that already reconciled unless forced", async () => {
  getParsedStatementsForBatch.mockResolvedValue([reconciledRowFor(FILE_PATH)]);

  const result = await runParseFile({
    batchId: BATCH,
    index: 0,
    force: false,
    actor: null,
  });

  expect(result).toEqual({
    kind: "refused",
    code: "already_reconciled",
    status: 409,
  });
  expect(sendStatementForParse).not.toHaveBeenCalled();
  // The "denied" row is best-effort, NOT fail-closed: a refusal discloses nothing,
  // so withholding it would protect nothing.
  expect(logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "denied" }),
  );
});

it("re-sends a reconciled file when forced", async () => {
  getParsedStatementsForBatch.mockResolvedValue([reconciledRowFor(FILE_PATH)]);

  const result = await runParseFile({
    batchId: BATCH,
    index: 0,
    force: true,
    actor: null,
  });

  expect(result.kind).toBe("ok");
  expect(sendStatementForParse).toHaveBeenCalledTimes(1);
});

it("records a failed row and reports it when reconciliation does not close", async () => {
  // Zero tolerance: a penny of discrepancy is a finding, not a rounding error, and
  // the row is STORED because the discrepancy is very often the missing
  // transaction's exact value.
  sendStatementForParse.mockResolvedValue({
    ok: true,
    text: MISMATCHING_JSON,
    usage: null,
  });

  const result = await runParseFile({
    batchId: BATCH,
    index: 0,
    force: false,
    actor: null,
  });

  expect(result).toMatchObject({
    kind: "ok",
    report: { outcome: "failed", reconCode: "balance_mismatch", stored: true },
  });
  expect(recordParsedStatement).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "failed", filePath: FILE_PATH }),
  );
});

it("reports stored:false when the row could not be written", async () => {
  // The work happened and the document WAS transmitted, but nothing persisted, so a
  // reload will show the file as outstanding. Reporting the outcome without this
  // would be a success claim with no row behind it.
  recordParsedStatement.mockResolvedValue(false);

  const result = await runParseFile({
    batchId: BATCH,
    index: 0,
    force: false,
    actor: null,
  });

  expect(result).toMatchObject({ kind: "ok", report: { stored: false } });
});

it("refuses an out-of-range index before reading anything", async () => {
  const result = await runParseFile({
    batchId: BATCH,
    index: 99,
    force: false,
    actor: null,
  });

  expect(result).toMatchObject({
    kind: "refused",
    code: "index_out_of_range",
    status: 400,
  });
  expect(getParsedStatementsForBatch).not.toHaveBeenCalled();
});
```

Build `RECONCILING_JSON` and `MISMATCHING_JSON` from whatever fixture
`lib/statement-parse/bank-statement.test.ts` already uses — they must be real model
responses that `parseBankStatementResponse` accepts, one whose balances close to the
penny and one that misses by a known amount. Reuse rather than hand-writing: an
invented fixture that fails to parse would make these tests pass for the wrong reason
(`invalid_response` rather than the outcome under test).

- [ ] **Step 3: Run it and confirm it fails**

Run: `npx vitest run lib/bank-statements/pipeline.test.ts`
Expected: FAIL — cannot resolve `./pipeline`.

- [ ] **Step 4: Move the orchestration**

Create `lib/bank-statements/pipeline.ts` and move the body of the route's `POST` from the `AI_PARSE_ENABLED` check onwards into `runParseFile`, replacing each `NextResponse.json({ error: X }, { status: N })` with `{ kind: "refused", code: X, status: N }` and each report return with `{ kind: "ok", report }`.

Three things must **not** change while moving:

1. **Order.** Re-send guard → signed URL → fetch bytes → audit → transmit. Every one of those positions is argued for in the header.
2. **`getParsedStatementsForBatch` returning `null` is a read FAILURE**, distinct from no rows, and refuses.
3. **`logAdminAction` returning `false` refuses before transmitting**, and the "denied" row on an `already_reconciled` refusal stays best-effort — a refusal discloses nothing.

`requireAdminApi()` stays in the route. `runParseFile` takes an `actor: Profile | null` and does not know how identity was established — that is what lets the internal route pass a system actor.

- [ ] **Step 5: Reduce the route to a wrapper**

The route keeps: `export const dynamic`, `requireAdminApi()`, `request.json()`, `readIndex`, `readForce`, and `export interface FileReport` (re-exported from the library so existing importers are unaffected). It then calls `runParseFile` and maps the result:

```ts
const result = await runParseFile({ batchId, index, force, actor: profile });
if (result.kind === "refused") {
  return NextResponse.json(
    { error: result.code, ...(result.message ? { message: result.message } : {}) },
    { status: result.status },
  );
}
return NextResponse.json(result.report);
```

- [ ] **Step 6: Prove the route's behaviour is unchanged**

Run: `npx vitest run && npm run typecheck && npm run lint`
Expected: all pass, **including every pre-existing test for this route**. If a route test now fails, the extraction changed behaviour — fix the extraction, never the test.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add lib/bank-statements/pipeline.ts lib/bank-statements/pipeline.test.ts 'app/api/admin/bank-statements/[batchId]/parse/route.ts'
/usr/bin/git commit -m "refactor(pipeline): extract the parse orchestration out of the admin route"
```

---

### Task 6: Extract `runCategorise`; that route becomes a wrapper

**Files:**
- Modify: `lib/bank-statements/pipeline.ts` (add `runCategorise`)
- Modify: `lib/bank-statements/pipeline.test.ts`
- Modify: `app/api/admin/bank-statements/[batchId]/categorise/route.ts`

**Interfaces:**
- Consumes: `EXPENSE_CATEGORISE_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF`, `sendGroupsForCategorise`, `categoriseGroups`, `groupMoneyOut`, `getProposalsForBatch`, `recordProposals`, `summariseProposals`, `listBatchIdsForLead`, `fetchById`.
- Produces:
  - `interface CategoriseInput { batchId: string; force: boolean; actor: Profile | null }`
  - `type CategoriseRefusalCode = "disabled" | "not_configured" | "not_found" | "lead_missing_tax_year" | "batches_read_failed" | "batch_superseded" | "lead_read_failed" | "read_failed" | "batch_incomplete" | "batch_unchained" | "batch_period_unreadable" | "no_money_out" | "proposals_read_failed" | "already_categorised" | "audit_unavailable" | "transport_failed" | "invalid_response"`
  - `type CategoriseResult = { kind: "ok"; report: CategoriseReport } | { kind: "refused"; code: CategoriseRefusalCode; status: number; detail?: Record<string, unknown> }`
  - `runCategorise(input: CategoriseInput): Promise<CategoriseResult>`
  - `CategoriseReport` **moves here and is re-exported from the route**, exactly as `FileReport` was in Task 5 — it is currently declared in the route file (`rtk proxy grep -n "interface CategoriseReport" -A 20 'app/api/admin/bank-statements/[batchId]/categorise/route.ts'`). Copy the interface with its comments; do not retype it from memory.

- [ ] **Step 1: Read the route and its numbered steps**

Run: `cat 'app/api/admin/bank-statements/[batchId]/categorise/route.ts'`

It has **twelve numbered steps** and its header records a deliberate deviation (it reads `leads.tax_year` through `lib/admin/data.ts`'s `fetchById`, not `getLeadStore`). Preserve both the numbering comments and the deviation note.

- [ ] **Step 2: Write the failing tests**

Add to `lib/bank-statements/pipeline.test.ts`, covering each refusal by its exact code and status, because these are the codes an ops alert will name:

Each refusal gets its own arrangement rather than a shared `it.each` — the twelve steps
refuse for twelve different reasons and a table would hide which mock produced which
code. Write them in step order, so a failure points at the step that broke:

```ts
it("refuses a lead with no tax year rather than defaulting one", async () => {
  // Belt-and-braces: leads.tax_year is NOT NULL since 12 Aug 2026, but this reads it
  // through the untyped fetchById. A default here would categorise a claim under the
  // wrong year's rules — and the year decides which rules the claim runs under.
  fetchById.mockResolvedValue({ tax_year: null });

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toEqual({
    kind: "refused",
    code: "lead_missing_tax_year",
    status: 409,
  });
  expect(sendGroupsForCategorise).not.toHaveBeenCalled();
});

it("refuses a batch that a newer one has superseded", async () => {
  // listBatchIdsForLead is newest-first; categorising an older batch would propose
  // against statements the customer has already replaced.
  listBatchIdsForLead.mockResolvedValue([NEWER_BATCH, BATCH]);

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toEqual({ kind: "refused", code: "batch_superseded", status: 409 });
});

it("reports a batches read failure as 503, not as superseded", async () => {
  // null is a READ FAILURE, not an empty list. Conflating them would refuse a
  // perfectly good batch with a message sending someone to look for a newer upload
  // that does not exist.
  listBatchIdsForLead.mockResolvedValue(null);

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toEqual({
    kind: "refused",
    code: "batches_read_failed",
    status: 503,
  });
});

it("refuses an incomplete batch and says how far it got", async () => {
  // The detail is what tells an operator whether to chase a missing statement or a
  // failed parse.
  getParsedStatementsForBatch.mockResolvedValue([reconciledRowFor(FILE_A)]);

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toMatchObject({
    kind: "refused",
    code: "batch_incomplete",
    status: 409,
    detail: { reconciled: 1, files: 2 },
  });
});

it("refuses a fully reconciled batch that does not join up", async () => {
  getParsedStatementsForBatch.mockResolvedValue(brokenChainRows());

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toMatchObject({ kind: "refused", code: "batch_unchained" });
});

it("refuses a batch already categorised unless forced", async () => {
  // `attempted` is rows.length > 0, NOT proposals.length > 0: a batch whose rows all
  // failed to rebuild must not read as never-attempted and be re-sent.
  getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toEqual({
    kind: "refused",
    code: "already_categorised",
    status: 409,
  });
  expect(sendGroupsForCategorise).not.toHaveBeenCalled();
});

it("refuses without transmitting when the audit row cannot be written", async () => {
  logAdminAction.mockResolvedValue(false);

  await expect(
    runCategorise({ batchId: BATCH, force: false, actor: null }),
  ).resolves.toEqual({
    kind: "refused",
    code: "audit_unavailable",
    status: 503,
  });
  expect(sendGroupsForCategorise).not.toHaveBeenCalled();
});

it("logs before it transmits", async () => {
  // Order, not presence — the same invariant as the parse path.
  const calls: string[] = [];
  logAdminAction.mockImplementation(async () => {
    calls.push("audit");
    return true;
  });
  sendGroupsForCategorise.mockImplementation(async () => {
    calls.push("send");
    return { ok: true, text: PROPOSALS_JSON, usage: null };
  });

  await runCategorise({ batchId: BATCH, force: false, actor: null });

  expect(calls).toEqual(["audit", "send"]);
});

it("names the batch in the metadata of a denied row", async () => {
  // A lead can have several batches, and batchId in metadata is what makes a denied
  // or failed row attributable to one of them.
  getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

  await runCategorise({ batchId: BATCH, force: false, actor: null });

  expect(logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: "denied",
      metadata: expect.objectContaining({ batchId: BATCH }),
    }),
  );
});
```

Reuse `brokenChainRows()` and the proposal-row helpers from the existing sibling tests
(`lib/bank-statements/parsed-status.test.ts`, `lib/bank-statements/proposal-status.test.ts`)
rather than writing new fixtures — those files already encode what a broken chain and an
unusable proposal row look like, and a hand-made one would likely be rejected a step
earlier than intended.

- [ ] **Step 3: Run and confirm they fail**

Run: `npx vitest run lib/bank-statements/pipeline.test.ts`
Expected: FAIL — `runCategorise` is not exported.

- [ ] **Step 4: Move the orchestration, then reduce the route**

Move the body of the route's `POST` from **step 2 (the two flag checks) onwards** into
`runCategorise`, replacing each `NextResponse.json({ error: X, ...detail }, { status: N })`
with `{ kind: "refused", code: X, status: N, detail }` and the final report return with
`{ kind: "ok", report }`.

`requireAdminApi()` and `readForce` stay in the route, which then maps the result:

```ts
const result = await runCategorise({ batchId, force, actor: profile });
if (result.kind === "refused") {
  return NextResponse.json(
    { error: result.code, ...(result.detail ?? {}) },
    { status: result.status },
  );
}
return NextResponse.json(result.report);
```

Four things must **not** change while moving:

1. **The twelve numbered step comments**, in order. They are the argument for the
   ordering, and a refusal that loses its comment is how an ordering gets "tidied".
2. **The header's recorded deviation** — this route reads `leads.tax_year` through
   `lib/admin/data.ts`'s `fetchById`, not `getLeadStore`. Keep the note; do not
   "correct" it to the store while moving it.
3. **`null` from `listBatchIdsForLead` / `getParsedStatementsForBatch` /
   `getProposalsForBatch` is a read FAILURE**, distinct from an empty list, and each
   maps to its own 503 code rather than to a confident verdict.
4. **`logAdminAction` before `sendGroupsForCategorise`, refusing on `false`**, and the
   `denied` row on an `already_categorised` refusal stays best-effort with `batchId` in
   its metadata.

`runCategorise` takes `actor: Profile | null` and does not know how identity was
established — that is what lets the internal route pass a system actor in Task 9.

- [ ] **Step 5: Prove nothing regressed and commit**

```bash
npx vitest run && npm run typecheck && npm run lint
/usr/bin/git add lib/bank-statements/pipeline.ts lib/bank-statements/pipeline.test.ts 'app/api/admin/bank-statements/[batchId]/categorise/route.ts'
/usr/bin/git commit -m "refactor(pipeline): extract the categorise orchestration out of the admin route"
```

---

### Task 7: The trampoline — one step per invocation

**Files:**
- Create: `lib/bank-statements/pipeline-scheduler.ts`
- Create: `lib/bank-statements/pipeline-scheduler.test.ts`
- Create: `lib/bank-statements/pipeline-runner.ts`
- Create: `lib/bank-statements/pipeline-runner.test.ts`
- Create: `app/api/internal/statement-pipeline/step/route.ts`
- Create: `app/api/internal/statement-pipeline/step/route.test.ts`
- Modify: `lib/ops/notify.ts` (add `notifyOpsPipelineStalled` — the runner calls it, so it must exist by the end of *this* task, not a later one)
- Modify or create: `lib/ops/notify.test.ts` (check whether one exists first)

**Interfaces:**
- Consumes: Tasks 2–6 in full.
- Produces:
  - `scheduleBackground(work: () => Promise<void>): boolean` — `true` when handed to `ctx.waitUntil`, `false` when no Cloudflare context exists.
  - `advancePipeline(input: { batchId: string; hop: number }): Promise<void>`
  - `dispatchNextHop(input: { batchId: string; hop: number }): Promise<void>` — **a named export, not a local closure**, so the runner's tests can mock the hop without a network.
  - `PIPELINE_STEP_PATH = "/api/internal/statement-pipeline/step"`
  - `notifyOpsPipelineStalled(input: { batchId: string; leadId: string | null; reason: string; cap?: string }): Promise<void>`

- [ ] **Step 1: Write the scheduler and its test**

`scheduleBackground` wraps the one new runtime capability, so it is the one place that knows about `ctx`:

```ts
/**
 * Hand work to the platform to finish after the response has been sent.
 *
 * THE ONLY PLACE THIS REPO TOUCHES ctx. getCloudflareContext() has been used three
 * times to read `env`; its `ctx` (the ExecutionContext) has never been used, and no
 * queue, cron or Durable Object is declared in wrangler.jsonc. So this is the app's
 * entire background-execution surface, deliberately one function wide.
 *
 * getCloudflareContext throws outside a Cloudflare or dev context — in Vitest, for
 * instance — so a missing context returns FALSE rather than throwing. The caller
 * still answers 202: the work simply will not run, which is the correct local-dev
 * behaviour and matches how an unset OPS_ALERT_NUMBER turns alerts off rather than
 * into an error.
 */
export function scheduleBackground(work: () => Promise<void>): boolean {
  try {
    const { ctx } = getCloudflareContext();
    ctx.waitUntil(work());
    return true;
  } catch {
    return false;
  }
}
```

Test: with `getCloudflareContext` mocked to return a `ctx` whose `waitUntil` is a spy, it returns `true` and passes a promise; mocked to throw, it returns `false` and does not throw.

- [ ] **Step 1b: Add the ops stall alert, before the runner that calls it**

Add to `lib/ops/notify.ts`, alongside `notifyOpsDocumentsReceived` and following its
fail-soft shape exactly (read the whole 61-line file first — it is short and every
paragraph of its header is a decision):

```ts
/**
 * Tell whoever is on duty that a batch stopped part-way through the pipeline.
 *
 * WHY THIS IS PART OF THE AUTOMATION rather than a follow-up. Reconciliation is
 * zero-tolerance by design — any declared unreadable line, a missing balance, or a
 * single penny of discrepancy — so an unreconcilable batch is a NORMAL outcome. And to
 * a customer it renders identically to one uploaded thirty seconds ago, because
 * loadCaseProposals collapses every non-ready verdict into one awaiting_processing
 * state. With the operator click removed, nobody notices, and the subbie waits forever
 * one step short of paying.
 *
 * NO PII, deliberately, like its sibling: a lead id, a batch id and a reason code.
 * Never a figure, a merchant, a file name or a discrepancy.
 *
 * FAIL-SOFT, ALWAYS. It runs inside ctx.waitUntil with no request to fail, so an
 * unhandled rejection here would be an unattributable crash in background work.
 */
export async function notifyOpsPipelineStalled(input: {
  batchId: string;
  leadId: string | null;
  reason: string;
  cap?: string;
}): Promise<void> {
  const to = readEnv("OPS_ALERT_NUMBER");
  if (!to) return;

  const because = input.cap ? `${input.reason} (${input.cap})` : input.reason;
  try {
    const result = await sendSmsMessage(
      to,
      `Quibo: statement pipeline stopped for lead ${input.leadId ?? "unknown"} ` +
        `(batch ${input.batchId}): ${because}. Run parse + categorise from /admin.`,
    );
    if (!result.ok) {
      console.error("[ops] pipeline-stalled alert not sent", {
        batchId: input.batchId,
        reason: input.reason,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[ops] pipeline-stalled alert failed", {
      batchId: input.batchId,
      reason: input.reason,
      error,
    });
  }
}
```

Test it the way the caps are tested — that an unset `OPS_ALERT_NUMBER` is a silent
no-op, that a `sendSmsMessage` returning `{ ok: false }` logs rather than throws, and
that a thrown error is swallowed.

- [ ] **Step 2: Write the runner's failing tests**

Create `lib/bank-statements/pipeline-runner.test.ts`. `advancePipeline` is the loop body, so its tests are the safety tests:

```ts
it("stops without transmitting when the caps are exceeded", async () => {
  countPipelineClaims.mockResolvedValue({
    stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
    batchesForLeadToday: 0,
    stepsToday: 0,
  });

  await advancePipeline({ batchId: BATCH, hop: 0 });

  expect(claimPipelineStep).not.toHaveBeenCalled();
  expect(runParseFile).not.toHaveBeenCalled();
  expect(notifyOpsPipelineStalled).toHaveBeenCalledWith(
    expect.objectContaining({ reason: "cap_exceeded", cap: "batch_steps" }),
  );
});

it("stops when the counts cannot be read, rather than assuming zero", async () => {
  // Counting a failed read as zero would disable every ceiling exactly when the
  // database is unhealthy — the moment a loop is most likely.
  countPipelineClaims.mockResolvedValue(null);

  await advancePipeline({ batchId: BATCH, hop: 0 });

  expect(claimPipelineStep).not.toHaveBeenCalled();
});

it("stops silently when another runner holds the step", async () => {
  claimPipelineStep.mockResolvedValue({ kind: "already_claimed" });

  await advancePipeline({ batchId: BATCH, hop: 0 });

  expect(runParseFile).not.toHaveBeenCalled();
  expect(dispatchNextHop).not.toHaveBeenCalled();
});

it("releases the lease and dispatches the next hop after a successful step", async () => {
  await advancePipeline({ batchId: BATCH, hop: 2 });

  expect(finishPipelineStep).toHaveBeenCalledWith("claim-1", "succeeded", null);
  expect(dispatchNextHop).toHaveBeenCalledWith({ batchId: BATCH, hop: 3 });
});

it("releases the lease and does NOT dispatch when the step refuses", async () => {
  // A held lease after a refusal would block the admin fallback until the TTL.
  runParseFile.mockResolvedValue({
    kind: "refused",
    code: "read_failed",
    status: 503,
  });

  await advancePipeline({ batchId: BATCH, hop: 0 });

  expect(finishPipelineStep).toHaveBeenCalledWith(
    "claim-1",
    "failed",
    "read_failed",
  );
  expect(dispatchNextHop).not.toHaveBeenCalled();
  expect(notifyOpsPipelineStalled).toHaveBeenCalled();
});

it("does not dispatch when nextStep reports done", async () => {
  // The terminal case. A dispatch here is the loop.
  nextStep.mockReturnValue({ kind: "done" });

  await advancePipeline({ batchId: BATCH, hop: 5 });

  expect(dispatchNextHop).not.toHaveBeenCalled();
});

it("refuses a hop beyond the per-batch ceiling even with a free lease", async () => {
  // Belt-and-braces against a mutating loop that keeps selecting NEW steps, which
  // the unique index alone cannot catch.
  await advancePipeline({ batchId: BATCH, hop: MAX_PIPELINE_STEPS_PER_BATCH });

  expect(claimPipelineStep).not.toHaveBeenCalled();
});
```

- [ ] **Step 3: Run and confirm they fail**

Run: `npx vitest run lib/bank-statements/pipeline-runner.test.ts`
Expected: FAIL — cannot resolve `./pipeline-runner`.

- [ ] **Step 4: Write the runner**

`advancePipeline({ batchId, hop })`, in this order:

1. `hop >= MAX_PIPELINE_STEPS_PER_BATCH` → alert and return.
2. `getBatch(batchId)` → `null` → alert and return.
3. `countPipelineClaims` → `null` → return (already logged); `isWithinPipelineCaps` exceeded → alert and return.
4. `expireStalePipelineClaims(batchId)`.
5. Read `getParsedStatementsForBatch` + `getProposalsForBatch`; either `null` → return.
6. `summariseParsedFiles` + `summariseProposals` → `nextStep`.
7. `done` → return. `stop` → alert with the reason and return.
8. `claimPipelineStep` → `already_claimed` or `unavailable` → return.
9. Run `runParseFile({ ..., actor: null })` or `runCategorise({ ..., actor: null })`.
10. `finishPipelineStep(id, ok ? "succeeded" : "failed", ok ? null : code)`.
11. On success only, `dispatchNextHop({ batchId, hop: hop + 1 })`; otherwise alert.

`dispatchNextHop` `POST`s to `${BASE_URL}${PIPELINE_STEP_PATH}` with the bearer token, `await`s the response (which is a `202` in milliseconds — see below) and logs a non-2xx as a stall.

⚠️ **`actor: null` is not yet the named system actor.** Task 9 replaces it. Leave a `TODO`-free comment saying so and make Task 9 flip it — do not ship a bare `null`, which already means "identity couldn't be resolved".

- [ ] **Step 5: Write the route's ordering test — the load-bearing one**

Create `app/api/internal/statement-pipeline/step/route.test.ts`:

```ts
it("responds BEFORE the work runs", async () => {
  // THE MECHANISM'S ONE LOAD-BEARING PROPERTY. Hop N awaits hop N+1's headers, so
  // if this route ever does its work before responding, every hop nests inside its
  // predecessor and the whole chain collapses back into a single ~100s budget — the
  // exact 524 the per-file parse split was created to fix. That failure is invisible
  // to every other test in the suite: the pipeline still WORKS, just not for a batch
  // large enough to matter.
  let captured: (() => Promise<void>) | null = null;
  scheduleBackground.mockImplementation((work) => {
    captured = work;
    return true;
  });

  const response = await POST(authorisedRequest({ batchId: BATCH, hop: 0 }));

  expect(response.status).toBe(202);
  expect(captured).not.toBeNull();
  expect(advancePipeline).not.toHaveBeenCalled(); // scheduled, not awaited
});

it("404s when the flag is off", async () => {
  // 404 rather than 403: while automation is off the endpoint effectively does not
  // exist, which is how AI_PARSE_ENABLED gates its route too.
  vi.mocked(readEnv).mockImplementation((key) =>
    key === "AUTO_PIPELINE_ENABLED" ? undefined : "secret",
  );

  const response = await POST(authorisedRequest({ batchId: BATCH, hop: 0 }));

  expect(response.status).toBe(404);
  expect(scheduleBackground).not.toHaveBeenCalled();
});

it.each([
  ["a missing header", undefined],
  ["a wrong token", "Bearer wrong"],
  ["a token with no Bearer prefix", "secret"],
])("401s on %s", async (_label, authorization) => {
  const response = await POST(
    requestWith({ batchId: BATCH, hop: 0 }, authorization),
  );

  expect(response.status).toBe(401);
  expect(scheduleBackground).not.toHaveBeenCalled();
});

it("401s when PIPELINE_TOKEN is unset, rather than allowing", async () => {
  // Unset ⇒ LOCKED, not open — the from-lead-form precedent ("unset => locked, not
  // open"). An unset secret meaning "no auth required" would leave this endpoint
  // world-writable in exactly the environment nobody configured.
  vi.mocked(readEnv).mockImplementation((key) =>
    key === "PIPELINE_TOKEN" ? undefined : "true",
  );

  const response = await POST(authorisedRequest({ batchId: BATCH, hop: 0 }));

  expect(response.status).toBe(401);
});

it.each([
  ["no batchId", { hop: 0 }],
  ["a non-uuid batchId", { batchId: "not-a-uuid", hop: 0 }],
  ["a missing hop", { batchId: BATCH }],
  ["a non-integer hop", { batchId: BATCH, hop: 1.5 }],
  ["a negative hop", { batchId: BATCH, hop: -1 }],
])("400s on %s", async (_label, body) => {
  const response = await POST(authorisedRequest(body));

  expect(response.status).toBe(400);
  expect(scheduleBackground).not.toHaveBeenCalled();
});

it("does not accept a step or fileIndex from the body", async () => {
  // The step is derived server-side by nextStep. If the body could name it, a
  // forged or replayed request could choose WHICH customer document to re-transmit
  // — the reason this deviates from the spec's original sketch.
  await POST(
    authorisedRequest({
      batchId: BATCH,
      hop: 0,
      step: "parse",
      fileIndex: 3,
    }),
  );

  expect(advancePipeline).not.toHaveBeenCalled();
  expect(scheduleBackground).toHaveBeenCalledTimes(1);
  // The scheduled work carries only what the route validated.
  expect(capturedInput).toEqual({ batchId: BATCH, hop: 0 });
});
```

- [ ] **Step 6: Write the route**

Order: bearer check (401) → `AUTO_PIPELINE_ENABLED` (404) → body validation (400) → `scheduleBackground(() => advancePipeline({ batchId, hop }))` → `202`. Nothing awaits `advancePipeline`. Log when `scheduleBackground` returns `false` so a local run says plainly that nothing will happen.

- [ ] **Step 7: Run everything and commit**

```bash
npx vitest run && npm run typecheck && npm run lint
/usr/bin/git add lib/bank-statements/pipeline-scheduler.ts lib/bank-statements/pipeline-scheduler.test.ts lib/bank-statements/pipeline-runner.ts lib/bank-statements/pipeline-runner.test.ts app/api/internal
/usr/bin/git commit -m "feat(pipeline): drive one step per invocation off a waitUntil trampoline"
```

---

### Task 8: Kick off from the store, and fix the ops alert's door coverage

**Files:**
- Create: `lib/bank-statements/pipeline-kickoff.ts`
- Create: `lib/bank-statements/pipeline-kickoff.test.ts`
- Modify: `lib/bank-statements/store.ts` (hook `writeBatch`; correct the two-doors header at line 17)
- Modify: `lib/bank-statements/store.test.ts`
- Modify: `app/api/bank-statements/submit-by-token/route.ts` (remove the now-duplicated ops alert)

**Interfaces:**
- Consumes: `PIPELINE_STEP_PATH`, `AUTO_PIPELINE_ENABLED`, `readEnv`, `notifyOpsDocumentsReceived`.
- Produces: `kickOffStatementPipeline(batchId: string): Promise<void>`

- [ ] **Step 1: Write the failing tests**

In `lib/bank-statements/pipeline-kickoff.test.ts`, prove it can never break an upload:

```ts
it.each([
  ["the flag is off", { AUTO_PIPELINE_ENABLED: undefined }],
  ["PIPELINE_TOKEN is unset", { PIPELINE_TOKEN: undefined }],
  ["BASE_URL is unset", { BASE_URL: undefined }],
])("is a silent no-op when %s", async (_label, env) => {
  // Unset ⇒ off, never an error. The OPS_ALERT_NUMBER precedent: local dev and
  // preview have no values and an upload must behave identically there.
  await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

it("swallows a rejected dispatch", async () => {
  // The files are already in the bucket and the row is already inserted when this
  // fires. An alert or trigger failure must never be reported to the subbie as a
  // failed upload.
  fetch.mockRejectedValue(new Error("network"));
  await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();
});

it("swallows a non-2xx dispatch but logs it", async () => {
  fetch.mockResolvedValue({ ok: false, status: 503 });
  await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();
  expect(console.error).toHaveBeenCalled();
});
```

In `lib/bank-statements/store.test.ts`, prove door coverage — the specific bug this shape exists to prevent:

```ts
it.each([
  ["submitStatements", callSessionDoor],
  ["submitStatementsByToken", callTokenDoor],
  ["submitStatementsForVerifiedCase", callCaseDoor],
])("triggers the pipeline and the ops alert from the %s door", async (_l, call) => {
  // notifyOpsDocumentsReceived was called from only TWO of the three doors, so the
  // shipped alert was silent for a signed-in customer uploading from their own
  // dashboard — the main self-serve path. Hooking writeBatch is what stops that
  // recurring, and this test is what proves the hook is where the doors converge.
  await call();

  expect(kickOffStatementPipeline).toHaveBeenCalledTimes(1);
  expect(notifyOpsDocumentsReceived).toHaveBeenCalledTimes(1);
});

it("still reports a successful upload when the trigger throws", async () => {
  kickOffStatementPipeline.mockRejectedValue(new Error("boom"));
  await expect(callTokenDoor()).resolves.toMatchObject({ ok: true });
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npx vitest run lib/bank-statements/pipeline-kickoff.test.ts lib/bank-statements/store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write the kickoff**

`kickOffStatementPipeline(batchId)` reads the flag, `PIPELINE_TOKEN` and `BASE_URL`; any missing ⇒ return. Otherwise `POST` to `${BASE_URL}${PIPELINE_STEP_PATH}` with `{ batchId, hop: 0 }`, `await`ed and fully swallowed.

```ts
/**
 * Start the pipeline for a freshly uploaded batch.
 *
 * AWAITED, NOT FIRE-AND-FORGET, and swallowing everything — the idiom
 * submit-by-token already uses for the ops SMS ("Awaited so the Worker isn't torn
 * down mid-request"). A bare fire-and-forget fetch can be discarded before it is even
 * dispatched. This is cheap to await because the step route answers 202 before doing
 * any work.
 *
 * ⚠️ IT MUST NEVER FAIL AN UPLOAD. By the time this runs, the files are in the bucket
 * and the row is inserted. Every missing ingredient — flag off, no token, no
 * BASE_URL — is a silent no-op, so tests and local dev behave exactly like
 * production-with-automation-off.
 */
```

- [ ] **Step 4: Hook `writeBatch`**

In `lib/bank-statements/store.ts`, immediately before `return { ok: true, id: String(row.id) };` (around line 578):

```ts
    // Both side effects live HERE, at the one point all three doors converge, and not
    // on the routes. Per-route wiring has already produced exactly this bug once:
    // notifyOpsDocumentsReceived was called from the token and CIS doors only, so it
    // was silent for a signed-in customer uploading from their own dashboard — the
    // main self-serve path. Awaited and self-swallowing: the upload has already
    // succeeded and must be reported as such regardless.
    await notifyOpsDocumentsReceived(leadId, "bank");
    await kickOffStatementPipeline(String(row.id));
```

Wrap both in a `try/catch` that logs, since `writeBatch`'s contract is to return a result rather than throw.

- [ ] **Step 5: Remove the now-duplicated alert and correct the stale header**

In `app/api/bank-statements/submit-by-token/route.ts`, delete the `notifyOpsDocumentsReceived` call (around line 118) and its `leadId` re-resolution if nothing else uses it. **Leave the CIS door's call alone** — CIS does not go through `writeBatch`.

Fix `lib/bank-statements/store.ts:17`, which says "there are TWO ownership proofs", to name three: a calculator session, the upload token, and a verified case.

- [ ] **Step 6: Prove it and commit**

Run: `npx vitest run && npm run typecheck && npm run lint`
Expected: all pass. Confirm exactly one `notifyOpsDocumentsReceived` call remains outside `writeBatch` (the CIS door): `rtk proxy grep -rn "notifyOpsDocumentsReceived" app/ lib/`

```bash
/usr/bin/git add lib/bank-statements app/api/bank-statements/submit-by-token/route.ts
/usr/bin/git commit -m "feat(pipeline): trigger parse and categorise from the store, for every upload door"
```

---

### Task 9: Attribute automatic runs to a named system actor

**Files:**
- Modify: `lib/admin/audit.ts` (add `systemActor?: true` to `AuditEntry`; branch in `logAdminAction`)
- Modify: `lib/admin/audit.test.ts` (or create it — check first)
- Modify: `lib/bank-statements/pipeline.ts` (`ParseFileInput` / `CategoriseInput` gain `systemActor?: true`)
- Modify: `lib/bank-statements/pipeline-runner.ts` (pass it, replacing Task 7's placeholder `actor: null`)
- Modify: `lib/ops/notify.ts` (reword the documents-received alert)

**Interfaces:**
- Consumes: `logAdminAction` and `AuditEntry` from `lib/admin/audit.ts`; Tasks 5–7.
- Produces:
  - `SYSTEM_ACTOR_EMAIL = "system:auto-pipeline"`, exported from `lib/admin/audit.ts`
  - `AuditEntry.systemActor?: true`

⚠️ **No `systemActor(): Profile` helper, deliberately.** Minting a fake `Profile` would
put a row in the type system that corresponds to no profile anywhere, and `Profile.id`
is typed `string` so it could not even express the null id the column needs. The flag
on `AuditEntry` keeps `Profile` honest.

- [ ] **Step 1: Decide the actor's shape against `logAdminAction`**

Run: `sed -n '181,215p' lib/admin/audit.ts`

`logAdminAction` writes `actor_id: entry.actor?.id ?? null` and `actor_email: entry.actor?.email ?? null`. `admin_audit_log.actor_id` is a nullable `uuid` with **no FK**, so it must stay `null` for a system run — but `actor_email` must carry the label, because a bare `null` in both already means "identity couldn't be resolved" and would make a system action indistinguishable from a broken one.

`Profile.id` is typed `string`, so `systemActor()` cannot express a null id through that type. Add a narrow overload instead: extend `AuditEntry` with an optional `systemActor?: true` and have `logAdminAction` write `actor_id: null, actor_email: SYSTEM_ACTOR_EMAIL` when it is set. That keeps `Profile` honest — there is no such profile — rather than minting a fake one.

- [ ] **Step 2: Write the failing test**

```ts
it("records an automatic run against the named system actor, not a null one", async () => {
  // A bare null in both columns already means "identity couldn't be resolved", so a
  // system action would be indistinguishable from a broken one on /admin/audit —
  // which reads actor_email as its display fallback.
  await logAdminAction({
    action: "statements_parsed",
    actor: null,
    systemActor: true,
    subjectType: "file",
    subjectId: "bank-statements/x.pdf",
  });

  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({
      actor_id: null,
      actor_email: SYSTEM_ACTOR_EMAIL,
    }),
  );
});

it("still writes a null actor_email when identity genuinely could not be resolved", async () => {
  await logAdminAction({ action: "statements_parsed", actor: null });
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({ actor_id: null, actor_email: null }),
  );
});
```

- [ ] **Step 3: Implement, then thread it through the runner**

Add the field to `AuditEntry` and the branch to `logAdminAction`. Then in `pipeline-runner.ts` replace the Task 7 `actor: null` with the system-actor path, and extend `ParseFileInput` / `CategoriseInput` with `systemActor?: true` passed straight through to `logAdminAction`.

- [ ] **Step 4: Reword the documents-received alert**

It currently reads *"Run parse + categorise so they can be asked their questions"*,
which becomes wrong the moment this ships — the whole point is that nobody has to.

⚠️ **It must stay correct with the flag OFF too**, which is how it ships and how every
environment starts. So the wording cannot simply assert that automation is running.
Pass `AUTO_PIPELINE_ENABLED` in and say which is true:

```ts
  const next = AUTO_PIPELINE_ENABLED
    ? "Parse and categorise are running automatically."
    : "Run parse + categorise so they can be asked their questions.";
```

Test both branches. An alert that tells an operator to stand down while automation is
off would strand exactly the customer this whole build exists to unblock.

- [ ] **Step 5: Run everything and commit**

```bash
npx vitest run && npm run typecheck && npm run lint
/usr/bin/git add lib/ops lib/admin/audit.ts lib/admin/system-actor.ts lib/admin/system-actor.test.ts lib/bank-statements/pipeline-runner.ts
/usr/bin/git commit -m "feat(pipeline): alert ops on a stall and attribute automatic runs to a named actor"
```

---

### Task 10: Documentation, and the PR

Docs are load-bearing in this repo: three of the traps in `CLAUDE.md`'s corrections list are stale-documentation bugs, and this build makes at least four existing statements false.

**Files:**
- Modify: `.claude/rules/document-intake.md`
- Modify: `CLAUDE.md` (the Document Intake pipeline table)
- Modify: `docs/superpowers/specs/2026-09-03-auto-parse-categorise-trigger-design.md` (record the two deviations)
- Modify: `wrangler.jsonc` — **do not set the flag on**; only note the two new vars if the file documents vars inline. Enabling is a separate, deliberate step.

- [ ] **Step 1: Correct every statement this build falsifies**

1. `.claude/rules/document-intake.md`: "**TWO doors, one store**" → three, naming the dashboard door.
2. Same file: the "no lock (two tabs can both pass the guard before either writes a row)" note — the lease now serialises them. Say what still is not built: no automatic retry.
3. `CLAUDE.md`'s pipeline table: parse and categorise are no longer "admin-triggered only — nothing fires on its own". They fire on upload behind `AUTO_PIPELINE_ENABLED`, which is **off in code and off in both environments** until someone sets it.
4. `lib/ops/notify.ts`'s header, which says the auto-trigger "is parked in Someday" and names the task id. It shipped.

- [ ] **Step 2: Record the two plan deviations in the spec**

Add a short section: no `chain` step (the chain route is read-only and `assessBatchForGrouping` runs in process, so the per-batch cap is `+3` not `+4`), and the step route derives the step server-side from `{ batchId, hop }` so a forged request cannot select which document to re-transmit.

- [ ] **Step 3: Run the full pre-PR gate**

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run preview
```

⚠️ **`npm run preview` is not optional here.** It is the only local check that runs the worker on the Cloudflare runtime, and `waitUntil` is the one thing no unit test can prove. If the worker bundle fails, the trampoline does not exist in production.

⚠️ If `npm ci` was needed, run it as `<node-24-path> <npm-cli-path> ci` — npm's shebang resolves `node` from `PATH`, so with Node 25 active it can report exit 0 while installing nothing.

⚠️ E2E is a required CI check but is **not** in the repo's pre-PR list. Run it on a free port from inside the project: `reuseExistingServer` is true outside CI, so it will otherwise adopt whatever holds `:3000` — including another project's dev server.

- [ ] **Step 4: Commit and open the PR**

```bash
/usr/bin/git add -A
/usr/bin/git commit -m "docs(pipeline): correct the intake docs for the automatic trigger"
/usr/bin/git push -u origin feature/auto-parse-categorise-trigger
```

PR into `develop`. The title **is** the squashed commit message, so it must be a Conventional Commit:

`feat(pipeline): parse and categorise a customer's statements without an operator click`

The body must state plainly that **`AUTO_PIPELINE_ENABLED` is off everywhere**, that enabling staging is the next separate step, and that the first real parse in production is still the first proof the `ANTHROPIC_API_KEY` works — quibo-live has run zero parses, and what is proven today is length, not validity.

---

## Enablement, after the PR merges

Not part of the plan's tasks; it is a decision, not a build.

1. Set `AUTO_PIPELINE_ENABLED="true"` in `wrangler.jsonc`'s **preview** env only, and `PIPELINE_TOKEN` via `wrangler secret put --env preview` **in a real terminal**.
2. Upload a **TWO-FILE** specimen batch on staging (`scripts/gen-statements.mjs` — they reconcile exactly; AI-generated ones land `unreconciled` with no visible error). Watch `bank_statement_pipeline_steps` fill, then `parsed_statements`, then `categorise_proposals`. **Two files, never one** — a one-file batch's chain terminates at hop 1 whether or not `waitUntil` survives, so it cannot tell a healthy pipeline from a dropped one. **A two-file batch that stops at exactly one parsed file with no ops alert is a dropped `waitUntil` and nothing else** — do not go on to production. The design doc's §10 "Enablement" subsection states the full pass/fail.
3. Confirm the audit trail shows the system actor, and that `/dashboard/questions` reaches `answer_questions` with no admin click.
4. Only then consider production, and re-probe the key's environment separately — `npm run probe:anthropic-key` proves length per environment and a staging pass transfers nothing.
