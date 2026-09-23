# Per-line dispositions and the ledger: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make one payment inside a merchant group individually correctable, by moving the unit of claim truth from the group-keyed answer to a per-transaction disposition row, and giving the customer a ledger to edit it in.

**Architecture:** A new append-only `transaction_dispositions` table holds one row per transaction the customer has decided about. `categorize_proposals` keeps holding what the AI thinks, per group, and never writes a disposition. Display resolves as `disposition ?? group proposal`; a **return** resolves as `disposition only`, which makes "only a line with a disposition row reaches a return" a structural invariant rather than a derivation. Answering a whole group becomes an atomic bulk write of N rows, so the fast path is unchanged for the customer while every line stays independently addressable.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Supabase (service-role only, RLS on with no policies), Tailwind v4 CSS-first, shadcn/ui `base-nova` on Base UI.

**Spec:** `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md` (§3 is the whole of Phase A; §6.2 is Phase B)

**Scope:** This plan implements **stage 1 only** of the spec's §10. Stages 2 to 5 (the parsing destination, the sweep and interview split, page 1 consolidation, the confirm redesign and the SMS code at authorise) each need their own plan and each depends on the model this one establishes.

## Global Constraints

- **Prose is British English; identifiers are American English.** `normalizeAmount`, `categorizeGroups`, table name `transaction_dispositions`. Enforced by `npm run check:american-identifiers`, which reads declarations, import paths, Supabase table references and filenames.
- **No em dashes (`—`) in strings or JSX prose** under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. Enforced by `npm run check:no-em-dash`. Comments and `describe()` titles keep theirs. The en dash (`–`) is untouched and is correct in a date range.
- **Money is `Pence`** from `lib/statement-parse/money`. Never a float, never a `number` where `Pence` is available. Format with `formatPence`.
- **Every table has RLS on with no policies.** All reads go through the service-role client. Do not write an RLS policy; it would be inert and would look exactly like a control that is not there.
- **Owner columns carry no foreign key**, deliberately: history must not be nulled from under us by a delete elsewhere, and a cascade into an append-only table with a `BEFORE DELETE` trigger makes the parent row undeletable. See `supabase/migrations/20260911090000_lead_scoped_answer_artefacts.sql`.
- **`profile_id` is nullable and never backfilled.** NULL means "asserted by the holder of the upload token minted for `lead_id`".
- **Pre-PR gauntlet:** `npm test`, `npm run typecheck`, `npm run build`, `npm run check:american-identifiers`, `npm run check:no-em-dash`. The last two are standalone CI steps and are **not** in CLAUDE.md's own before-a-PR list.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Branch off `develop`, PR into `develop`, squash-merge.
- **Node ≥22**, pinned to 24.15.0 in `.nvmrc`. A worktree needs `npm ci` before `next build` will run.
- **Vitest terminal summary hides suite crashes.** A green-looking run can hide a suite that never executed. Assert `numFailedTestSuites` via `--reporter=json` before claiming a full-suite pass.

---

# Phase A: the line model

Phase A ships **invisibly**. At the end of it the table exists, dispositions are written alongside the existing group answers, resolution reads them, and customer-facing behaviour is byte-identical. That is deliberate: it de-risks every later task, and it means a regression in Phase A is caught by the existing golden-master tests rather than by a customer.

---

### Task 1: A line identity that survives a re-parse and separates duplicates

`lib/expense-form/scope.ts` already defines line identity for **scope digests**, and it is correct for that job and insufficient for this one. `lineKeys` feeds `scopeDigest`, which hashes a sorted **set**, so two genuinely identical payments collapsing to one key is harmless there. For a disposition it is not: two identical payments would share one row and could never be categorised differently.

⛔ **Do not add `sourceFileIndex`.** `lib/expense-categorize/types.ts` documents it as neither stable nor stored, and `scope.ts` records the consequence: keying on it makes the same statement re-parsed in a different file order produce a different identity for no reason.

⛔ **Do not change `lineKeys`.** It has a live caller (`scopeStillCovers`) whose stored digests are already in the database. Changing it silently invalidates every stored scope and re-asks every answered question.

**Files:**
- Modify: `lib/expense-form/scope.ts`
- Test: `lib/expense-form/scope.test.ts`

**Interfaces:**
- Consumes: `CandidateLine` from `lib/expense-categorize/types`
- Produces: `dispositionKeys(lines: readonly CandidateLine[]): readonly string[]`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/expense-form/scope.test.ts — add to the existing file
import { dispositionKeys, lineKeys } from "./scope";
import type { CandidateLine } from "@/lib/expense-categorize/types";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
): CandidateLine => ({ date, description, moneyOutPence } as CandidateLine);

describe("dispositionKeys", () => {
  it("reproduces the same keys for the same lines, so a re-parse keeps its dispositions", () => {
    const lines = [line("2025-04-12", "SCREWFIX 402", 4820)];
    expect(dispositionKeys(lines)).toEqual(dispositionKeys([...lines]));
  });

  it("gives two IDENTICAL lines distinct keys, so each can be categorised separately", () => {
    const keys = dispositionKeys([
      line("2025-04-12", "SCREWFIX 402", 4820),
      line("2025-04-12", "SCREWFIX 402", 4820),
    ]);
    expect(keys[0]).not.toEqual(keys[1]);
    expect(new Set(keys).size).toBe(2);
  });

  it("does not depend on sourceFileIndex, which is neither stable nor stored", () => {
    const a = { ...line("2025-04-12", "SCREWFIX 402", 4820), sourceFileIndex: 0 };
    const b = { ...line("2025-04-12", "SCREWFIX 402", 4820), sourceFileIndex: 3 };
    expect(dispositionKeys([a])).toEqual(dispositionKeys([b]));
  });

  it("gives a line the same ordinal regardless of what surrounds it", () => {
    const dup = line("2025-04-12", "SCREWFIX 402", 4820);
    const other = line("2025-05-01", "SHELL", 6200);
    expect(dispositionKeys([dup, other, dup])[2]).toEqual(
      dispositionKeys([dup, dup])[1],
    );
  });

  it("leaves lineKeys untouched, so stored scope digests stay valid", () => {
    const dup = line("2025-04-12", "SCREWFIX 402", 4820);
    expect(lineKeys([dup, dup])).toEqual([
      JSON.stringify(["2025-04-12", "SCREWFIX 402", 4820]),
      JSON.stringify(["2025-04-12", "SCREWFIX 402", 4820]),
    ]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/expense-form/scope.test.ts`
Expected: FAIL with `dispositionKeys is not a function` (the `lineKeys` test passes already, which is the point: it pins existing behaviour before anything moves).

- [ ] **Step 3: Write the implementation**

```ts
// lib/expense-form/scope.ts — append, leaving lineKeys exactly as it is

/**
 * One stable key per line, for a DISPOSITION rather than a scope digest.
 *
 * ⚠️ WHY THIS IS NOT `lineKeys`, AND WHY `lineKeys` MUST NOT SIMPLY GROW AN
 * ORDINAL. The two answer different questions and only one of them can tolerate
 * a collision. `lineKeys` feeds `scopeDigest`, which SORTS and hashes the whole
 * array, so two identical payments collapsing to one key changes nothing about
 * the digest. A disposition is keyed per row: the same collision would give two
 * genuinely separate payments one shared decision, and the customer could never
 * categorise them differently — the exact defect this whole change exists to fix.
 *
 * ⛔ `lineKeys` ALSO HAS STORED CONSUMERS. Its output is already hashed into
 * `live_question_answers.scope_digest` rows in production. Changing it would not
 * fail a test; it would silently invalidate every stored scope and re-ask every
 * answered question, which reads as the staleness feature working.
 *
 * ⛔ `sourceFileIndex` IS DELIBERATELY EXCLUDED, exactly as in `lineKeys`. Its own
 * docblock (lib/expense-categorize/types.ts) says it is neither stable nor stored,
 * so keying on it would make the same statement re-parsed in a different file
 * order produce different identities and orphan every disposition on it.
 *
 * The ordinal is the 0-based position among OTHERWISE IDENTICAL lines, counted
 * within the array passed in — which is always one group's lines. Group rather
 * than batch, because a group is what resolution reads and what a re-parse
 * reproduces; a batch-wide ordinal would shift every key in a group whenever an
 * unrelated earlier group gained a duplicate.
 */
export function dispositionKeys(
  lines: readonly CandidateLine[],
): readonly string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = JSON.stringify([
      line.date,
      line.description,
      line.moneyOutPence,
    ]);
    const ordinal = seen.get(base) ?? 0;
    seen.set(base, ordinal + 1);
    // `JSON.stringify` of the four-field tuple for the same reason `lineKeys`
    // uses it: a printable separator could appear inside a free-text narrative
    // and shift a field boundary. Quoting keeps the boundary unambiguous.
    return JSON.stringify([
      line.date,
      line.description,
      line.moneyOutPence,
      ordinal,
    ]);
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/expense-form/scope.test.ts`
Expected: PASS, all five.

- [ ] **Step 5: Commit**

```bash
git add lib/expense-form/scope.ts lib/expense-form/scope.test.ts
git commit -m "feat(dispositions): give each line an identity that separates duplicates"
```

---

### Task 2: The `transaction_dispositions` table

**Files:**
- Create: `supabase/migrations/20260917120000_transaction_dispositions.sql`

**Interfaces:**
- Produces: table `public.transaction_dispositions`, trigger `tg_transaction_dispositions_append_only`, index `transaction_dispositions_lead_line_idx`

No test step: a migration has no unit test in this repo, and its behaviour is exercised through the store in Task 3. It is committed with Task 3's stub so the pair lands together.

- [ ] **Step 1: Write the migration**

```sql
-- One row per transaction the CUSTOMER has decided about, replacing the
-- group-keyed answer as the unit of claim truth.
--
-- WHY. The merchant group has been both the classification unit and the answer
-- unit, so one answer disposed of every payment in it. `GroupLines` let a subbie
-- expand a group and LOOK at its ten payments (Aaron's condition, 7 Aug 2026)
-- while being documented as "presentational only, it computes nothing and
-- decides nothing" — so the screen showed the mistake and denied the fix.
--
-- ⛔ THE AI NEVER WRITES HERE. `categorize_proposals` keeps holding what the
-- classifier thinks, per group, and keeps emitting `Proposal`. Display resolves
-- as `disposition ?? group proposal`; a RETURN resolves as `disposition only`.
-- That makes the product's central compliance invariant structural rather than
-- derived:
--
--     only a line with a row in this table reaches a return.
--
-- A stored `decided_by = 'ai'` would be a row that must never reach a return
-- sitting in the table whose entire meaning is "this reaches a return". There
-- is deliberately no such value.
--
-- Full reasoning in
-- docs/superpowers/specs/2026-09-16-document-review-redesign-design.md §3.

create table if not exists public.transaction_dispositions (
  id uuid primary key default gen_random_uuid(),

  -- ⚠️ NO FOREIGN KEY, matching every other owner column in this family
  -- (vehicles.lead_id, expense_method_locks.lead_id,
  -- live_question_answers.lead_id — see 20260911090000). Two reasons, either
  -- sufficient: history must not be nulled from under us by a delete
  -- elsewhere, and `on delete cascade` into a table carrying a BEFORE DELETE
  -- trigger that raises would make every such lead undeletable, surfacing far
  -- away in whatever finally implements erasure.
  lead_id uuid not null,

  -- WHO decided this. NULL means the holder of the upload token minted for
  -- `lead_id`, with no verified session behind it — the honest reading of what
  -- a token proves. NEVER BACKFILLED: this table is append-only, and stamping a
  -- profile onto a row decided before that identity was proved would be
  -- manufacturing attribution after the fact.
  profile_id uuid null,

  -- The statement batch the line was parsed from. Scopes a re-parse.
  batch_id uuid not null,

  -- `dispositionKeys` (lib/expense-form/scope.ts). Stable across a re-parse and
  -- distinct for two otherwise identical payments in one group.
  line_key text not null,

  -- The group the line belonged to when decided. Denormalised so a bulk write
  -- and a "show me this group" read need no join back through the parse.
  merchant_key text not null,

  -- An ExpenseCategoryId, or NULL for "not for the business". NULL is a
  -- DECISION here, not an absence: absence is the lack of a row.
  category text null,

  -- 0..100. The share of this line that was for work.
  work_use_percent integer not null default 100
    constraint transaction_dispositions_work_use_range
    check (work_use_percent between 0 and 100),

  -- Why it is not claimed, when it is not. Mirrors ExclusionReason.
  exclusion_reason text null,

  -- Which GESTURE produced the row: 'bulk' for a whole-group answer, 'line' for
  -- a single edit in the ledger. The ledger renders three provenance states and
  -- the third — "we suggested" — is the ABSENCE of a row, resolved back to the
  -- proposal. See the note above on why there is no 'ai'.
  decided_by text not null
    constraint transaction_dispositions_decided_by
    check (decided_by in ('bulk', 'line')),

  rule_version text not null,
  decided_at timestamptz not null default now(),

  -- Tie-break for two rows written in the same transaction (a bulk write of a
  -- whole group shares one `decided_at`). Latest-wins reads order by
  -- `decided_at desc, seq desc`, matching live_question_answers.
  seq bigserial not null
);

-- The only read shape: this lead's current decision per line, newest first.
create index if not exists transaction_dispositions_lead_line_idx
  on public.transaction_dispositions (lead_id, line_key, decided_at desc, seq desc);

-- The bulk read shape: everything for one group, for the ledger's group filter.
create index if not exists transaction_dispositions_lead_merchant_idx
  on public.transaction_dispositions (lead_id, merchant_key);

-- ⚠️ APPEND-ONLY, same as live_question_answers and expense_method_locks. A
-- customer changing their mind about a claim is history worth keeping: it is
-- what lets us show what was claimed and when it changed. Correcting a line
-- INSERTS; nothing is ever rewritten.
create or replace function public.tg_transaction_dispositions_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'transaction_dispositions is append-only';
end;
$$;

drop trigger if exists tg_transaction_dispositions_append_only
  on public.transaction_dispositions;
create trigger tg_transaction_dispositions_append_only
  before update or delete on public.transaction_dispositions
  for each statement
  execute function public.tg_transaction_dispositions_append_only();

-- RLS on with no policies: every read goes through the service-role client,
-- which bypasses RLS. A policy here would be inert and would look exactly like
-- a control that is not there.
alter table public.transaction_dispositions enable row level security;

comment on table public.transaction_dispositions is
  'One row per transaction the customer has decided about. Only a line with a row here reaches a return. The AI never writes here — it writes categorize_proposals.';
comment on column public.transaction_dispositions.profile_id is
  'The verified profile that decided this, or NULL when decided by the holder of the upload token for lead_id. Never backfilled — the table is append-only.';
comment on column public.transaction_dispositions.category is
  'ExpenseCategoryId, or NULL meaning the customer said it is not for the business. NULL is a decision; an absent ROW is the absence of one.';
comment on column public.transaction_dispositions.decided_by is
  'Which gesture wrote it: bulk (a whole-group answer) or line (a single ledger edit). There is deliberately no ai value.';
```

- [ ] **Step 2: Apply it to the TEST project and confirm the shape**

⚠️ Point the `supabase` MCP server (project `jrfyfzmvrepjnlefimwm`, quibo-test) at it, **never** `supabase-live`. Then confirm the append-only trigger actually bites:

```sql
insert into public.transaction_dispositions
  (lead_id, batch_id, line_key, merchant_key, category, decided_by, rule_version)
values (gen_random_uuid(), gen_random_uuid(), 'k', 'm', 'tools_and_equipment', 'line', '3.3');

update public.transaction_dispositions set category = 'other';
-- Expected: ERROR: transaction_dispositions is append-only
```

⚠️ Applying a migration to shared quibo-test before the branch merges causes develop's "Apply database migrations" step to fail on orphan history rows. If this branch sits open for long, expect that and repair by deleting the orphan history rows.

- [ ] **Step 3: Commit (with Task 3)**

This migration commits together with Task 3's store, since neither is exercisable alone.

---

### Task 3: `DispositionStore`

Follows the established shape exactly: an interface, an in-memory stub, a Supabase implementation, and a `getDispositionStore()` factory that picks between them on configuration.

⚠️ **`null` means the read failed and is not the same as empty.** `LiveQuestionStore.listAnswerScopes` carries a long comment about why: it once logged and returned an empty map, which downstream read as "no scope information about any answer" and silently reopened a defect on the screen whose figure gets authorised. Repeat that discipline here: an empty map is a legitimate answer ("this lead has decided nothing"), a failed read is not, and they must not share a value.

**Files:**
- Create: `lib/dispositions/store.ts`
- Test: `lib/dispositions/store.test.ts`

**Interfaces:**
- Consumes: `ExpenseCategoryId` from `@/config/expense-categories`, `ExclusionReason` from `@/lib/expense-form/exclusion-reason`
- Produces:
  - `interface Disposition { lineKey: string; merchantKey: string; category: ExpenseCategoryId | null; workUsePercent: number; exclusionReason: ExclusionReason | null; decidedBy: "bulk" | "line"; decidedAt: string }`
  - `interface SaveDispositionInput { leadId: string; profileId: string | null; batchId: string; lineKey: string; merchantKey: string; category: ExpenseCategoryId | null; workUsePercent: number; exclusionReason: ExclusionReason | null; decidedBy: "bulk" | "line"; ruleVersion: string }`
  - `interface DispositionStore { listDispositions(leadId: string): Promise<ReadonlyMap<string, Disposition> | null>; saveDispositions(inputs: readonly SaveDispositionInput[]): Promise<boolean> }`
  - `getDispositionStore(): DispositionStore`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/dispositions/store.test.ts
import { describe, expect, it } from "vitest";
import { InMemoryDispositionStore } from "./store";
import type { SaveDispositionInput } from "./store";

const LEAD = "11111111-1111-1111-1111-111111111111";

const input = (over: Partial<SaveDispositionInput> = {}): SaveDispositionInput => ({
  leadId: LEAD,
  profileId: null,
  batchId: "22222222-2222-2222-2222-222222222222",
  lineKey: "k1",
  merchantKey: "screwfix",
  category: "tools_and_equipment",
  workUsePercent: 100,
  exclusionReason: null,
  decidedBy: "bulk",
  ruleVersion: "3.3",
  ...over,
});

describe("InMemoryDispositionStore", () => {
  it("returns an EMPTY map for a lead that has decided nothing, never null", async () => {
    const store = new InMemoryDispositionStore();
    const got = await store.listDispositions(LEAD);
    expect(got).not.toBeNull();
    expect(got?.size).toBe(0);
  });

  it("keys the current decision by line, so the ledger can resolve one line", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input()]);
    const got = await store.listDispositions(LEAD);
    expect(got?.get("k1")?.category).toBe("tools_and_equipment");
  });

  it("lets a LATER single-line edit beat an earlier bulk answer", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input({ decidedBy: "bulk" })]);
    await store.saveDispositions([
      input({ decidedBy: "line", category: null, exclusionReason: "declined" }),
    ]);
    const got = await store.listDispositions(LEAD);
    expect(got?.get("k1")?.category).toBeNull();
    expect(got?.get("k1")?.decidedBy).toBe("line");
  });

  it("does not let one lead read another's decisions", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input()]);
    const other = await store.listDispositions("99999999-9999-9999-9999-999999999999");
    expect(other?.size).toBe(0);
  });

  it("writes a whole group atomically, so a half-landed bulk answer is impossible", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([
      input({ lineKey: "k1" }),
      input({ lineKey: "k2" }),
      input({ lineKey: "k3" }),
    ]);
    const got = await store.listDispositions(LEAD);
    expect([...(got?.keys() ?? [])].sort()).toEqual(["k1", "k2", "k3"]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/dispositions/store.test.ts`
Expected: FAIL, cannot resolve `./store`.

- [ ] **Step 3: Write the implementation**

Write `lib/dispositions/store.ts` containing:

- `Disposition`, `SaveDispositionInput`, `DispositionStore` exactly as given in **Interfaces** above.
- `InMemoryDispositionStore`: holds `SaveDispositionInput[]` in insertion order; `listDispositions` walks it **newest-first** and keeps the **first sighting** per `lineKey` for the matching `leadId`, returning a `Map`. Never returns `null`, since an in-memory read cannot fail.
- `SupabaseDispositionStore`: `listDispositions` selects `line_key, merchant_key, category, work_use_percent, exclusion_reason, decided_by, decided_at` where `lead_id = leadId`, ordered `decided_at desc, seq desc`, and reduces first-sighting-per-`line_key`. **On a query error it logs and returns `null`.** `saveDispositions` inserts all rows in **one** `insert` call and returns `false` on error.
- `getDispositionStore()`: returns the Supabase implementation when configured, the in-memory stub otherwise, mirroring `getLiveQuestionStore()`.

Copy the doc-comment discipline from `lib/live-questions/store.ts`, and carry this warning verbatim onto `listDispositions`:

```ts
/**
 * This lead's CURRENT decision per line, keyed by `lineKey`. Latest wins.
 *
 * ⚠️ `null` MEANS THE READ FAILED, and every caller must refuse rather than
 * carry on. An empty map is a legitimate answer ("this lead has decided
 * nothing"); a failed read is not, and the two must not share a value. The
 * identical mistake on `listAnswerScopes` let a Supabase blip silently reopen
 * a defect on the very screen whose figure gets authorised.
 *
 * Ordering is `decided_at desc, seq desc`, matching live_question_answers. A
 * bulk write of a whole group shares one `decided_at`, so `seq` is what breaks
 * the tie and it is not optional.
 */
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/dispositions/store.test.ts`
Expected: PASS, all five.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260917120000_transaction_dispositions.sql lib/dispositions/store.ts lib/dispositions/store.test.ts
git commit -m "feat(dispositions): store one decision per transaction, append-only"
```

---

### Task 4: Resolve a group's lines against its proposal

The pure function the ledger renders and the claim builder consumes. **No I/O.**

**Files:**
- Create: `lib/dispositions/resolve.ts`
- Test: `lib/dispositions/resolve.test.ts`

**Interfaces:**
- Consumes: `MerchantGroup`, `Proposal` from `@/lib/expense-categorize/types`; `Disposition` from `./store`; `dispositionKeys` from `@/lib/expense-form/scope`
- Produces:
  - `type LineSource = "suggested" | "bulk" | "line"`
  - `interface ResolvedLine { lineKey: string; line: CandidateLine; category: ExpenseCategoryId | null; workUsePercent: number; source: LineSource; decided: boolean }`
  - `resolveGroupLines(group: MerchantGroup, proposal: Proposal, dispositions: ReadonlyMap<string, Disposition>): readonly ResolvedLine[]`

- [ ] **Step 1: Write the failing tests**

⛔ **Do NOT reuse `lib/expense-form/specimen-fixture.ts` here.** `specimenProposals()` builds every group with `lines: []`, because the specimen was adapted from Rich's group totals and never carried per-transaction detail. It is the right fixture for the golden master and the wrong one for anything line-level: every test below would pass vacuously over an empty array. Build a local fixture with real lines.

```ts
// lib/dispositions/resolve.test.ts
import { describe, expect, it } from "vitest";
import { resolveGroupLines } from "./resolve";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { CandidateLine, MerchantGroup } from "@/lib/expense-categorize/types";
import type { Disposition } from "./store";

const line = (date: string, description: string, moneyOutPence: number) =>
  ({ date, description, moneyOutPence }) as CandidateLine;

/** Three Screwfix payments, the middle one of which the subbie will correct. */
const group = (lines: readonly CandidateLine[]): MerchantGroup => ({
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX 402",
  lines,
  totalPence: lines.reduce((t, l) => t + l.moneyOutPence, 0),
});

const proposalFor = (g: MerchantGroup): Proposal =>
  asProposal({
    group: g,
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Builders' merchant.",
    },
  });

const disposition = (over: Partial<Disposition> = {}): Disposition => ({
  lineKey: "unset",
  merchantKey: "screwfix",
  category: "other",
  workUsePercent: 100,
  exclusionReason: null,
  decidedBy: "line",
  decidedAt: "2026-09-16T00:00:00.000Z",
  ...over,
});

const THREE = [
  line("2025-04-12", "SCREWFIX 402", 4820),
  line("2025-05-19", "SCREWFIX 402", 1200),
  line("2025-06-02", "SCREWFIX 402", 31000),
];

describe("resolveGroupLines", () => {
  it("falls back to the proposal for a line with no disposition, marked as ours not theirs", () => {
    const g = group(THREE);
    const got = resolveGroupLines(g, proposalFor(g), new Map());
    expect(got).toHaveLength(3);
    for (const r of got) {
      expect(r.category).toBe("materials");
      expect(r.source).toBe("suggested");
      expect(r.decided).toBe(false);
    }
  });

  it("uses the disposition where one exists", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[1], disposition({ lineKey: keys[1], category: "other" })]]),
    );
    expect(got[1].category).toBe("other");
    expect(got[1].source).toBe("line");
    expect(got[1].decided).toBe(true);
  });

  it("leaves the other lines in a group alone when ONE is corrected", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[1], disposition({ lineKey: keys[1], category: "other" })]]),
    );
    expect(got[0].source).toBe("suggested");
    expect(got[0].category).toBe("materials");
    expect(got[2].source).toBe("suggested");
    expect(got[2].category).toBe("materials");
  });

  it("carries a NULL category through as a decision, not as an absence", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[0], disposition({ lineKey: keys[0], category: null })]]),
    );
    expect(got[0].category).toBeNull();
    expect(got[0].decided).toBe(true);
  });

  it("gives two identical payments independent resolutions", () => {
    const dup = line("2025-04-12", "SCREWFIX 402", 4820);
    const g = group([dup, dup]);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[1], disposition({ lineKey: keys[1], category: null })]]),
    );
    expect(got[0].decided).toBe(false);
    expect(got[1].decided).toBe(true);
  });

  it("resolves an UNPLACEABLE proposal to null and undecided, not to excluded", () => {
    const g = group(THREE);
    const unplaceable = asProposal({
      group: g,
      outcome: { kind: "unplaceable", reason: "We can't tell what this is." },
    });
    const got = resolveGroupLines(g, unplaceable, new Map());
    expect(got[0].category).toBeNull();
    expect(got[0].decided).toBe(false);
  });
});
```

⚠️ The last one pins the distinction the whole model rests on: "we cannot say and nor have you" is **outstanding**, not **excluded**. Both render a null category, and only `decided` tells them apart.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/dispositions/resolve.test.ts`
Expected: FAIL, cannot resolve `./resolve`.

- [ ] **Step 3: Write the implementation**

```ts
// lib/dispositions/resolve.ts

/**
 * What each line in a group currently says, and on whose authority.
 *
 * ⚠️ THREE SOURCES, TWO OF WHICH ARE STORED. "suggested" is the case where
 * there is NO disposition row and the display falls back to the group's
 * proposal. Do not read it as a stored value and do not add an 'ai' row to make
 * the three symmetrical: a row exists if and only if the customer decided, and
 * that is what makes "only a line with a row reaches a return" structural.
 *
 * `decided` is the field a claim builder reads. `source` is the field the
 * ledger renders. They are not the same question: `decided` is false for
 * exactly the "suggested" lines, but a caller asking "does this reach a return"
 * should not have to know which string values mean yes.
 */
export function resolveGroupLines(
  group: MerchantGroup,
  proposal: Proposal,
  dispositions: ReadonlyMap<string, Disposition>,
): readonly ResolvedLine[] {
  const keys = dispositionKeys(group.lines);
  // The proposed category, or null when the classifier declined (`unplaceable`)
  // or called it personal. A declined proposal resolves to null and `decided`
  // false, which is "we cannot say and nor have you" — outstanding, not excluded.
  const proposed =
    proposal.outcome.kind === "proposed" ? proposal.outcome.category : null;

  return group.lines.map((line, i) => {
    const lineKey = keys[i];
    const stored = dispositions.get(lineKey);
    if (!stored) {
      return {
        lineKey,
        line,
        category: proposed,
        workUsePercent: 100,
        source: "suggested" as const,
        decided: false,
      };
    }
    return {
      lineKey,
      line,
      category: stored.category,
      workUsePercent: stored.workUsePercent,
      source: stored.decidedBy,
      decided: true,
    };
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/dispositions/resolve.test.ts`
Expected: PASS, all five.

- [ ] **Step 5: Commit**

```bash
git add lib/dispositions/resolve.ts lib/dispositions/resolve.test.ts
git commit -m "feat(dispositions): resolve a group's lines against its proposal"
```

---

### Task 5: Turn resolved lines into claims, splitting a divided group

`ConfirmedClaim` already tolerates a `claimablePence` that differs from the group total, with a required `basis` explaining why. A group whose lines now disagree produces **several** claims, one per `(category, workUsePercent)` cluster, each over its own subset of lines.

⚠️ **`ConfirmedClaim.basis` is required, not optional, for a compliance reason** documented on the type: an optional field lets a call site mint a reduced claim with no explanation behind it, on the one screen whose job is making the figure checkable. A split claim's basis must say so.

**Files:**
- Create: `lib/dispositions/claims.ts`
- Create: `lib/dispositions/test-fixtures.ts` (extract `line`, `group`, `proposalFor`, `disposition`, `THREE` from Task 4's test file so both suites build identical shapes)
- Modify: `lib/dispositions/resolve.test.ts` (import from the extracted fixtures)
- Test: `lib/dispositions/claims.test.ts`

**Interfaces:**
- Consumes: `ResolvedLine` from `./resolve`; `ConfirmedClaim`, `ClaimBasis`, `asConfirmed` from `@/lib/live-questions/types`; `afterPrivateUse` from `@/lib/live-questions/apply`
- Produces: `claimsFromResolvedLines(group: MerchantGroup, proposal: Proposal, answer: Answer, lines: readonly ResolvedLine[]): readonly ConfirmedClaim[]`

- [ ] **Step 1: Write the failing tests**

Reuse the `line` / `group` / `proposalFor` / `disposition` helpers from Task 4's test file by extracting them to `lib/dispositions/test-fixtures.ts` as part of this task, so both suites build the same shapes.

```ts
// lib/dispositions/claims.test.ts
import { describe, expect, it } from "vitest";
import { claimsFromResolvedLines } from "./claims";
import { resolveGroupLines } from "./resolve";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { disposition, group, proposalFor, THREE } from "./test-fixtures";
import type { Answer } from "@/lib/live-questions/types";

// 4820 + 1200 + 31000 = 37020
const ACCEPTED: Answer = {
  questionId: "confirm_batch:screwfix",
  kind: "confirm_batch",
  accepted: true,
  category: "materials",
};

const resolved = (g: ReturnType<typeof group>, map: Map<string, ReturnType<typeof disposition>>) =>
  resolveGroupLines(g, proposalFor(g), map);

/** Every line decided as materials at 100%, which is what a bulk "yes, all of it" writes. */
const allMaterials = (g: ReturnType<typeof group>) =>
  new Map(
    dispositionKeys(g.lines).map((k) => [
      k,
      disposition({ lineKey: k, category: "materials", decidedBy: "bulk" }),
    ]),
  );

describe("claimsFromResolvedLines", () => {
  it("produces ONE claim for a group whose lines all agree", () => {
    const g = group(THREE);
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, allMaterials(g)));
    expect(claims).toHaveLength(1);
    expect(claims[0].category).toBe("materials");
    expect(claims[0].claimablePence).toBe(37020);
  });

  it("produces NO claim from a line with no disposition, since undecided never reaches a return", () => {
    const g = group(THREE);
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, new Map()));
    expect(claims).toHaveLength(0);
  });

  it("splits a group into one claim per (category, work share) cluster", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: "other" }));
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, map));
    expect(claims).toHaveLength(2);
    expect(claims.map((c) => c.category).sort()).toEqual(["materials", "other"]);
  });

  it("sums each cluster from ITS OWN lines, never from group.totalPence", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: "other" }));
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, map));
    const materials = claims.find((c) => c.category === "materials");
    const other = claims.find((c) => c.category === "other");
    expect(materials?.claimablePence).toBe(6020); // 4820 + 1200, NOT 37020
    expect(other?.claimablePence).toBe(31000);
    expect(
      (materials?.claimablePence ?? 0) + (other?.claimablePence ?? 0),
    ).toBe(g.totalPence);
  });

  it("omits a NULL-category cluster from the claims entirely", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: null }));
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, map));
    expect(claims).toHaveLength(1);
    expect(claims[0].claimablePence).toBe(6020);
  });

  it("reduces a partial-work cluster with the same arithmetic the card shows", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "materials", workUsePercent: 50 }),
    );
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, map));
    // Two clusters: materials@100 (6020) and materials@50 (31000 -> 15500).
    expect(claims).toHaveLength(2);
    expect(claims.map((c) => c.claimablePence).sort((a, b) => a - b)).toEqual([6020, 15500]);
  });

  it("gives a reduced cluster a non-null basis, since a reduced claim must explain itself", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "materials", workUsePercent: 50 }),
    );
    const claims = claimsFromResolvedLines(g, proposalFor(g), ACCEPTED, resolved(g, map));
    const reduced = claims.find((c) => c.claimablePence === 15500);
    expect(reduced?.basis).not.toBeNull();
    expect(reduced?.basis?.grossPence).toBe(31000); // the CLUSTER's gross, not the group's
    expect(reduced?.basis?.privateUsePercent).toBe(50);
  });
});
```

⚠️ The "sums each cluster from ITS OWN lines" test catches the likeliest bug in this task: reaching for `group.totalPence` out of habit over-claims every split group while every individual figure on screen stays real. Its final assertion, that the clusters sum back to the group total, is what stops the opposite error too.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/dispositions/claims.test.ts`
Expected: FAIL, cannot resolve `./claims`.

- [ ] **Step 3: Implement**

Cluster the `decided` lines by `(category, workUsePercent)`, drop clusters whose `category` is `null`, and for each remaining cluster sum **that cluster's** `moneyOutPence`, apply `afterPrivateUse(sum, 100 - workUsePercent)`, and emit a `ConfirmedClaim` with `proposal: asConfirmed(proposal, answer)`, the cluster's `category`, and a `basis` whose `grossPence` is the **cluster's** gross, `declaredSpentPence: null`, and `privateUsePercent: 100 - workUsePercent` (or `null` at 100% work use, matching today's convention that a basis explains only what needs explaining).

⚠️ Reuse `afterPrivateUse` from `lib/live-questions/apply`; it is exported precisely so a second copy of this rounding cannot drift, and its two outputs sit on the same screen.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run lib/dispositions/claims.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/dispositions/claims.ts lib/dispositions/claims.test.ts
git commit -m "feat(dispositions): build claims from resolved lines, splitting a divided group"
```

---

### Task 6: Dual-write dispositions from the existing answer route

The behaviour-preserving bridge. Group answers keep being written exactly as today **and** additionally fan out to dispositions. Nothing yet reads them for a claim, so customer-facing output must not move.

**Files:**
- Modify: `app/api/dashboard/answers/route.ts`
- Test: `app/api/dashboard/answers/route.test.ts`

**Interfaces:**
- Consumes: `getDispositionStore`, `SaveDispositionInput` (Task 3); `dispositionKeys` (Task 1)
- Produces: no new exports

- [ ] **Step 1: Write the failing tests**

⚠️ Add these to the existing `app/api/dashboard/answers/route.test.ts`, reusing its established mocks and request helper. Do not build a second harness beside the one already in that file.

```ts
// `saveDispositions` is the spy on the mocked DispositionStore.
describe("POST /api/dashboard/answers — disposition fan-out", () => {
  it("writes one disposition per line when a whole group is confirmed", async () => {
    // SCREWFIX has 3 parsed lines in this file's fixture batch.
    const res = await postAnswer({
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    });
    expect(res.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalledTimes(1);
    expect(saveDispositions.mock.calls[0][0]).toHaveLength(3);
  });

  it("stamps decidedBy 'bulk' for a group answer", async () => {
    await postAnswer({
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    });
    for (const input of saveDispositions.mock.calls[0][0]) {
      expect(input.decidedBy).toBe("bulk");
      expect(input.category).toBe("materials");
    }
  });

  it("stamps profileId NULL on the token branch and the profile on the session branch", async () => {
    await postAnswerAsToken({ questionId: "confirm_batch:screwfix", kind: "confirm_batch", accepted: true, category: "materials" });
    expect(saveDispositions.mock.calls[0][0][0].profileId).toBeNull();

    saveDispositions.mockClear();
    await postAnswerAsSession({ questionId: "confirm_batch:screwfix", kind: "confirm_batch", accepted: true, category: "materials" });
    expect(saveDispositions.mock.calls[0][0][0].profileId).toBe(SESSION_PROFILE_ID);
  });

  it("writes NOTHING to dispositions for a CASE-LEVEL answer", async () => {
    // turnover_declared is not in GROUP_SCOPED_QUESTION_ID_PREFIXES and has no
    // group to fan out over. Same for disposal and every vehicle question.
    await postAnswer({ questionId: "turnover_declared", kind: "turnover_declared", pence: 4_200_000 });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("still returns 200 and still saves the answer when the disposition write fails", async () => {
    saveDispositions.mockResolvedValueOnce(false);
    const res = await postAnswer({
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    });
    expect(res.status).toBe(200);
    expect(saveAnswers).toHaveBeenCalled();
  });
});
```

⚠️ The last one is the important one and it must assert this direction, not the other. A failed disposition write during dual-write must not fail the request: nothing reads dispositions for a claim yet, so the cost of a miss is a repairable gap, whereas refusing the answer loses work the customer has done. Task 8's migration is what repairs any gap. **This tolerance is removed in the plan for stage 3**, once dispositions are the only source.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run app/api/dashboard/answers/route.test.ts`
Expected: FAIL on the new assertions; the existing tests in the file must still pass untouched.

- [ ] **Step 3: Implement**

After the existing `saveAnswers` call succeeds, and only for question ids whose prefix is in `GROUP_SCOPED_QUESTION_ID_PREFIXES` (`lib/expense-form/answer-scope.ts` — import it, do not copy the list; a second copy of that list is how `confirm_batch:` came to be missing from the read side once already), resolve the group, compute `dispositionKeys(group.lines)`, and call `saveDispositions` with one input per line carrying `decidedBy: "bulk"`. Wrap it so a rejection is logged and swallowed.

⛔ **THE WORK-USE / PRIVATE-USE INVERSION. This is the one line in Task 6 that silently produces a wrong tax return.** The stored answer is **private** use and the disposition column is **work** use. `Answer` of kind `apportionment` carries `privateUsePercent`, and `specimen-fixture.ts` states the convention outright: *"70% work ⇒ 30% private. Rich asks work use; we store private."* So the fan-out must invert:

```ts
// apportionment stores PRIVATE use; transaction_dispositions stores WORK use.
// Copying the number across unchanged is a wrong return that reconciles
// perfectly: a 30%-private phone bill becomes a 30%-work one, under-claiming
// by 40 points with every individual figure still real.
workUsePercent: 100 - answer.privateUsePercent,
```

⚠️ A `group_work_amount` answer is already a **work** amount and must NOT be inverted. Derive its percentage from the amount and the group total (`workUseFromPence`, `lib/expense-form/percent.ts`) rather than touching `privateUsePercent` at all. Pin both directions with a test:

```ts
it("inverts an apportionment answer, since it stores PRIVATE use", async () => {
  // POST apportionment { privateUsePercent: 30 }
  // expect every written disposition to carry workUsePercent === 70
});

it("does NOT invert a group_work_amount, which is already a work figure", async () => {
  // POST group_work_amount for half of a £100 group
  // expect workUsePercent === 50, not 50 inverted to 50 by luck — use an
  // asymmetric split (e.g. £30 of £100) so an accidental inversion fails
});
```

⚠️ Use an asymmetric split in that second test. A 50/50 group is invariant under inversion, so it would pass whether or not the bug is present.

- [ ] **Step 4: Run the FULL suite**

Run: `npx vitest run --reporter=json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log('suites failed:',r.numFailedTestSuites,'tests failed:',r.numFailedTests)})"`
Expected: `suites failed: 0 tests failed: 0`.

⚠️ Read `numFailedTestSuites`, not the printed pass count. A suite that crashes on import registers zero tests and a green-looking run hides it.

- [ ] **Step 5: Commit**

```bash
git add app/api/dashboard/answers/route.ts app/api/dashboard/answers/route.test.ts
git commit -m "feat(dispositions): fan a group answer out to one disposition per line"
```

---

### Task 7: Read dispositions for the claim, with a fallback

Switch `applyAnswers`' group-keyed half onto Task 5's claims when the lead has any dispositions, and leave it on the existing path when it has none.

⚠️ **The golden-master test is the gate.** `lib/expense-form/golden-master.test.ts` and `lib/live-questions/apply.test.ts` (37KB) pin today's output. A case with no dispositions must produce byte-identical results.

**Files:**
- Modify: `lib/live-questions/apply.ts:224` (`applyAnswers`)
- Test: `lib/live-questions/apply.test.ts`

**Interfaces:**
- Consumes: `resolveGroupLines` (Task 4), `claimsFromResolvedLines` (Task 5)
- Produces: `applyAnswers` gains one optional parameter, `dispositions: ReadonlyMap<string, Disposition> = new Map()`, appended last so every existing call site compiles unchanged.

- [ ] **Step 1: Write the failing tests**

`applyAnswers` is pure, so these call it directly. Add them to the existing `lib/live-questions/apply.test.ts`.

```ts
import { applyAnswers } from "./apply";
import { specimenAnswers, specimenProposals } from "@/lib/expense-form/specimen-fixture";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { disposition, group, proposalFor, THREE } from "@/lib/dispositions/test-fixtures";
import type { Answer } from "./types";

const ACCEPTED: Answer = {
  questionId: "confirm_batch:screwfix",
  kind: "confirm_batch",
  accepted: true,
  category: "materials",
};

describe("applyAnswers with dispositions", () => {
  it("is byte-identical to today when the map is empty", () => {
    const before = applyAnswers(specimenProposals(), specimenAnswers());
    const after = applyAnswers(specimenProposals(), specimenAnswers(), [], [], new Map());
    expect(after).toEqual(before);
  });

  it("claims a corrected line under ITS OWN category, not the group's", () => {
    const g = group(THREE); // 4820 + 1200 + 31000
    const keys = dispositionKeys(g.lines);
    const all = new Map(
      keys.map((k) => [k, disposition({ lineKey: k, category: "materials", decidedBy: "bulk" })]),
    );
    all.set(keys[2], disposition({ lineKey: keys[2], category: "phone_and_internet" }));

    const { confirmed } = applyAnswers([proposalFor(g)], [ACCEPTED], [], [], all);
    const phone = confirmed.find((c) => c.category === "phone_and_internet");
    expect(phone?.claimablePence).toBe(31000);
  });

  it("leaves a group's other lines under the group's answer", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = new Map(
      keys.map((k) => [k, disposition({ lineKey: k, category: "materials", decidedBy: "bulk" })]),
    );
    all.set(keys[2], disposition({ lineKey: keys[2], category: "phone_and_internet" }));

    const { confirmed } = applyAnswers([proposalFor(g)], [ACCEPTED], [], [], all);
    const materials = confirmed.find((c) => c.category === "materials");
    expect(materials?.claimablePence).toBe(6020); // 4820 + 1200
  });

  it("drops a line the customer marked not-for-business from `confirmed` entirely", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = new Map(
      keys.map((k) => [k, disposition({ lineKey: k, category: "materials", decidedBy: "bulk" })]),
    );
    all.set(keys[2], disposition({ lineKey: keys[2], category: null }));

    const { confirmed } = applyAnswers([proposalFor(g)], [ACCEPTED], [], [], all);
    const total = confirmed.reduce((t, c) => t + c.claimablePence, 0);
    expect(total).toBe(6020);
    expect(confirmed.some((c) => c.claimablePence === 31000)).toBe(false);
  });

  it("keeps the VEHICLE branch on live_question_answers even when dispositions exist", () => {
    // The specimen's van is held by a missing `motor_method` answer. Handing
    // applyAnswers a non-empty disposition map for an UNRELATED merchant key
    // must not change that: vehicle questions are per-vehicle, have no group to
    // go stale against, and are not this change's business.
    const unrelated = new Map([
      ["some-key", disposition({ lineKey: "some-key", merchantKey: "screwfix" })],
    ]);
    const before = applyAnswers(specimenProposals(), specimenAnswers());
    const after = applyAnswers(specimenProposals(), specimenAnswers(), [], [], unrelated);
    expect(after.outstanding).toEqual(before.outstanding);
  });
});
```

⚠️ The first test is the gate for the whole task and it must pass **before** you write any implementation, because `dispositions` defaults to an empty map. If it fails at Step 2, the default parameter is wrong and nothing else in this task is trustworthy.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/live-questions/apply.test.ts`
Expected: FAIL on the four new cases; the first must pass immediately, since an empty map is the default.

- [ ] **Step 3: Implement**

In the per-group branch, if `dispositions` has any entry whose `merchantKey` matches this group, build via `resolveGroupLines` then `claimsFromResolvedLines` and push all of them; otherwise take the existing `claimFrom` path untouched.

⛔ **Do not touch the vehicle, roster, method-lock or disposal logic.** Those are case-level and per-vehicle, have no group to go stale against, and stay on `live_question_answers`. Widening this change into them is how a motor claim gets applied under one rule and asked about under another, which is the failure `effectiveCategory` exists to prevent and which here would move money rather than a screen.

- [ ] **Step 4: Run the FULL suite with the JSON reporter**

Run the Task 6 Step 4 command.
Expected: `suites failed: 0 tests failed: 0`.

- [ ] **Step 5: Commit**

```bash
git add lib/live-questions/apply.ts lib/live-questions/apply.test.ts
git commit -m "feat(dispositions): claim from per-line dispositions when a lead has any"
```

---

### Task 8: Backfill existing group answers into dispositions

A one-off script, not a SQL migration: expanding a group answer needs the parsed lines, which live in `parsed_statements.parsed` and are grouped in TypeScript, not in SQL.

**Files:**
- Create: `scripts/backfill-dispositions.mjs`
- Modify: `package.json` (add `"backfill:dispositions"`)
- Test: `scripts/backfill-dispositions.test.ts`

**Interfaces:**
- Consumes: `getLiveQuestionStore`, `getDispositionStore`, `dispositionKeys`, `GROUP_SCOPED_QUESTION_ID_PREFIXES`
- Produces: no exports; a CLI

- [ ] **Step 1: Write the failing tests**

Export the pure core as `planBackfill(answers, groups, existing)` so it is testable without touching a database; the CLI is a thin wrapper that reads, calls it, and writes.

```ts
import { describe, expect, it } from "vitest";
import { planBackfill } from "./backfill-dispositions.mjs";
import { disposition, group, THREE } from "@/lib/dispositions/test-fixtures";
import { dispositionKeys } from "@/lib/expense-form/scope";

const SCREWFIX = group(THREE);
const accepted = (category, at) => ({
  questionId: "confirm_batch:screwfix",
  kind: "confirm_batch",
  accepted: true,
  category,
  answeredAt: at,
});

describe("planBackfill", () => {
  it("writes one disposition per line of each answered group", () => {
    const plan = planBackfill([accepted("materials", "2026-09-01")], [SCREWFIX], new Map());
    expect(plan).toHaveLength(3);
    expect(plan.map((p) => p.lineKey).sort()).toEqual([...dispositionKeys(SCREWFIX.lines)].sort());
  });

  it("stamps decidedBy 'bulk', since a group answer is what it came from", () => {
    const plan = planBackfill([accepted("materials", "2026-09-01")], [SCREWFIX], new Map());
    for (const p of plan) expect(p.decidedBy).toBe("bulk");
  });

  it("uses the NEWEST answer per question id, matching listAnswers' latest-wins", () => {
    const plan = planBackfill(
      [accepted("materials", "2026-09-01"), accepted("other", "2026-09-05")],
      [SCREWFIX],
      new Map(),
    );
    for (const p of plan) expect(p.category).toBe("other");
  });

  it("skips a line that already has a disposition, so a re-run is idempotent", () => {
    const keys = dispositionKeys(SCREWFIX.lines);
    const existing = new Map([[keys[0], disposition({ lineKey: keys[0] })]]);
    const plan = planBackfill([accepted("materials", "2026-09-01")], [SCREWFIX], existing);
    expect(plan).toHaveLength(2);
    expect(plan.some((p) => p.lineKey === keys[0])).toBe(false);
  });

  it("plans nothing for a case-level answer, which has no group to fan out over", () => {
    const plan = planBackfill(
      [{ questionId: "turnover_declared", kind: "turnover_declared", pence: 1 }],
      [SCREWFIX],
      new Map(),
    );
    expect(plan).toHaveLength(0);
  });

  it("INVERTS an apportionment's privateUsePercent into a work share", () => {
    const plan = planBackfill(
      [
        accepted("phone_and_internet", "2026-09-01"),
        { questionId: "apportionment:screwfix", kind: "apportionment", privateUsePercent: 30 },
      ],
      [SCREWFIX],
      new Map(),
    );
    // 30% private is 70% work. Copying it across unchanged under-claims by 40
    // points with every individual figure still real. Same trap as Task 6.
    for (const p of plan) expect(p.workUsePercent).toBe(70);
  });
});
```

Test the CLI's refusal separately, at the wrapper: **`DRY_RUN=1` is the default** and the script must refuse to write without `DRY_RUN=0` explicitly set.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run scripts/backfill-dispositions.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

⚠️ Follow the house contract for a writing ops script, which `import:lead-cohort` sets: it **writes to the CONFIGURED project**, so point env at quibo-test for development, and it **refuses to run without explicit confirmation** (`DRY_RUN=1` previews and is the default). Print the host it wrote to, as `read:signup-batch` does.

⚠️ Never paste `<angle brackets>` into zsh when documenting the invocation: `<file>` is read as input redirection.

- [ ] **Step 4: Run to verify they pass, then dry-run against quibo-test**

Run: `npx vitest run scripts/backfill-dispositions.test.ts`
Expected: PASS.
Then: `npm run backfill:dispositions` (dry run by default) and read the printed host and counts.

- [ ] **Step 5: Commit**

```bash
git add scripts/backfill-dispositions.mjs scripts/backfill-dispositions.test.ts package.json
git commit -m "chore(dispositions): backfill existing group answers into per-line rows"
```

---

# Phase B: the ledger

Phase B is where the complaint gets visibly fixed.

---

### Task 9: The ledger view model

Pure. One flat list across every group in the case, which is what makes filtering and searching possible at all.

**Files:**
- Create: `lib/dispositions/ledger.ts`
- Test: `lib/dispositions/ledger.test.ts`

**Interfaces:**
- Consumes: `resolveGroupLines` (Task 4)
- Produces:
  - `interface LedgerRow { lineKey: string; merchantKey: string; date: string; description: string; amountPence: Pence; category: ExpenseCategoryId | null; workUsePercent: number; source: LineSource; sourceFileIndex: number | null }`
  - `buildLedger(groups, proposalsByMerchantKey, dispositions): readonly LedgerRow[]`
  - `type LedgerFilter = { needsYou?: boolean; notClaimed?: boolean; category?: ExpenseCategoryId; merchantKey?: string; month?: string; search?: string }`
  - `filterLedger(rows: readonly LedgerRow[], filter: LedgerFilter): readonly LedgerRow[]`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/dispositions/ledger.test.ts
import { describe, expect, it } from "vitest";
import { buildLedger, filterLedger } from "./ledger";
import { disposition, group, proposalFor } from "./test-fixtures";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { CandidateLine } from "@/lib/expense-categorize/types";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
  sourceFileIndex?: number,
) => ({ date, description, moneyOutPence, sourceFileIndex }) as CandidateLine;

const SCREWFIX = group([
  line("2025-04-12", "SCREWFIX 402", 4820, 0),
  line("2025-06-02", "SCREWFIX 402", 31000, 1),
]);
const SHELL = { ...group([line("2025-05-19", "SHELL FULHAM 50%", 6200)]), merchantKey: "shell" };

const proposals = new Map([
  ["screwfix", proposalFor(SCREWFIX)],
  ["shell", proposalFor(SHELL)],
]);

describe("buildLedger", () => {
  it("flattens every group into one list, newest payment first", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(rows.map((r) => r.date)).toEqual(["2025-06-02", "2025-05-19", "2025-04-12"]);
  });

  it("carries sourceFileIndex through so a row can open its statement", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map());
    expect(rows.find((r) => r.date === "2025-04-12")?.sourceFileIndex).toBe(0);
  });

  it("gives a line with no sourceFileIndex an explicit null, never undefined", () => {
    const rows = buildLedger([SHELL], proposals, new Map());
    expect(rows[0].sourceFileIndex).toBeNull();
  });
});

describe("filterLedger", () => {
  const decided = () => {
    const keys = dispositionKeys(SCREWFIX.lines);
    return new Map([
      [keys[0], disposition({ lineKey: keys[0], category: null })],
    ]);
  };

  it("needsYou returns exactly the rows with source 'suggested'", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { needsYou: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-06-02");
  });

  it("notClaimed returns the rows whose category is null AND decided", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { notClaimed: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-04-12");
  });

  it("search matches the raw narrative, case-insensitively", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(filterLedger(rows, { search: "shell" })).toHaveLength(1);
    expect(filterLedger(rows, { search: "SHELL" })).toHaveLength(1);
  });

  it("treats the search term as LITERAL text, never as a pattern", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    // "%" must match the literal % in "SHELL FULHAM 50%", and match nothing else.
    expect(filterLedger(rows, { search: "%" })).toHaveLength(1);
    // A wildcard must match literally too, so it finds nothing here.
    expect(filterLedger(rows, { search: "*" })).toHaveLength(0);
  });

  it("month filters on the statement date, not on when it was decided", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, decided());
    // The April row was DECIDED in September 2026 by the fixture's decidedAt.
    expect(filterLedger(rows, { month: "2025-04" })).toHaveLength(1);
    expect(filterLedger(rows, { month: "2026-09" })).toHaveLength(0);
  });

  it("combines filters as AND, so two chips narrow rather than widen", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(filterLedger(rows, { merchantKey: "screwfix", month: "2025-06" })).toHaveLength(1);
    expect(filterLedger(rows, { merchantKey: "shell", month: "2025-06" })).toHaveLength(0);
  });
});
```

⚠️ The fourth is not hypothetical. Narrative text reaching a pattern matcher unescaped is how an unauthenticated `*@*.*` once matched the newest lead in the table and disclosed a stranger's masked mobile (fixed in `99d5ee0`). This filter is client-side, so the failure mode is only a wrong list, but write the test so nobody later moves it server-side without noticing.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/dispositions/ledger.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

```ts
// lib/dispositions/ledger.ts

/**
 * One flat list of every payment in a case, across every merchant group.
 *
 * FLAT IS THE POINT. Grouping is what makes the AI affordable and what makes a
 * question askable once for seven payments; it is not a useful shape for
 * finding one payment among four hundred. Filtering and searching are only
 * possible over the flat list, so this is where the two views part company.
 *
 * Newest payment first, because a subbie looking for something they remember
 * buying is looking for a recent thing.
 */
export function buildLedger(
  groups: readonly MerchantGroup[],
  proposalsByMerchantKey: ReadonlyMap<string, Proposal>,
  dispositions: ReadonlyMap<string, Disposition>,
): readonly LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const group of groups) {
    const proposal = proposalsByMerchantKey.get(group.merchantKey);
    // A group with no proposal has never been classified. Skipping it would
    // hide real spend from the one screen that claims to show everything, so
    // it is rendered with a null category and no decision instead.
    const resolved = proposal
      ? resolveGroupLines(group, proposal, dispositions)
      : unclassifiedLines(group, dispositions);
    for (const r of resolved) {
      rows.push({
        lineKey: r.lineKey,
        merchantKey: group.merchantKey,
        date: r.line.date,
        description: r.line.description,
        amountPence: r.line.moneyOutPence,
        category: r.category,
        workUsePercent: r.workUsePercent,
        source: r.source,
        // ⚠️ `?? null`, never left undefined: the row type promises a null and
        // a `StatementLink` tests `=== null` rather than falsiness, because 0
        // is the FIRST file of a batch and therefore the commonest value.
        sourceFileIndex: r.line.sourceFileIndex ?? null,
      });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Narrow the ledger. Every field is ANDed: two chips narrow, never widen.
 *
 * ⛔ `search` IS A LITERAL SUBSTRING, NEVER A PATTERN. It runs client-side
 * today, so the worst outcome is a wrong list, and the test pins it anyway so
 * that nobody moving this server-side later reintroduces the defect that let an
 * unauthenticated `*@*.*` match the newest lead in the table (fixed in
 * `99d5ee0`). If it ever does move, it needs `escapeForIlike` from
 * lib/live-questions/adopt.ts, which drops `*` rather than escaping it because
 * PostgREST rewrites `*` to `%` before Postgres sees the pattern.
 */
export function filterLedger(
  rows: readonly LedgerRow[],
  filter: LedgerFilter,
): readonly LedgerRow[] {
  const needle = filter.search?.toLowerCase();
  return rows.filter((r) => {
    if (filter.needsYou && r.source !== "suggested") return false;
    if (filter.notClaimed && !(r.category === null && r.source !== "suggested"))
      return false;
    if (filter.category && r.category !== filter.category) return false;
    if (filter.merchantKey && r.merchantKey !== filter.merchantKey) return false;
    // The STATEMENT date, which is what `date` holds. A decided-at filter would
    // answer a different question and is deliberately not offered.
    if (filter.month && !r.date.startsWith(filter.month)) return false;
    if (needle && !r.description.toLowerCase().includes(needle)) return false;
    return true;
  });
}
```

`unclassifiedLines` is a small local helper mirroring `resolveGroupLines`' shape for a group with no proposal: every line resolves to `category: null`, `workUsePercent: 100`, `source: "suggested"`, `decided: false`, unless a disposition exists for its key.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run lib/dispositions/ledger.test.ts`
Expected: PASS, all ten.

- [ ] **Step 5: Commit**

```bash
git add lib/dispositions/ledger.ts lib/dispositions/ledger.test.ts
git commit -m "feat(ledger): build and filter a flat per-payment view of a case"
```

---

### Task 10: `TransactionLedger`, read-only

Rendering first, editing in Task 11, so a reviewer can reject the table without rejecting the write path.

**Files:**
- Create: `components/dashboard/TransactionLedger.tsx`
- Test: `components/dashboard/TransactionLedger.test.tsx`

**Interfaces:**
- Consumes: `LedgerRow`, `LedgerFilter`, `filterLedger` (Task 9); `useStatementOpener` from `./StatementOpener`; `formatPence`
- Produces: `TransactionLedger({ rows, initialFilter }: { rows: readonly LedgerRow[]; initialFilter?: LedgerFilter })`

- [ ] **Step 1: Write the failing tests**

⚠️ Two conventions this repo's component tests all follow, from `GroupLines.test.tsx`: the `// @vitest-environment jsdom` pragma on line 1, and an explicit `afterEach(cleanup)` because **this repo's vitest config does not enable `globals`**, so testing-library's auto-cleanup never registers on its own. Also: `Pence` is a plain `number` alias, so write amounts as numeric literals and add no `as Pence` casts, which are no-ops.

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransactionLedger } from "./TransactionLedger";
import type { LedgerRow } from "@/lib/dispositions/ledger";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  lineKey: "k1",
  merchantKey: "screwfix",
  date: "2025-04-12",
  description: "SCREWFIX 402",
  amountPence: 4820,
  category: "materials",
  workUsePercent: 100,
  source: "suggested",
  sourceFileIndex: 0,
  ...over,
});

describe("TransactionLedger", () => {
  it("renders one row per payment with its date, narrative, amount and category", () => {
    render(<TransactionLedger rows={[row(), row({ lineKey: "k2", amountPence: 31000 })]} />);
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(2);
    expect(screen.getByText("£48.20")).toBeTruthy();
    expect(screen.getByText("£310.00")).toBeTruthy();
    expect(screen.getAllByText("Materials")).toHaveLength(2);
  });

  it("says WHO decided each row: we suggested it, your group answer, or you", () => {
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a", source: "suggested" }),
          row({ lineKey: "b", source: "bulk" }),
          row({ lineKey: "c", source: "line" }),
        ]}
      />,
    );
    expect(screen.getByText("We suggested this")).toBeTruthy();
    expect(screen.getByText("From your group answer")).toBeTruthy();
    expect(screen.getByText("You changed this")).toBeTruthy();
  });

  it("renders the narrative as TEXT, never as markup", () => {
    render(<TransactionLedger rows={[row({ description: "<b>SCREWFIX</b>" })]} />);
    expect(screen.getByText("<b>SCREWFIX</b>")).toBeTruthy();
    expect(document.querySelector("[data-testid='ledger-row'] b")).toBeNull();
  });

  it("offers a Statement button only for a row with a sourceFileIndex", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", sourceFileIndex: 0 }), row({ lineKey: "b", sourceFileIndex: null })]}
      />,
    );
    // ⚠️ A BUTTON, not a link: there is no URL until one is minted, the bucket
    // is private and minting is an audited disclosure. Base UI's Button also
    // stamps role="button", so querying by link role would find nothing.
    expect(screen.getAllByRole("button", { name: /statement/i })).toHaveLength(1);
  });

  it("shows a work share only when it is not 100%, since 100 explains nothing", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", workUsePercent: 100 }), row({ lineKey: "b", workUsePercent: 50 })]}
      />,
    );
    expect(screen.getByText("50% for work")).toBeTruthy();
    expect(screen.queryByText("100% for work")).toBeNull();
  });

  it("narrows to one group when given an initialFilter of that merchantKey", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" }), row({ lineKey: "b", merchantKey: "shell", description: "SHELL" })]}
        initialFilter={{ merchantKey: "shell" }}
      />,
    );
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(1);
    expect(screen.getByText("SHELL")).toBeTruthy();
  });

  it("keeps the narrative column from being crushed at phone width", () => {
    render(<TransactionLedger rows={[row()]} />);
    const narrative = screen.getByTestId("ledger-row-description");
    // `GroupLines` needed both of these: without them the description is the
    // only flexible column, absorbs every pixel the other four do not want,
    // and wraps character by character into a ribbon (Gabriel, 10 Sep 2026).
    expect(narrative.className).toContain("min-w-");
    expect(narrative.className).toContain("break-words");
  });
});
```

⚠️ The last two carry existing scars. `initialFilter` is how a sweep card's "See the 7 payments" opens this component. And the layout one: `GroupLines` needed `flex-wrap` plus a `min-w` on the description because five columns do not fit a phone, and without them the description absorbed every spare pixel and wrapped character by character into a ribbon.

⚠️ Base UI's `Button` stamps `role="button"`, so query it as a button, not a link. Nineteen tests once absorbed the wrong role, four by asserting its absence.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

Follow `GroupLines.tsx` for the row layout, the statement link and the `title`/`break-words` treatment of the narrative. Style with semantic tokens and `cn()`, never raw hex. Base UI polymorphism uses the **`render` prop, not `asChild`**.

⚠️ No em dashes in any visible string. `npm run check:no-em-dash` covers `components/`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx`
Expected: PASS, all six.

- [ ] **Step 5: Commit**

```bash
git add components/dashboard/TransactionLedger.tsx components/dashboard/TransactionLedger.test.tsx
git commit -m "feat(ledger): render every payment in a case with its provenance"
```

---

### Task 11: Edit one line

**Files:**
- Create: `app/api/dashboard/dispositions/route.ts`
- Create: `app/api/dashboard/dispositions/route.test.ts`
- Modify: `components/dashboard/TransactionLedger.tsx`

**Interfaces:**
- Consumes: `getDispositionStore` (Task 3); the shared `CaseOwnership` discriminant used by `POST /api/dashboard/answers`
- Produces: `POST /api/dashboard/dispositions` taking `{ ownership, edits: { lineKey, merchantKey, category, workUsePercent }[] }`

- [ ] **Step 1: Write the failing tests**

⚠️ Mirror the mocking and request-construction style of the sibling `app/api/dashboard/answers/route.test.ts` rather than inventing one. Read it first.

```ts
import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/dashboard/dispositions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const EDIT = {
  lineKey: "k1",
  merchantKey: "screwfix",
  category: "other",
  workUsePercent: 100,
};

describe("POST /api/dashboard/dispositions", () => {
  it("writes one disposition with decidedBy 'line'", async () => {
    const res = await post({ ownership: { kind: "token", token: LIVE_TOKEN }, edits: [EDIT] });
    expect(res.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ lineKey: "k1", category: "other", decidedBy: "line" }),
    ]);
  });

  it("resolves the lead SERVER-SIDE on the token branch and ignores the body's leadId", async () => {
    await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      leadId: SOMEONE_ELSES_LEAD,
      edits: [EDIT],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ leadId: LEAD_BEHIND_LIVE_TOKEN }),
    ]);
  });

  it("stamps profileId NULL on the token branch, since no identity was proved", async () => {
    await post({ ownership: { kind: "token", token: LIVE_TOKEN }, edits: [EDIT] });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ profileId: null }),
    ]);
  });

  it("404s an unknown token exactly as an expired one does, leaking no oracle", async () => {
    const unknown = await post({ ownership: { kind: "token", token: "nope" }, edits: [EDIT] });
    const expired = await post({ ownership: { kind: "token", token: EXPIRED_TOKEN }, edits: [EDIT] });
    expect(unknown.status).toBe(404);
    expect(expired.status).toBe(404);
    expect(await unknown.text()).toBe(await expired.text());
  });

  it("refuses a lineKey that is not in this lead's own parsed batches", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, lineKey: "a-line-from-someone-elses-case" }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("refuses a workUsePercent outside 0..100", async () => {
    for (const workUsePercent of [-1, 101]) {
      const res = await post({
        ownership: { kind: "token", token: LIVE_TOKEN },
        edits: [{ ...EDIT, workUsePercent }],
      });
      expect(res.status).toBe(400);
    }
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("refuses a category that is not an ExpenseCategoryId", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, category: "tools_and_utilities" }],
    });
    expect(res.status).toBe(400);
  });

  it("writes NOTHING when any edit in the batch is invalid", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT, { ...EDIT, lineKey: "k2", workUsePercent: 500 }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });
});
```

⚠️ The last one matters for the same reason `saveAnswers` is atomic: a half-landed batch leaves the customer's screen and the stored truth disagreeing, and the disagreement is invisible.

⛔ The second and fourth are the security-shaped ones and neither is optional. The token branch must resolve the lead server-side and ignore the body's `leadId`, exactly as `POST /api/dashboard/answers` does. And a `lineKey` must be checked against this lead's own parsed lines, or the route lets a caller mint a disposition for a line that is not theirs.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run app/api/dashboard/dispositions/route.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the route, then wire the row control**

In `TransactionLedger`, a row opens a category picker plus a work-share input. Post, then optimistically update with an **undo bar, never a confirm dialog**.

- [ ] **Step 4: Run both suites**

Run: `npx vitest run app/api/dashboard/dispositions components/dashboard/TransactionLedger.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/dashboard/dispositions components/dashboard/TransactionLedger.tsx components/dashboard/TransactionLedger.test.tsx
git commit -m "feat(ledger): let a subbie change one payment inside a group"
```

---

### Task 12: Edit many lines at once

**Files:**
- Modify: `components/dashboard/TransactionLedger.tsx`
- Modify: `components/dashboard/TransactionLedger.test.tsx`

**Interfaces:**
- Consumes: the Task 11 route, which already takes an **array** of edits, so no route change.

- [ ] **Step 1: Write the failing tests**

```tsx
describe("TransactionLedger bulk edit", () => {
  const threeRows = [
    row({ lineKey: "a" }),
    row({ lineKey: "b" }),
    row({ lineKey: "c" }),
  ];

  const stubFetch = (ok: boolean) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok }), { status: ok ? 200 : 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  const selectRows = (...keys: string[]) => {
    for (const key of keys) {
      fireEvent.click(screen.getByTestId(`ledger-select-${key}`));
    }
  };

  it("sets several rows to one category in ONE request", async () => {
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} />);
    selectRows("a", "c");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.edits).toHaveLength(2);
    expect(body.edits.map((e: { lineKey: string }) => e.lineKey).sort()).toEqual(["a", "c"]);
  });

  it("stamps decidedBy 'line' for a multi-select, since the subbie picked the rows", async () => {
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // ⚠️ 'line', NOT 'bulk'. 'bulk' means "this came from answering a whole
    // group", which is what the provenance label promises the subbie. Ticking
    // two rows by hand is two line decisions, and labelling them 'bulk' would
    // tell them their group answer did something it did not do.
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    for (const edit of body.edits) expect(edit.decidedBy ?? "line").toBe("line");
  });

  it("clears the selection after a successful write", async () => {
    stubFetch(true);
    render(<TransactionLedger rows={threeRows} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    await waitFor(() =>
      expect(screen.queryByText(/2 selected/i)).toBeNull(),
    );
  });

  it("leaves the selection intact when the write fails, so nothing is silently lost", async () => {
    stubFetch(false);
    render(<TransactionLedger rows={threeRows} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    await waitFor(() => expect(screen.getByText(/couldn't save/i)).toBeTruthy());
    expect(screen.getByText(/2 selected/i)).toBeTruthy();
  });
});
```

⚠️ Add `fireEvent` and `waitFor` to the imports from `@testing-library/react` in this file; Task 10 needed neither.

⚠️ The second is a real fork worth pinning: a multi-select is `'line'`, not `'bulk'`. `'bulk'` means "this came from answering a whole group", which is what the provenance label promises the subbie. Ticking eight rows by hand is eight line decisions.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx`
Expected: FAIL on the four new cases.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run components/dashboard/TransactionLedger.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/dashboard/TransactionLedger.tsx components/dashboard/TransactionLedger.test.tsx
git commit -m "feat(ledger): set many payments at once from a multi-select"
```

---

### Task 13: Mount it behind `GroupLines`' disclosure

The smallest possible mount, deliberately: it replaces a read-only disclosure with an editable one on a page that already exists, so stage 1 delivers the fix without waiting for stage 3's sweep.

**Files:**
- Modify: `components/dashboard/ExpenseCardView.tsx` (the `GroupLines` call site)
- Modify: `app/dashboard/questions/page.tsx`
- Modify: `app/upload/[token]/questions/page.tsx`
- Test: `components/dashboard/ExpenseCardView.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
describe("ExpenseCardView payment disclosure", () => {
  it("opens an EDITABLE ledger, not a read-only list", () => {
    render(<ExpenseCardView card={screwfixCard} {...requiredProps} />);
    fireEvent.click(screen.getByRole("button", { name: /see the 7 payments/i }));
    // The read-only list had no per-row control at all. One per row is the fix.
    expect(screen.getAllByTestId("ledger-row-category-picker")).toHaveLength(7);
  });

  it("passes the card's own merchantKey as the initial filter", () => {
    render(<ExpenseCardView card={screwfixCard} {...requiredProps} />);
    fireEvent.click(screen.getByRole("button", { name: /see the 7 payments/i }));
    // The case has other groups; opening Screwfix's disclosure must not show them.
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(7);
    expect(screen.queryByText("SHELL")).toBeNull();
  });

  it("keeps the trigger's accessible name naming the merchant", () => {
    render(<ExpenseCardView card={screwfixCard} {...requiredProps} />);
    // `GroupLines` needed this: the visible text is merchant-agnostic, which is
    // fine with one trigger on screen and ambiguous on a page of them, where a
    // screen-reader user listing buttons otherwise cannot tell them apart.
    expect(
      screen.getByRole("button", { name: /see the 7 payments from screwfix 402/i }),
    ).toBeTruthy();
  });
});
```

⚠️ `screwfixCard` and `requiredProps` come from the fixtures already in `ExpenseCardView.test.tsx`, which is 85KB and has them. Reuse them; do not add a second card fixture.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run components/dashboard/ExpenseCardView.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

⚠️ **Both pages, in the same commit.** `/dashboard/questions` and `/upload/[token]/questions` render the SAME `ExpenseFormPage` from the SAME `deriveReviewSurface` call precisely so they cannot drift about what a subbie is asked. Wiring one and not the other reintroduces the drift the shared call exists to prevent.

⛔ The token page rides `EXPENSE_TAXONOMY_SIGNED_OFF` **alone**, never `CUSTOMER_DASHBOARD_ENABLED`. Riding the dashboard's flag would take the campaign's own journey dark whenever the dashboard went dark.

⚠️ `GroupLines` itself is **not deleted** in this task. It has other call sites, including the authorisation summary, where a read-only list is still correct.

- [ ] **Step 4: Run the FULL suite plus the guards**

Run the Task 6 Step 4 JSON-reporter command, then:
```bash
npm run typecheck
npm run check:american-identifiers
npm run check:no-em-dash
```
Expected: all clean.

⚠️ Run `typecheck` **alone**, not alongside a backgrounded `next build`: `tsc` reads `.next/types` mid-write and invents errors. Trust the exit code.

⚠️ A worktree needs `npm ci` before `next build` will run, and `typecheck`/`lint` report **false** errors when the parent checkout is behind develop's `package.json`.

- [ ] **Step 5: Commit and open the PR**

```bash
git add components/dashboard/ExpenseCardView.tsx components/dashboard/ExpenseCardView.test.tsx app/dashboard/questions/page.tsx "app/upload/[token]/questions/page.tsx"
git commit -m "feat(ledger): make a card's payment list editable on both question doors"
```

Then `/commit-push-pr`. PR title, which becomes the squashed commit: `feat(expenses): let a subbie correct one payment inside a merchant group`.

---

## Verification before claiming this is done

- [ ] `npm test` via the JSON reporter shows `numFailedTestSuites: 0`.
- [ ] `npm run typecheck` clean, run alone.
- [ ] `npm run build` clean.
- [ ] `npm run check:american-identifiers` clean.
- [ ] `npm run check:no-em-dash` clean.
- [ ] `npm run preview` if anything the Cloudflare runtime sees was touched. ⚠️ CI **never** builds the worker, so this is the only Cloudflare-runtime coverage this change gets.
- [ ] Walked by hand on staging: categorise a group, open its payments, change **one**, confirm the other lines keep the group's answer and the case total moves by exactly that line's contribution.

## What this plan deliberately does not do

- It does not delete `answer-scope.ts`. The spec says the stale-scope mechanism becomes unnecessary, and it does, but only once **every** group-keyed read is off `live_question_answers`. Task 7 leaves a fallback path for leads with no dispositions, and that path still needs the scope filter. Deleting it belongs in stage 3, after the backfill has run in production and the fallback is removed.
- It does not touch the sweep, the interview, the confirm screen, page 1 or page 2. Those are stages 2 to 5 and each needs its own plan.
- It does not build the SMS code at authorise. That is spec §7, it is independent of everything here, and the spec says to build it first if the paid token path is switched on in production before this lands.

---

## Defects found in THIS PLAN while executing it

Implemented in PR #575. Recorded here because a plan that hid its own errors would be worse than one that names them, and because the last two are a class rather than a slip.

1. **`exclusionReason: "customer_declined"` does not exist.** The real `ExclusionReason` union has `"declined"`. Corrected above. Caught by the typecheck hook on the first task that used it.
2. **`specimen-fixture.ts` cannot be used for line-level tests.** `specimenProposals()` builds every group with `lines: []`, so every assertion over lines would have passed vacuously. The plan pointed Task 4 at it. Tasks now build local fixtures.
3. **`res.status).toBe(200)`** in Task 6's pseudocode. The route's real, everywhere-else-tested contract is **201**.
4. **`"Phone and internet"` matches nothing.** The real config label is `"Phone & internet"`. Corrected above.
5. **`screwfixCard` and the `ledger-row-category-picker` testid do not exist** anywhere in the repo. Task 13's illustrative test referenced both.
6. **Three test miscounts** in the prose ("all five" against six, "ten tests" against nine, "all six" against seven). Harmless only because every implementer was told to count the actual `it(...)` blocks rather than trust the number.
7. ⛔ **The single worst one: symmetric test data.** Task 5's brief supplied ten tests that all used a 50% share. A 50/50 split is invariant under inversion, so **a fully inverted implementation would have passed every one of them** and reached review green. The plan warned about the work-use/private-use inversion in Task 6's text and then handed Task 5 a fixture that could not detect it. Two fix rounds went into closing that. Every later brief in this run carried an explicit asymmetric-data instruction, and it is the single most valuable thing to copy into the stage 2 to 5 plans.
