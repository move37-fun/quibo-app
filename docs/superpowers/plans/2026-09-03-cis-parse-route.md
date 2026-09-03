# CIS Statement Parse Route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `lib/statement-parse/cis-statement.ts` its first production caller — an
admin-triggered route that transmits one CIS statement for transcription, reconciles it, and
stores the result — plus the operator control to drive it.

**Architecture:** Mirror `app/api/admin/bank-statements/[batchId]/parse/route.ts` one file per
request: guards, fail-closed audit before transmission, a refusal to re-send anything that
already reconciled, and per-file persistence. Everything genuinely shared with the bank path
is extracted rather than copied — the transport core, the per-file status summariser, the
JSON-Schema derivation and the runner component — so neither side can drift about whether to
re-send a customer's document. CIS-specific pieces (a new table, a store, a file resolver, a
view mapper) sit alongside their bank equivalents.

**Tech Stack:** Next.js 16 App Router (route handlers, `force-dynamic`), TypeScript strict,
Supabase (service-role client, private Storage buckets), Anthropic SDK (`claude-opus-5`,
streaming), zod 4 (`z.toJSONSchema`), Vitest, Biome.

**Spec:** [`docs/superpowers/specs/2026-09-03-cis-parse-route-design.md`](../specs/2026-09-03-cis-parse-route-design.md)

## Global Constraints

- **Branch:** `feature/cis-parse-route`, cut from `origin/develop` @ `9712a58`. Never commit
  to `develop` or `main` — a PreToolUse hook blocks it.
- **Node:** `.nvmrc` pins **24.15.0**. Run `nvm use && npm ci` in this worktree **before the
  first test run**. `npm ci` under Node 25 fails, blames jsdom, and leaves a stale
  `node_modules` — so checks then run green against OLD versions.
- **Spelling:** British English in all prose, comments, commit messages and our own
  identifiers (`categorise`, `normalise`, `behaviour`, `licence` as noun). Never respell an
  external name: the `authorization` header, `unauthorized` wire codes, `organizeImports`.
- **Tests:** Vitest. Single file: `npx vitest run <path>`. Whole suite: `npm test`.
- **⚠️ The PostToolUse quality hook typechecks every `.ts` edit**, so you cannot sit in a
  red-test state after writing a test that references code that does not exist yet. When a
  "verify it fails" step is blocked by the hook, **the hook's own error IS the failure
  evidence** — record it and move to the implementation step. The edit still applies.
- **Never log file contents, a transcribed figure, or a caught error object** — message only.
  `admin_audit_log.metadata` carries size, MIME and model, never a figure.
- **No sampling parameters** in any Anthropic request. `temperature`, `top_p` and `top_k` are
  removed on Opus 5 and any of them returns a 400.
- **Amounts are integer pence** in our types and **strings on the wire** — a JSON number
  becomes an IEEE-754 double on parse, which would destroy the exactness the reconciliation
  gate's zero tolerance depends on.
- **Pre-PR gauntlet:** `npm test`, `npm run typecheck`, `npm run build`. No green, no commit.

---

## File Structure

**Created**

| Path | Responsibility |
| --- | --- |
| `supabase/migrations/20260903120000_parsed_cis_statements.sql` | The table. One row per file, append-only, RLS on with no policies. |
| `lib/cis-documents/parsed-store.ts` | Append one parsed CIS row; read a document's rows back. Never throws. |
| `lib/cis-documents/parse-target.ts` | Resolve a `cis_documents` id to its owner and its parseable file list, including the `files: []` bucket-listing fallback. |
| `lib/statement-parse/file-status.ts` | The per-file status summariser, generic over the statement type. |
| `lib/admin/parse-view.ts` | `ParseFileView` — the client-safe per-file shape, shared by both cards. |
| `lib/admin/cis-parse-view.ts` | Narrow CIS files + statuses to `ParseFileView`. The privacy boundary. |
| `app/api/admin/cis-documents/[documentId]/parse/route.ts` | The route. |
| `components/admin/ParseRunner.tsx` | The shared per-file runner loop. |

**Modified**

| Path | Change |
| --- | --- |
| `lib/statement-parse/cis-statement.ts` | Export `cisResponseSchema` (currently module-private). |
| `lib/statement-parse/response-schema.ts` | Parameterise `buildSchema`; add `CIS_RESPONSE_JSON_SCHEMA`. |
| `lib/anthropic/parse-statement.ts` | Extract `sendForParse` core; add `sendCisStatementForParse`. |
| `lib/bank-statements/parsed-status.ts` | Re-express `summariseParsedFiles` over the generic summariser. Call sites untouched. |
| `lib/admin/bank-parse-view.ts` | `BankParseFile` becomes an alias of `ParseFileView`. |
| `components/admin/StatementParseRunner.tsx` | Becomes a thin bank-shaped wrapper over `ParseRunner`. |
| `lib/admin/lead-detail.ts` | Add the CIS parse view to `CisDocSummary`. |
| `app/admin/leads/[id]/page.tsx` | Render the runner in the CIS documents card. |
| `lib/privacy/erasure-map.ts` | Declare `parsed_cis_statements`. |
| `config/ai-parse.ts` | Doc comment names both routes the flag gates. |

**Deliberately not touched:** `lib/admin/files.ts`' stale header ("the cis_documents table has
no file list", untrue since PR #462) — spec §7 records it as a follow-up rather than smuggling
an unrelated fix in.

---

### Task 1: The table, and its erasure declaration

**Files:**
- Create: `supabase/migrations/20260903120000_parsed_cis_statements.sql`
- Modify: `lib/privacy/erasure-map.ts`
- Test: `lib/privacy/erasure-map.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: table `public.parsed_cis_statements` with columns `id`, `document_id`, `lead_id`,
  `file_path`, `outcome`, `recon_code`, `detail`, `parsed`, `model`, `usage`, `parsed_at`.

- [ ] **Step 1: Write the failing test**

In `lib/privacy/erasure-map.test.ts`, add:

```ts
it("declares parsed_cis_statements, which no lead delete can reach", () => {
  const target = ERASURE_TARGETS.find((t) => t.name === "parsed_cis_statements");
  expect(target).toBeDefined();
  // `explicit`, not `cascade`: the table carries lead_id with NO foreign key (so history
  // cannot be nulled from under us), which is exactly why deleting the lead row leaves
  // every transcribed CIS figure behind.
  expect(target?.disposition).toBe("explicit");
  expect(target?.kind).toBe("table");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/privacy/erasure-map.test.ts -t "parsed_cis_statements"`
Expected: FAIL — `expected undefined to be defined`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260903120000_parsed_cis_statements.sql`:

```sql
-- Parsed CIS payment-and-deduction statements — the output of the AI parse transport
-- for the CIS side, mirroring parsed_statements for bank statements.
--
-- A SEPARATE TABLE, NOT A SHARED ONE. parsed_statements.batch_id is documented as "the
-- bank_statement_uploads batch", and seventeen non-test modules read that table or its
-- store -- including lib/case-status/store.ts and app/dashboard/page.tsx, which decide
-- what a CUSTOMER sees about their own case. A CIS row there would carry a `parsed`
-- jsonb of a different shape (ParsedCisStatement has no transactions) and a recon_code
-- from a different vocabulary, with no discriminator for those readers to notice. Two
-- tables make the two unmixable by construction.
--
-- ONE ROW PER FILE, not per submission: a submission can be partial, and the per-file
-- row is what tells an operator WHICH statement failed and why.
--
-- FAILURES ARE STORED, WITH THEIR CODE. A failed reconciliation is a finding, not an
-- absence -- for CIS the discrepancy is very often the exact gap between the printed
-- liable amount and gross minus materials, which is what lets someone find the misread.
--
-- THE RAW MODEL TEXT IS NOT STORED. The validated structure plus the recon code answers
-- every question it would, without doubling the retention surface.
--
-- Append-only, like parsed_statements and admin_audit_log: a re-parse writes a NEW row,
-- so the history of what was sent and what came back stays intact.
--
-- No FK on lead_id, following admin_audit_log: history should not be nullable from under
-- us by a delete elsewhere. That is also why lib/privacy/erasure-map.ts declares this
-- table `explicit` -- nothing cascades here, so erasure must delete it by hand.
create table if not exists public.parsed_cis_statements (
  id uuid primary key default gen_random_uuid(),

  -- The cis_documents submission this file belongs to.
  document_id uuid not null,

  -- Denormalised for querying by lead without a join. No FK, deliberately.
  lead_id uuid,

  -- Which object in the private `cis-statements` bucket this row describes.
  file_path text not null,

  -- 'reconciled' = passed its two deduction identities; 'failed' = did not.
  outcome text not null check (outcome in ('reconciled', 'failed')),

  -- The CisReconCode when failed (liable_mismatch | deduction_mismatch |
  -- implausible_rate | materials_exceed_gross | missing_figures |
  -- declared_unreadable), or a transport-stage reason. Null when reconciled.
  -- No CHECK constraint: a vocabulary drift here would take the parse route down, and
  -- the TS union in lib/statement-parse/types.ts is the source of truth.
  recon_code text,

  -- Operator-facing diagnostic. NEVER file contents. MAY name a transcribed figure (a
  -- liable-mismatch issue quotes the printed amounts), which is acceptable in this
  -- table only -- the sibling `parsed` column already holds the whole transcription, so
  -- the diagnostic discloses strictly less than the row it sits in.
  detail text,

  -- The validated ParsedCisStatement. Amounts are integer pence.
  parsed jsonb,

  -- Which model produced it, so a later behaviour change is attributable.
  model text not null,

  -- { inputTokens, outputTokens } -- cost attribution, no PII.
  usage jsonb,

  parsed_at timestamptz not null default now()
);

create index if not exists parsed_cis_statements_document_id_idx
  on public.parsed_cis_statements (document_id);

create index if not exists parsed_cis_statements_lead_id_idx
  on public.parsed_cis_statements (lead_id);

alter table public.parsed_cis_statements enable row level security;

-- No anon Supabase client exists in this codebase, so these grants are pure surplus
-- attack surface. Same hardening as parsed_statements and the CIS PII tables.
revoke all on public.parsed_cis_statements from anon, authenticated;

comment on table public.parsed_cis_statements is
  'Transcribed CIS payment and deduction statements, one row per file, append-only. '
  'Service-role reads only (RLS on, no policies). Deliberately separate from '
  'parsed_statements -- see the migration header.';
```

- [ ] **Step 4: Add the erasure-map entry**

In `lib/privacy/erasure-map.ts`, immediately after the `parsed_statements` entry:

```ts
  {
    name: "parsed_cis_statements",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "EVERY FIGURE OFF THEIR CIS STATEMENTS — gross paid, materials, amount liable, rate and amount deducted, per statement. Same position as parsed_statements: lead_id carries no FK, so a lead delete leaves this table fully populated and orphaned. Note the contractor's name and PAYE reference sit here too; the prompt forbids transcribing the SUBCONTRACTOR's identity, so this table holds their figures but not their tax identifiers.",
  },
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run lib/privacy/erasure-map.test.ts`
Expected: PASS, including the pre-existing assertions.

- [ ] **Step 6: Apply the migration to quibo-test and commit**

Apply via the `supabase` MCP server (test project `jrfyfzmvrepjnlefimwm`) — **never
`supabase-live`**, which is `--read-only` on purpose.

⚠️ Applying a feature branch's migration to the shared test database before the branch
merges causes `develop`'s "Apply database migrations" step to fail on orphaned history rows.
If the deploy breaks that way, repair it by deleting the orphan history rows — do not
re-order the migration.

```bash
git add supabase/migrations/20260903120000_parsed_cis_statements.sql lib/privacy/erasure-map.ts lib/privacy/erasure-map.test.ts
git commit -m "feat(parse): add parsed_cis_statements and declare it for erasure"
```

---

### Task 2: The parsed-CIS store

**Files:**
- Create: `lib/cis-documents/parsed-store.ts`
- Test: `lib/cis-documents/parsed-store.test.ts`

**Interfaces:**
- Consumes: `ParsedCisStatement` from `lib/statement-parse/types`; the table from Task 1.
- Produces:
  - `interface ParsedCisStatementRow { documentId: string; leadId: string | null; filePath: string; outcome: "reconciled" | "failed"; reconCode: string | null; detail: string | null; parsed: ParsedCisStatement | null; model: string; usage: { inputTokens: number; outputTokens: number } | null }`
  - `function buildParsedCisStatementInsert(row: ParsedCisStatementRow): Record<string, unknown>`
  - `function recordParsedCisStatement(row: ParsedCisStatementRow): Promise<boolean>`
  - `interface ParsedCisStatementRecord extends ParsedCisStatementRow { parsedAt: string }`
  - `function getParsedCisStatementsForDocument(documentId: string): Promise<ParsedCisStatementRecord[] | null>`

- [ ] **Step 1: Write the failing test**

Create `lib/cis-documents/parsed-store.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));

import {
  buildParsedCisStatementInsert,
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "@/lib/cis-documents/parsed-store";

const ROW = {
  documentId: "doc-1",
  leadId: "lead-1",
  filePath: "lead-1/tok/statement.pdf",
  outcome: "reconciled" as const,
  reconCode: null,
  detail: null,
  parsed: null,
  model: "claude-opus-5",
  usage: { inputTokens: 10, outputTokens: 20 },
};

beforeEach(() => {
  state.client = null;
});

describe("buildParsedCisStatementInsert", () => {
  it("maps the domain shape to snake_case columns", () => {
    expect(buildParsedCisStatementInsert(ROW)).toEqual({
      document_id: "doc-1",
      lead_id: "lead-1",
      file_path: "lead-1/tok/statement.pdf",
      outcome: "reconciled",
      recon_code: null,
      detail: null,
      parsed: null,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 20 },
    });
  });
});

describe("recordParsedCisStatement", () => {
  it("returns false rather than throwing when Supabase is unconfigured", async () => {
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns false rather than throwing when the insert errors", async () => {
    state.client = {
      from: () => ({ insert: async () => ({ error: { message: "boom" } }) }),
    };
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns false rather than throwing when the client itself rejects", async () => {
    state.client = {
      from: () => ({
        insert: async () => {
          throw new Error("network");
        },
      }),
    };
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns true on a successful insert", async () => {
    state.client = { from: () => ({ insert: async () => ({ error: null }) }) };
    expect(await recordParsedCisStatement(ROW)).toBe(true);
  });
});

describe("getParsedCisStatementsForDocument", () => {
  /** Minimal stub of the select→eq→order chain. */
  function reader(result: { data: unknown; error: unknown }) {
    return {
      from: () => ({
        select: () => ({ eq: () => ({ order: async () => result }) }),
      }),
    };
  }

  it("returns null — NOT [] — when Supabase is unconfigured", async () => {
    expect(await getParsedCisStatementsForDocument("doc-1")).toBeNull();
  });

  it("returns null — NOT [] — when the read errors", async () => {
    // Load-bearing: the route treats "zero rows" as "not yet parsed", so collapsing a
    // transient read failure into an empty array would authorise re-transmitting a
    // statement that already reconciled.
    state.client = reader({ data: null, error: { message: "jwt expired" } });
    expect(await getParsedCisStatementsForDocument("doc-1")).toBeNull();
  });

  it("returns an empty array when the document genuinely has no rows", async () => {
    state.client = reader({ data: [], error: null });
    expect(await getParsedCisStatementsForDocument("doc-1")).toEqual([]);
  });

  it("maps columns back to the domain shape, carrying parsedAt", async () => {
    state.client = reader({
      data: [
        {
          document_id: "doc-1",
          lead_id: "lead-1",
          file_path: "p.pdf",
          outcome: "failed",
          recon_code: "liable_mismatch",
          detail: "liable ≠ gross − materials",
          parsed: null,
          model: "claude-opus-5",
          usage: null,
          parsed_at: "2026-09-03T10:00:00Z",
        },
      ],
      error: null,
    });
    expect(await getParsedCisStatementsForDocument("doc-1")).toEqual([
      {
        documentId: "doc-1",
        leadId: "lead-1",
        filePath: "p.pdf",
        outcome: "failed",
        reconCode: "liable_mismatch",
        detail: "liable ≠ gross − materials",
        parsed: null,
        model: "claude-opus-5",
        usage: null,
        parsedAt: "2026-09-03T10:00:00Z",
      },
    ]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/cis-documents/parsed-store.test.ts`
Expected: FAIL — cannot resolve `@/lib/cis-documents/parsed-store`. (If the quality hook
blocks the edit first, its typecheck error is the failure evidence — see Global Constraints.)

- [ ] **Step 3: Write the implementation**

Create `lib/cis-documents/parsed-store.ts`:

```ts
/**
 * Persistence for parsed CIS statements: append (recordParsedCisStatement) and read back
 * (getParsedCisStatementsForDocument).
 *
 * Server-side only (service-role client). One row per FILE, and a SEPARATE table from
 * parsed_statements — see the migration header for why sharing one would be wrong.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database.
 *
 * "No raw model text reaches a column" holds the same way it does on the bank side:
 * `parsed` is typed `ParsedCisStatement | null`, so storing a raw string there is a
 * COMPILE ERROR rather than a convention. `detail` has no such backstop and stays
 * caller-disciplined.
 */

import type { ParsedCisStatement } from "@/lib/statement-parse/types";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ParsedCisStatementRow {
  documentId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  /** CisReconCode when the gate failed, or a transport-stage reason. */
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY contain a transcribed figure — a liable-mismatch
   * issue names the printed amounts, and the route stores that string verbatim. That is
   * acceptable *in this table only*, because the sibling `parsed` column already holds
   * the entire transcription. Do NOT copy it into `admin_audit_log.metadata`, whose
   * no-figures rule is real and whose readership is wider.
   *
   * Never file contents. Never a raw model response — that is what `parsed`'s type
   * forbids at compile time.
   */
  detail: string | null;
  parsed: ParsedCisStatement | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildParsedCisStatementInsert(
  row: ParsedCisStatementRow,
): Record<string, unknown> {
  return {
    document_id: row.documentId,
    lead_id: row.leadId,
    file_path: row.filePath,
    outcome: row.outcome,
    recon_code: row.reconCode,
    detail: row.detail,
    parsed: row.parsed,
    model: row.model,
    usage: row.usage,
  };
}

/**
 * Append one parsed-CIS-statement row. Returns whether it was recorded.
 *
 * Never throws: the document has already been transmitted by the time this runs, so a
 * persistence failure must not turn a completed parse into a 500 — the caller needs to
 * report that outcome truthfully, including the fact that nothing persisted.
 */
export async function recordParsedCisStatement(
  row: ParsedCisStatementRow,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[cis-parse] Supabase not configured; result not recorded");
      return false;
    }

    const { error } = await svc
      .from("parsed_cis_statements")
      .insert(buildParsedCisStatementInsert(row));

    if (error) {
      // Message only — never the row, which holds transcribed figures.
      console.error(
        "[cis-parse] parsed_cis_statements insert failed",
        error.message,
      );
      return false;
    }
    return true;
  } catch (err) {
    // Belt and braces: the contract is "never throws". Message only, in case the caught
    // value carries the row.
    console.error(
      "[cis-parse] unexpected failure",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** One row read back, plus when it was written. */
export interface ParsedCisStatementRecord extends ParsedCisStatementRow {
  /** Needed to pick the LATEST row per file_path — the table is append-only. */
  parsedAt: string;
}

/**
 * Read every parsed_cis_statements row for one submission, oldest first.
 *
 * Does NOT dedupe: the table is append-only, so a re-parse adds a row rather than
 * replacing one, and "which is latest" is the caller's decision (it also holds the
 * authoritative file list).
 *
 * ⚠️ Rows come back as PLAIN JSON: `parsed` is `ParsedCisStatement | null`, never
 * `Reconciled<ParsedCisStatement>` — the brand cannot survive a round trip through
 * jsonb. A caller must re-run `reconcileCisStatement` before trusting it; the stored
 * `outcome` is a snapshot from whenever the row was written.
 *
 * Returns `null` when the read could not be performed — NEVER an empty array in that
 * case. The distinction is load-bearing: the route treats "zero rows for this file" as
 * "not yet parsed", so conflating a transient read failure with a genuinely fresh
 * submission would drive a re-transmission of a statement that already reconciled.
 */
export async function getParsedCisStatementsForDocument(
  documentId: string,
): Promise<ParsedCisStatementRecord[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[cis-parse] Supabase not configured; cannot read parsed statements",
      );
      return null;
    }

    const { data, error } = await svc
      .from("parsed_cis_statements")
      .select(
        "document_id, lead_id, file_path, outcome, recon_code, detail, parsed, model, usage, parsed_at",
      )
      .eq("document_id", documentId)
      .order("parsed_at", { ascending: true });

    if (error) {
      console.error(
        "[cis-parse] parsed_cis_statements read failed",
        error.message,
      );
      return null;
    }

    return (data ?? []).map((row) => ({
      documentId: row.document_id,
      leadId: row.lead_id,
      filePath: row.file_path,
      outcome: row.outcome as "reconciled" | "failed",
      reconCode: row.recon_code,
      detail: row.detail,
      parsed: row.parsed as ParsedCisStatement | null,
      model: row.model,
      usage: row.usage as { inputTokens: number; outputTokens: number } | null,
      parsedAt: row.parsed_at,
    }));
  } catch (err) {
    console.error(
      "[cis-parse] unexpected failure reading parsed_cis_statements",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/cis-documents/parsed-store.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/cis-documents/parsed-store.ts lib/cis-documents/parsed-store.test.ts
git commit -m "feat(parse): store parsed CIS statements per file"
```

---

### Task 3: One per-file status summariser, generic over the statement type

**Files:**
- Create: `lib/statement-parse/file-status.ts`, `lib/statement-parse/file-status.test.ts`
- Modify: `lib/bank-statements/parsed-status.ts`

**Interfaces:**
- Consumes: `Reconciled`, `ReconOutcome` from `lib/statement-parse/types`.
- Produces:
  - `interface ParsedFileRecord<T> { filePath: string; reconCode: string | null; detail: string | null; parsed: T | null; parsedAt: string }`
  - `type FileParseStatus<T> = { kind: "no_file" } | { kind: "unparsed" } | { kind: "reconciled"; statement: Reconciled<T> } | { kind: "failed"; reconCode: string | null; detail: string | null }`
  - `function summariseFiles<T>(filePaths: readonly (string | null)[], rows: readonly ParsedFileRecord<T>[], reconcile: (statement: T) => ReconOutcome<T, string>): FileParseStatus<T>[]`
- **Unchanged for every existing caller:** `lib/bank-statements/parsed-status.ts` keeps
  exporting `FileParseStatus` (now an alias) and `summariseParsedFiles(filePaths, rows)` with
  the same two-argument signature. `lib/bank-statements/parsed-status.test.ts` must pass
  **with no edits** — that is the behaviour-preservation proof.

- [ ] **Step 1: Write the failing test**

Create `lib/statement-parse/file-status.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  type ParsedFileRecord,
  summariseFiles,
} from "@/lib/statement-parse/file-status";
import type { ReconOutcome, Reconciled } from "@/lib/statement-parse/types";

/** A toy statement type, so this test is about the summariser and nothing else. */
interface Toy {
  good: boolean;
}

/** Reconciles when `good`. The brand's symbol is private to lib/statement-parse, so the
 * double cast is the only way to mint one from a test — confined to this helper. */
const reconcile = (s: Toy): ReconOutcome<Toy, string> =>
  s.good
    ? {
        status: "reconciled",
        statement: s as unknown as Reconciled<Toy>,
        issues: [],
      }
    : {
        status: "unreconciled",
        statement: s,
        issues: [{ code: "toy_bad", detail: "not good", discrepancyPence: null }],
      };

function row(over: Partial<ParsedFileRecord<Toy>>): ParsedFileRecord<Toy> {
  return {
    filePath: "a.pdf",
    reconCode: null,
    detail: null,
    parsed: null,
    parsedAt: "2026-09-01T00:00:00Z",
    ...over,
  };
}

describe("summariseFiles", () => {
  it("reports a null path as no_file WITHOUT shifting later indexes", () => {
    // Dropping a pathless file would pair a file's index with a different file's path,
    // which in the parse route means transmitting the WRONG document.
    const out = summariseFiles(
      [null, "a.pdf"],
      [row({ parsed: { good: true } })],
      reconcile,
    );
    expect(out[0]).toEqual({ kind: "no_file" });
    expect(out[1]?.kind).toBe("reconciled");
  });

  it("reports a path with no rows as unparsed", () => {
    expect(summariseFiles(["a.pdf"], [], reconcile)).toEqual([
      { kind: "unparsed" },
    ]);
  });

  it("re-derives reconciliation rather than trusting a stored outcome", () => {
    // The row claims nothing; `parsed` is what decides.
    const out = summariseFiles(
      ["a.pdf"],
      [row({ parsed: { good: false } })],
      reconcile,
    );
    expect(out[0]).toEqual({
      kind: "failed",
      reconCode: "toy_bad",
      detail: "not good",
    });
  });

  it("reports an attempt that transcribed nothing using the stored row", () => {
    const out = summariseFiles(
      ["a.pdf"],
      [row({ parsed: null, reconCode: "transport_failed", detail: "timeout" })],
      reconcile,
    );
    expect(out[0]).toEqual({
      kind: "failed",
      reconCode: "transport_failed",
      detail: "timeout",
    });
  });

  it("prefers the NEWEST transcription regardless of the input order", () => {
    const out = summariseFiles(
      ["a.pdf"],
      [
        row({ parsedAt: "2026-09-02T00:00:00Z", parsed: { good: true } }),
        row({ parsedAt: "2026-09-01T00:00:00Z", parsed: { good: false } }),
      ],
      reconcile,
    );
    expect(out[0]?.kind).toBe("reconciled");
  });

  it("does not let a later transcription-free failure erase an earlier good parse", () => {
    // The two maps exist for this: a single map would leave the file counting as
    // neither reconciled nor unparsed, and it would silently vanish.
    const out = summariseFiles(
      ["a.pdf"],
      [
        row({ parsedAt: "2026-09-01T00:00:00Z", parsed: { good: true } }),
        row({ parsedAt: "2026-09-02T00:00:00Z", parsed: null, reconCode: "x" }),
      ],
      reconcile,
    );
    expect(out[0]?.kind).toBe("reconciled");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/statement-parse/file-status.test.ts`
Expected: FAIL — cannot resolve `@/lib/statement-parse/file-status`.

- [ ] **Step 3: Write the generic summariser**

Create `lib/statement-parse/file-status.ts`, moving the body of `summariseParsedFiles`
verbatim and parameterising the statement type and the reconcile function:

```ts
/**
 * The single definition of "what state is this file in", derived from append-only parsed
 * rows — generic over the statement type so the bank and CIS sides share one copy.
 *
 * Pure: no database, no network. What a second copy would drift about is whether to
 * re-send a customer's financial document to a third-party processor, so there is one.
 *
 * ⚠️ Reconciliation is RE-DERIVED, never read off a stored `outcome` column. Only a
 * `reconcile*` function can mint a `Reconciled<T>`, and that brand cannot survive a round
 * trip through jsonb — a stored outcome is a snapshot from whenever the row was written,
 * not a live guarantee. The gate's logic may have changed since, or the row may be wrong.
 */

import type { ReconOutcome, Reconciled } from "@/lib/statement-parse/types";

/** The parsed-row fields this summariser needs. Both parsed-store record types satisfy it. */
export interface ParsedFileRecord<T> {
  filePath: string;
  reconCode: string | null;
  detail: string | null;
  parsed: T | null;
  parsedAt: string;
}

/** One file's state. `no_file` is a stored entry that carries no path. */
export type FileParseStatus<T> =
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | { kind: "reconciled"; statement: Reconciled<T> }
  | { kind: "failed"; reconCode: string | null; detail: string | null };

/**
 * Summarise every file, index-aligned with `filePaths`.
 *
 * `filePaths` accepts null entries because a stored file entry's path is optional. Such a
 * file can never be signed or transmitted, so it gets its own `no_file` kind rather than
 * being dropped — dropping it would shift every later index and pair a file's index with
 * a different file's path, which in a parse route means transmitting the WRONG document
 * under the right path.
 */
export function summariseFiles<T>(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedFileRecord<T>[],
  reconcile: (statement: T) => ReconOutcome<T, string>,
): FileParseStatus<T>[] {
  // Self-sufficient rather than trusting the caller's ORDER BY: parsedAt is on the record
  // for exactly this decision. ISO-8601 UTC from timestamptz, so lexicographic ordering
  // is chronological. A sort living in a sibling file is not a guarantee this function can
  // rely on — if it were ever flipped, an OLDER transcription would win for every file.
  //
  // The two maps are deliberately separate: `latestRow` answers "was this attempted at
  // all", while `latestParsed` answers "what is the newest actual transcription". A single
  // map would let a later parsed-null failure erase an earlier good attempt, and the file
  // would then count as neither reconciled nor unparsed — silently vanishing.
  const latestRow = new Map<string, ParsedFileRecord<T>>();
  const latestParsed = new Map<string, T>();
  for (const row of [...rows].sort((a, b) =>
    a.parsedAt.localeCompare(b.parsedAt),
  )) {
    latestRow.set(row.filePath, row);
    if (row.parsed) latestParsed.set(row.filePath, row.parsed);
  }

  return filePaths.map((path) => {
    if (!path) return { kind: "no_file" };

    const parsed = latestParsed.get(path);
    if (parsed) {
      const outcome = reconcile(parsed);
      if (outcome.status === "reconciled") {
        return { kind: "reconciled", statement: outcome.statement };
      }
      // Prefer the LIVE issue over the stored code, for the same reason the status is
      // re-derived at all: the stored one describes an older run of the gate.
      const first = outcome.issues[0];
      return {
        kind: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
      };
    }

    const row = latestRow.get(path);
    if (!row) return { kind: "unparsed" };
    // Attempted, but nothing ever transcribed (transport failure, unreadable file,
    // invalid response). The stored row is the only record of what went wrong.
    return { kind: "failed", reconCode: row.reconCode, detail: row.detail };
  });
}
```

- [ ] **Step 4: Re-express the bank summariser over it**

In `lib/bank-statements/parsed-status.ts`, replace the `FileParseStatus` type and the
`summariseParsedFiles` body with an alias and a delegation, keeping every export name and
signature. Leave `assessBatchForGrouping`, `BatchGroupingVerdict` and `BatchUnchainedReason`
exactly as they are — they read balances and periods, so they are bank-specific and have no
CIS meaning.

```ts
import {
  type FileParseStatus as GenericFileParseStatus,
  summariseFiles,
} from "@/lib/statement-parse/file-status";

/**
 * One bank file's state. An alias of the generic form — the shared summariser now lives in
 * lib/statement-parse/file-status.ts so the CIS side can use the same rules rather than a
 * second copy of them.
 */
export type FileParseStatus = GenericFileParseStatus<ParsedBankStatement>;

/** Summarise every file in a batch, index-aligned with `filePaths`. */
export function summariseParsedFiles(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedStatementRecord[],
): FileParseStatus[] {
  return summariseFiles(filePaths, rows, reconcileBankStatement);
}
```

- [ ] **Step 5: Run both test files to verify nothing regressed**

Run: `npx vitest run lib/statement-parse/file-status.test.ts lib/bank-statements/parsed-status.test.ts`
Expected: PASS — and `parsed-status.test.ts` must pass **with no edits to it**. If it needed
an edit, the extraction changed behaviour: revert and redo.

- [ ] **Step 6: Typecheck the call sites and commit**

Run: `npm run typecheck`
Expected: clean. `FileParseStatus["kind"]` in `lib/admin/bank-parse-view.ts` still resolves
through the alias.

```bash
git add lib/statement-parse/file-status.ts lib/statement-parse/file-status.test.ts lib/bank-statements/parsed-status.ts
git commit -m "refactor(parse): share the per-file status summariser across document types"
```

---

### Task 4: `CIS_RESPONSE_JSON_SCHEMA`, derived from the zod schema

**Files:**
- Modify: `lib/statement-parse/cis-statement.ts`, `lib/statement-parse/response-schema.ts`
- Test: `lib/statement-parse/response-schema.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `cisResponseSchema` exported from `cis-statement.ts`;
  `CIS_RESPONSE_JSON_SCHEMA: Record<string, unknown>` exported from `response-schema.ts`.
  `BANK_RESPONSE_JSON_SCHEMA` keeps its name and value.

- [ ] **Step 1: Write the failing test**

Append to `lib/statement-parse/response-schema.test.ts`:

```ts
describe("CIS_RESPONSE_JSON_SCHEMA", () => {
  const props = (CIS_RESPONSE_JSON_SCHEMA as { properties: Record<string, unknown> })
    .properties;

  it("describes every field the CIS response carries", () => {
    expect(Object.keys(props).sort()).toEqual(
      [
        "amountDeducted",
        "amountLiableToDeduction",
        "contractorName",
        "costOfMaterials",
        "deductionRate",
        "employerRef",
        "grossAmountPaid",
        "periodEnd",
        "unreadable",
      ].sort(),
    );
  });

  it("types every amount as a STRING, never a number", () => {
    // A JSON number becomes an IEEE-754 double the instant it is parsed, which would
    // destroy the exact-integer-pence guarantee the deduction gate's ±1p tolerance
    // depends on.
    for (const field of [
      "grossAmountPaid",
      "costOfMaterials",
      "amountLiableToDeduction",
      "amountDeducted",
      "deductionRate",
    ]) {
      expect(JSON.stringify(props[field])).not.toContain('"number"');
      expect(JSON.stringify(props[field])).toContain('"string"');
    }
  });

  it("emits anyOf for nullable fields, never a type ARRAY", () => {
    // Not cosmetic: an array-valued `type` is on Anthropic's published list of
    // constructs structured outputs do NOT support, so the API rejects it. zod emitted
    // anyOf through 4.4.x and switched to the array form in 4.5 — which turned a
    // dependency bump into a silently broken parse.
    expect(JSON.stringify(CIS_RESPONSE_JSON_SCHEMA)).not.toMatch(
      /"type":\s*\[/,
    );
    expect(JSON.stringify(props.contractorName)).toContain("anyOf");
  });

  it("closes every object to additional properties", () => {
    expect(
      (CIS_RESPONSE_JSON_SCHEMA as { additionalProperties?: unknown })
        .additionalProperties,
    ).toBe(false);
  });

  it("carries no top-level $schema keyword", () => {
    expect(CIS_RESPONSE_JSON_SCHEMA).not.toHaveProperty("$schema");
  });

  it("is deep-frozen, so no caller can reopen an amount to number", () => {
    expect(Object.isFrozen(CIS_RESPONSE_JSON_SCHEMA)).toBe(true);
    expect(Object.isFrozen(props.grossAmountPaid)).toBe(true);
  });
});
```

Update that file's import to `import { BANK_RESPONSE_JSON_SCHEMA, CIS_RESPONSE_JSON_SCHEMA } from "@/lib/statement-parse/response-schema";`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/statement-parse/response-schema.test.ts`
Expected: FAIL — `CIS_RESPONSE_JSON_SCHEMA` is not exported.

- [ ] **Step 3: Export the zod schema**

In `lib/statement-parse/cis-statement.ts`, change `const cisResponseSchema = z.object({`
to `export const cisResponseSchema = z.object({` and add a line to its comment:

```ts
/**
 * The response shape we ask the model for and then validate.
 *
 * Exported because lib/statement-parse/response-schema.ts DERIVES the structured-output
 * JSON Schema from it — so the two documents can never disagree, and the
 * amounts-are-strings rule holds by construction rather than by someone remembering it.
 */
```

- [ ] **Step 4: Parameterise the schema builder**

In `lib/statement-parse/response-schema.ts`: import `cisResponseSchema`, give `buildSchema`
a parameter, and export both constants.

```ts
import { cisResponseSchema } from "@/lib/statement-parse/cis-statement";

// Derived from zod's own declared signature rather than a hand-named zod type, so a zod
// major cannot silently widen what we pass here.
//
// ⚠️ The explicit `<z.core.$ZodType>` instantiation is REQUIRED, not decoration.
// `z.toJSONSchema` is overloaded — a generic schema-accepting signature and a
// registry-accepting one — and TypeScript's `Parameters<>` resolves only the LAST
// overload, the registry one, so the bare `Parameters<typeof z.toJSONSchema>[0]` fails
// with TS2740 against zod ^4.5.2. Instantiating the generic pins the schema overload
// (the registry one has no type parameter list to instantiate). Do NOT "simplify" this to
// `source: z.core.$ZodType`: that compiles, but it stops deriving from the overload's
// declared parameter shape, which is the whole point.
function buildSchema(
  source: Parameters<typeof z.toJSONSchema<z.core.$ZodType>>[0],
): Record<string, unknown> {
  const schema = z.toJSONSchema(source, {
    io: "input",
    reused: "inline",
  }) as Record<string, unknown>;

  delete schema.$schema;
  expandTypeArrays(schema);
  closeObjects(schema);
  deepFreeze(schema);
  return schema;
}

export const BANK_RESPONSE_JSON_SCHEMA: Record<string, unknown> =
  buildSchema(bankResponseSchema);

/**
 * The CIS equivalent, derived the same way. Every note on the bank constant applies —
 * in particular that the three post-processing steps above are what make this safe to
 * send, and hand-writing a second schema would step straight back into the zod 4.5
 * `type: []` regression the expandTypeArrays header records.
 */
export const CIS_RESPONSE_JSON_SCHEMA: Record<string, unknown> =
  buildSchema(cisResponseSchema);
```

Also update the module header: it currently says "The structured-output JSON schema for a
bank-statement parse" — make it plural and name both.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/statement-parse/response-schema.test.ts lib/statement-parse/cis-statement.test.ts`
Expected: PASS, bank assertions included.

⚠️ If `tsc` reports a circular import, check the direction: `cis-statement.ts` imports only
`./money`, `./protocol` and `./types`, so `response-schema.ts → cis-statement.ts` adds no
cycle. A cycle means something else changed.

- [ ] **Step 6: Commit**

```bash
git add lib/statement-parse/cis-statement.ts lib/statement-parse/response-schema.ts lib/statement-parse/response-schema.test.ts
git commit -m "feat(parse): derive the CIS structured-output schema from its zod schema"
```

---

### Task 5: `sendCisStatementForParse`

**Files:**
- Modify: `lib/anthropic/parse-statement.ts`
- Test: `lib/anthropic/parse-statement.test.ts`

**Interfaces:**
- Consumes: `buildCisStatementPrompt`, `CIS_RESPONSE_JSON_SCHEMA` (Task 4).
- Produces: `function sendCisStatementForParse(input: SendInput): Promise<TransportResult>`.
  `sendStatementForParse`'s signature, name and behaviour are unchanged. `PARSE_MODEL`,
  `MessageCreator` and `TransportResult` are unchanged.

- [ ] **Step 1: Write the failing test**

Append to `lib/anthropic/parse-statement.test.ts`:

```ts
describe("sendCisStatementForParse", () => {
  const bytes = new Uint8Array([1, 2, 3]);

  /** Capture the request the transport would send, and return a usable final message. */
  function capturingClient() {
    const seen: Record<string, unknown>[] = [];
    const client = async (params: unknown) => {
      seen.push(params as Record<string, unknown>);
      return {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "{}" }],
        usage: { input_tokens: 1, output_tokens: 2 },
      };
    };
    return { seen, client };
  }

  it("sends the CIS prompt and the CIS schema, not the bank ones", async () => {
    const { seen, client } = capturingClient();
    const result = await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result.ok).toBe(true);

    const body = JSON.stringify(seen[0]);
    // The CIS prompt's own words — a bank prompt carries none of these.
    expect(body).toContain("CIS payment and deduction statement");
    expect(body).toContain("costOfMaterials");
    // And never a transaction list, which only the bank shape asks for.
    expect(body).not.toContain("transactions");
  });

  it("forbids transcribing the subcontractor's identity", async () => {
    // The one instruction whose regression is a materially larger disclosure than a
    // wrong figure — and unlike a wrong figure, nothing downstream would notice. We
    // already hold UTR and NI as pgcrypto ciphertext, so re-deriving them buys nothing
    // (UK GDPR Art. 5(1)(c)).
    const { seen, client } = capturingClient();
    await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    const body = JSON.stringify(seen[0]);
    expect(body).toContain("DO NOT transcribe the subcontractor's Unique Taxpayer Reference");
  });

  it("sends no sampling parameter", async () => {
    const { seen, client } = capturingClient();
    await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(seen[0]).not.toHaveProperty("temperature");
    expect(seen[0]).not.toHaveProperty("top_p");
    expect(seen[0]).not.toHaveProperty("top_k");
  });

  it("refuses an unsupported file type without calling the model", async () => {
    const { seen, client } = capturingClient();
    const result = await sendCisStatementForParse({
      bytes,
      mime: "text/csv",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result).toEqual({ ok: false, error: "Unsupported file type: text/csv" });
    expect(seen).toHaveLength(0);
  });
});
```

Add `sendCisStatementForParse` to that file's import list.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/anthropic/parse-statement.test.ts`
Expected: FAIL — `sendCisStatementForParse` is not exported.

- [ ] **Step 3: Extract the core and add the CIS door**

In `lib/anthropic/parse-statement.ts`: add the two imports, rename the existing exported
function's body into a private `sendForParse` taking `prompt` and `schema`, and expose two
thin wrappers.

```ts
import { buildCisStatementPrompt } from "@/lib/statement-parse/cis-statement";
import {
  BANK_RESPONSE_JSON_SCHEMA,
  CIS_RESPONSE_JSON_SCHEMA,
} from "@/lib/statement-parse/response-schema";

/** A document type's own instruction and response constraint, paired at one call site. */
interface ParseRequest extends SendInput {
  prompt: string;
  schema: Record<string, unknown>;
}

/**
 * The shared send. Everything about the MODEL — pinning, the token ceiling, effort,
 * document encoding, stop-reason handling, truncation, usage — lives here once, so the
 * two document types cannot drift on any of it. What differs between them is exactly the
 * two fields `ParseRequest` adds.
 */
async function sendForParse(input: ParseRequest): Promise<TransportResult> {
  // ...the existing body of sendStatementForParse, verbatim, with the two literals
  // replaced: `schema: input.schema` and `{ type: "text", text: input.prompt }`.
}

/**
 * Send one BANK statement for transcription. Returns raw model text — NOT a parsed or
 * reconciled statement. The caller passes the text to parseBankStatementResponse.
 */
export async function sendStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  return sendForParse({
    ...input,
    prompt: buildBankStatementPrompt(),
    schema: BANK_RESPONSE_JSON_SCHEMA,
  });
}

/**
 * Send one CIS payment-and-deduction statement for transcription. Returns raw model text;
 * the caller passes it to parseCisStatementResponse.
 *
 * A separate named door rather than a parameter on the bank one: the bank call site is
 * live, and leaving its signature alone means this refactor cannot change what the
 * working path sends.
 */
export async function sendCisStatementForParse(
  input: SendInput,
): Promise<TransportResult> {
  return sendForParse({
    ...input,
    prompt: buildCisStatementPrompt(),
    schema: CIS_RESPONSE_JSON_SCHEMA,
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/anthropic/parse-statement.test.ts`
Expected: PASS — the pre-existing bank tests **unchanged**, plus the four new ones.

- [ ] **Step 5: Commit**

```bash
git add lib/anthropic/parse-statement.ts lib/anthropic/parse-statement.test.ts
git commit -m "feat(parse): add a CIS door to the statement-parse transport"
```

---

### Task 6: Resolve a CIS submission's parseable files

**Files:**
- Create: `lib/cis-documents/parse-target.ts`, `lib/cis-documents/parse-target.test.ts`

**Interfaces:**
- Consumes: `listCisFiles` from `lib/admin/files`; `getAdminSupabase` from `lib/admin/data`.
- Produces:
  - `interface CisParseFileTarget { path: string; name: string; type: string }`
  - `interface CisParseTarget { documentId: string; leadId: string | null; uploadToken: string; files: CisParseFileTarget[] }`
  - `type CisParseTargetResult = { ok: true; target: CisParseTarget } | { ok: false; reason: "not_found" | "read_failed" }`
  - `function getCisParseTarget(documentId: string): Promise<CisParseTargetResult>`

- [ ] **Step 1: Write the failing test**

Create `lib/cis-documents/parse-target.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));

const listCisFiles = vi.fn();
vi.mock("@/lib/admin/files", () => ({
  listCisFiles: (leadId: string, token: string) => listCisFiles(leadId, token),
}));

import { getCisParseTarget } from "@/lib/cis-documents/parse-target";

beforeEach(() => {
  maybeSingle.mockReset();
  listCisFiles.mockReset();
  listCisFiles.mockResolvedValue([]);
});

describe("getCisParseTarget", () => {
  it("reads the file list off the jsonb when it is populated", async () => {
    maybeSingle.mockResolvedValue({
      data: {
        id: "doc-1",
        lead_id: "lead-1",
        upload_token: "tok",
        files: [
          { name: "march.pdf", type: "application/pdf", size: 10, path: "lead-1/tok/march.pdf" },
        ],
      },
      error: null,
    });

    const result = await getCisParseTarget("doc-1");
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: "lead-1",
        uploadToken: "tok",
        files: [
          { path: "lead-1/tok/march.pdf", name: "march.pdf", type: "application/pdf" },
        ],
      },
    });
    // No listing needed when the jsonb answers — it also gives stable ordering.
    expect(listCisFiles).not.toHaveBeenCalled();
  });

  it("falls back to the bucket listing for a row written before the files column", async () => {
    // Not hypothetical: on quibo-live the ONLY submitted CIS document has an empty
    // jsonb, because it predates the 1 Sep 2026 column and no backfill is possible
    // (sizes live only on the storage objects).
    maybeSingle.mockResolvedValue({
      data: { id: "doc-1", lead_id: "lead-1", upload_token: "tok", files: [] },
      error: null,
    });
    listCisFiles.mockResolvedValue([
      { name: "april.pdf", path: "lead-1/tok/april.pdf" },
    ]);

    const result = await getCisParseTarget("doc-1");
    expect(listCisFiles).toHaveBeenCalledWith("lead-1", "tok");
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: "lead-1",
        uploadToken: "tok",
        // A listed object carries no MIME — the route resolves it from the fetch, and
        // buildStatementBlock refuses an unsupported one with a diagnostic.
        files: [{ path: "lead-1/tok/april.pdf", name: "april.pdf", type: "" }],
      },
    });
  });

  it("cannot list without a lead id, and says so with an empty file list", async () => {
    maybeSingle.mockResolvedValue({
      data: { id: "doc-1", lead_id: null, upload_token: "tok", files: [] },
      error: null,
    });
    const result = await getCisParseTarget("doc-1");
    expect(listCisFiles).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: null,
        uploadToken: "tok",
        files: [],
      },
    });
  });

  it("reports not_found for a missing document", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getCisParseTarget("nope")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("reports read_failed — NOT not_found — when the query errors", async () => {
    // Distinct on purpose: 404 tells the caller the submission does not exist, which
    // during a database blip is a confident lie.
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await getCisParseTarget("doc-1")).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });

  it("reports read_failed rather than throwing when the client rejects", async () => {
    maybeSingle.mockRejectedValue(new Error("network"));
    expect(await getCisParseTarget("doc-1")).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/cis-documents/parse-target.test.ts`
Expected: FAIL — cannot resolve `@/lib/cis-documents/parse-target`.

- [ ] **Step 3: Write the resolver**

Create `lib/cis-documents/parse-target.ts`:

```ts
/**
 * "Which files can be parsed for this CIS submission, and whose are they?"
 *
 * One module rather than route-local code, because the parse route and the lead page's
 * CIS card must agree on what an INDEX means — the route addresses a file by index, and a
 * card offering a different order would parse the wrong document under the right name.
 *
 * TWO SOURCES OF TRUTH, IN ORDER. `cis_documents.files` (added 1 Sep 2026) is preferred:
 * it is stable, ordered, and carries the MIME type. An EMPTY array means the row predates
 * that column, and the bucket listing is then authoritative — per that migration's own
 * note. No backfill is possible from the database alone, because sizes and types live only
 * on the storage objects.
 *
 * ⚠️ A listed object carries NO MIME type (`StoredFile` is `{name, path}`), so those files
 * come back with `type: ""`. The caller resolves it from the signed-URL response's
 * content-type and lets `buildStatementBlock` refuse anything unsupported — deliberately
 * no extension-guessing here, which would invent a fact about a customer's document.
 */

import { getAdminSupabase } from "@/lib/admin/data";
import { listCisFiles } from "@/lib/admin/files";

/** One parseable file. `type` is "" when it came from a bucket listing. */
export interface CisParseFileTarget {
  path: string;
  name: string;
  type: string;
}

export interface CisParseTarget {
  documentId: string;
  leadId: string | null;
  uploadToken: string;
  files: CisParseFileTarget[];
}

/**
 * `read_failed` is kept distinct from `not_found` for the same reason the parsed-rows read
 * returns null rather than []: answering 404 during a database blip is a confident lie
 * about a submission that exists.
 */
export type CisParseTargetResult =
  | { ok: true; target: CisParseTarget }
  | { ok: false; reason: "not_found" | "read_failed" };

/** Stored jsonb file entry — mirrors bank_statement_uploads.files. */
interface StoredFileEntry {
  name?: unknown;
  type?: unknown;
  path?: unknown;
}

export async function getCisParseTarget(
  documentId: string,
): Promise<CisParseTargetResult> {
  let row: Record<string, unknown> | null;
  try {
    const { data, error } = await getAdminSupabase()
      .from("cis_documents")
      .select("id, lead_id, upload_token, files")
      .eq("id", documentId)
      .maybeSingle();
    if (error) {
      console.error("[cis-parse] cis_documents read failed", error.message);
      return { ok: false, reason: "read_failed" };
    }
    row = (data as Record<string, unknown> | null) ?? null;
  } catch (err) {
    console.error(
      "[cis-parse] unexpected failure reading cis_documents",
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false, reason: "read_failed" };
  }

  if (!row) return { ok: false, reason: "not_found" };

  const leadId = (row.lead_id as string | null) ?? null;
  const uploadToken = String(row.upload_token ?? "");
  const stored = Array.isArray(row.files)
    ? (row.files as StoredFileEntry[])
    : [];

  if (stored.length > 0) {
    return {
      ok: true,
      target: {
        documentId: String(row.id),
        leadId,
        uploadToken,
        files: stored.map((f, i) => ({
          path: typeof f.path === "string" ? f.path : "",
          name: typeof f.name === "string" ? f.name : `File ${i + 1}`,
          type: typeof f.type === "string" ? f.type : "",
        })),
      },
    };
  }

  // Pre-1-Sep row: the bucket is authoritative. Needs both halves of the prefix, so a
  // row with no lead id simply has no listable files.
  const listed =
    leadId && uploadToken ? await listCisFiles(leadId, uploadToken) : [];

  return {
    ok: true,
    target: {
      documentId: String(row.id),
      leadId,
      uploadToken,
      files: listed.map((f) => ({ path: f.path, name: f.name, type: "" })),
    },
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/cis-documents/parse-target.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/cis-documents/parse-target.ts lib/cis-documents/parse-target.test.ts
git commit -m "feat(parse): resolve a CIS submission's parseable files"
```

---

### Task 7: The route

**Files:**
- Create: `app/api/admin/cis-documents/[documentId]/parse/route.ts`,
  `app/api/admin/cis-documents/[documentId]/parse/route.test.ts`

**Interfaces:**
- Consumes: `requireAdminApi`, `logAdminAction`, `AI_PARSE_ENABLED`, `readEnv`,
  `createSignedUrl` (`lib/admin/files`), `getCisParseTarget` (Task 6),
  `recordParsedCisStatement` / `getParsedCisStatementsForDocument` (Task 2),
  `summariseFiles` (Task 3), `sendCisStatementForParse` (Task 5),
  `parseCisStatementResponse` / `reconcileCisStatement` (existing library).
- Produces: `POST` handler and `interface FileReport { path: string; outcome: "reconciled" | "failed"; reconCode: string | null; detail: string | null; stored: boolean }` — the same
  shape the bank route returns, so the shared runner reads both.

- [ ] **Step 1: Write the failing test**

Create `app/api/admin/cis-documents/[documentId]/parse/route.test.ts`. Mirror the bank
route test's mocking idiom exactly — hoisted state, a getter over the flag, and a sentinel
rows fixture:

```ts
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate, the flag, the env reader, the audit writer, the transport, the persistence
 * layer, the file resolver, the summariser and the parse/reconcile library are all
 * mocked. What is left under test is the route's OWN ordering and fail-closed contract,
 * the index-selects-one-file contract, and the re-transmission guard.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  aiParseEnabled: true,
  apiKey: "sk-ant-test" as string | undefined,
  recorded: true,
}));

const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { userId: PROFILE.id, profile: PROFILE } }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
  },
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendCisStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  PARSE_MODEL: "claude-opus-5-test",
  sendCisStatementForParse: (input: unknown) => sendCisStatementForParse(input),
}));

const recordParsedCisStatement = vi.fn(async (_row: unknown) => true);
const ROWS_FIXTURE = [{ sentinel: "rows-fixture" }] as unknown[];
const getParsedCisStatementsForDocument = vi.fn(
  async (_id: string) => ROWS_FIXTURE,
);
vi.mock("@/lib/cis-documents/parsed-store", () => ({
  recordParsedCisStatement: (row: unknown) => recordParsedCisStatement(row),
  getParsedCisStatementsForDocument: (id: string) =>
    getParsedCisStatementsForDocument(id),
}));

const getCisParseTarget = vi.fn();
vi.mock("@/lib/cis-documents/parse-target", () => ({
  getCisParseTarget: (id: string) => getCisParseTarget(id),
}));

const createSignedUrl = vi.fn();
vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: (bucket: string, path: string) =>
    createSignedUrl(bucket, path),
}));

const summariseFiles = vi.fn((_p?: unknown, _r?: unknown, _f?: unknown) => [
  { kind: "unparsed" },
]);
vi.mock("@/lib/statement-parse/file-status", () => ({
  summariseFiles: (p: unknown, r: unknown, f: unknown) =>
    summariseFiles(p as never, r as never, f as never),
}));

const parseCisStatementResponse = vi.fn();
const reconcileCisStatement = vi.fn();
vi.mock("@/lib/statement-parse/cis-statement", () => ({
  parseCisStatementResponse: (raw: string) => parseCisStatementResponse(raw),
  reconcileCisStatement: (s: unknown) => reconcileCisStatement(s),
}));

import { POST } from "@/app/api/admin/cis-documents/[documentId]/parse/route";

function target(files: { path: string; name: string; type: string }[]) {
  return {
    ok: true,
    target: {
      documentId: "doc-1",
      leadId: "lead-1",
      uploadToken: "tok",
      files,
    },
  };
}

const PDF = {
  path: "lead-1/tok/march.pdf",
  name: "march.pdf",
  type: "application/pdf",
};

function callPostRaw(body: string | undefined, documentId = "doc-1") {
  const req = new Request(
    `http://localhost/api/admin/cis-documents/${documentId}/parse`,
    { method: "POST", body },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ documentId }),
  }) as unknown as Promise<Response>;
}

const callPost = (index: number) => callPostRaw(JSON.stringify({ index }));

function stubFetch(byUrl: Record<string, Uint8Array>, contentType = "application/pdf") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const bytes = byUrl[url];
      if (!bytes) return { ok: false } as unknown as Response;
      return {
        ok: true,
        headers: new Headers({ "content-type": contentType }),
        arrayBuffer: async () => bytes.buffer,
      } as unknown as Response;
    }),
  );
}

beforeEach(() => {
  state.gateOk = true;
  state.aiParseEnabled = true;
  state.apiKey = "sk-ant-test";
  state.recorded = true;

  logAdminAction.mockClear();
  logAdminAction.mockImplementation(async () => state.recorded);
  sendCisStatementForParse.mockReset();
  recordParsedCisStatement.mockClear();
  recordParsedCisStatement.mockImplementation(async () => true);
  getCisParseTarget.mockReset();
  getCisParseTarget.mockResolvedValue(target([PDF]));
  getParsedCisStatementsForDocument.mockReset();
  getParsedCisStatementsForDocument.mockImplementation(async () => ROWS_FIXTURE);
  summariseFiles.mockReset();
  summariseFiles.mockReturnValue([{ kind: "unparsed" }]);
  parseCisStatementResponse.mockReset();
  reconcileCisStatement.mockReset();
  createSignedUrl.mockReset();
  createSignedUrl.mockResolvedValue("https://signed/march.pdf");
});

describe("POST /api/admin/cis-documents/[documentId]/parse — guards", () => {
  it("defers to the admin gate", async () => {
    state.gateOk = false;
    expect((await callPost(0)).status).toBe(403);
  });

  it("404s while AI_PARSE_ENABLED is off, transmitting nothing", async () => {
    state.aiParseEnabled = false;
    expect((await callPost(0)).status).toBe(404);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("400s on malformed JSON", async () => {
    const res = await callPostRaw("not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_body" });
  });

  it.each([
    ["missing", JSON.stringify({})],
    ["not a number", JSON.stringify({ index: "0" })],
    ["not an integer", JSON.stringify({ index: 1.5 })],
    ["negative", JSON.stringify({ index: -1 })],
  ])("400s when index is %s", async (_label, body) => {
    expect((await callPostRaw(body)).status).toBe(400);
  });

  it("400s on a non-boolean force, never coercing a truthy string", async () => {
    // A typo must not become a fresh, irreversible disclosure.
    const res = await callPostRaw(JSON.stringify({ index: 0, force: "yes" }));
    expect(res.status).toBe(400);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("503s when ANTHROPIC_API_KEY is empty", async () => {
    state.apiKey = "";
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
  });

  it("404s for an unknown document", async () => {
    getCisParseTarget.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await callPost(0)).status).toBe(404);
  });

  it("503s — not 404s — when the document read fails", async () => {
    getCisParseTarget.mockResolvedValue({ ok: false, reason: "read_failed" });
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "read_failed" });
  });

  it("400s for an index past the end of the file list", async () => {
    expect((await callPost(1)).status).toBe(400);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("400s when the submission has no parseable files at all", async () => {
    getCisParseTarget.mockResolvedValue(target([]));
    expect((await callPost(0)).status).toBe(400);
  });
});

describe("the re-transmission guard", () => {
  it("503s when the parsed rows cannot be read", async () => {
    // A refusal costs a retry; a wrong transmission cannot be recalled.
    getParsedCisStatementsForDocument.mockResolvedValue(null);
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "read_failed" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("409s rather than re-sending a file that already reconciled", async () => {
    summariseFiles.mockReturnValue([{ kind: "reconciled", statement: {} }]);
    const res = await callPost(0);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_reconciled" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  it("re-sends a reconciled file when force is explicitly true", async () => {
    summariseFiles.mockReturnValue([{ kind: "reconciled", statement: {} }]);
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    const res = await callPostRaw(JSON.stringify({ index: 0, force: true }));
    expect(res.status).toBe(200);
    expect(sendCisStatementForParse).toHaveBeenCalledTimes(1);
  });

  it("forwards the rows it read, not an array it invented", async () => {
    await callPost(0);
    expect(summariseFiles).toHaveBeenCalledWith(
      [PDF.path],
      ROWS_FIXTURE,
      expect.any(Function),
    );
  });
});

describe("audit before transmission", () => {
  it("withholds the transmission when the audit row cannot be written", async () => {
    state.recorded = false;
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "audit_unavailable" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("names the CIS bucket in the subject and carries no figure", async () => {
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    await callPost(0);
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "statements_parsed",
        subjectType: "file",
        subjectId: `cis-statements/${PDF.path}`,
        leadId: "lead-1",
        metadata: { mime: "application/pdf", model: "claude-opus-5-test" },
      }),
    );
  });
});

describe("outcomes", () => {
  beforeEach(() => {
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
  });

  it("records file_unavailable when the stored file cannot be read", async () => {
    createSignedUrl.mockResolvedValue(null);
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "file_unavailable",
    });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("records transport_failed with the transport's diagnostic", async () => {
    sendCisStatementForParse.mockResolvedValue({ ok: false, error: "boom" });
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "transport_failed",
      detail: "boom",
    });
  });

  it("records invalid_response when validation rejects the model's shape", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({
      ok: false,
      error: "grossAmountPaid was not a valid amount",
    });
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "invalid_response",
    });
  });

  it("stores the first issue when reconciliation fails, and still reports the parse", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 3, outputTokens: 4 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "unreconciled",
      statement: { a: 1 },
      issues: [
        {
          code: "liable_mismatch",
          detail: "liable ≠ gross − materials",
          discrepancyPence: 100,
        },
      ],
    });

    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "liable_mismatch",
      stored: true,
    });
    // A failed reconciliation is a finding, not an absence — the statement is stored.
    expect(recordParsedCisStatement).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "failed",
        reconCode: "liable_mismatch",
        parsed: { a: 1 },
        usage: { inputTokens: 3, outputTokens: 4 },
      }),
    );
  });

  it("stores and reports a reconciled statement", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    const res = await callPost(0);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      path: PDF.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      stored: true,
    });
  });

  it("reports stored:false when the row could not be written", async () => {
    // The document WAS transmitted; saying "reconciled" with no row behind it would be
    // a success claim the next reload contradicts.
    recordParsedCisStatement.mockResolvedValue(false);
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });
    expect(await (await callPost(0)).json()).toMatchObject({ stored: false });
  });

  it("takes the MIME from the response when the stored entry has none", async () => {
    // The bucket-listing fallback path: StoredFile carries no type.
    getCisParseTarget.mockResolvedValue(
      target([{ path: PDF.path, name: PDF.name, type: "" }]),
    );
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) }, "image/png");
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    await callPost(0);
    expect(sendCisStatementForParse).toHaveBeenCalledWith(
      expect.objectContaining({ mime: "image/png" }),
    );
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run "app/api/admin/cis-documents/[documentId]/parse/route.test.ts"`
Expected: FAIL — the route module does not exist.

- [ ] **Step 3: Write the route**

Create `app/api/admin/cis-documents/[documentId]/parse/route.ts`:

```ts
/**
 * POST /api/admin/cis-documents/[documentId]/parse — transcribe ONE CIS statement from a
 * submission.
 *
 * The CIS mirror of app/api/admin/bank-statements/[batchId]/parse/route.ts. Read that
 * header for the reasoning behind the shape; what follows is what differs.
 *
 * ---------------------------------------------------------------------------
 * ONE FILE PER REQUEST, AND NO BATCH-WIDE CHECK.
 * ---------------------------------------------------------------------------
 * One file per request for the same timeout reason as the bank route. But there is NO
 * `chain` sibling here and there should never be one: a CIS payment-and-deduction
 * statement carries no running balance, so consecutive statements have nothing to join
 * and a batch-wide verdict has no CIS meaning. Each statement's two printed identities
 * (liable = gross − materials, and deducted = liable × rate) are self-contained.
 *
 * ---------------------------------------------------------------------------
 * THE AUDIT ORDER, AND FAIL-CLOSED, ARE THE BANK ROUTE'S — DELIBERATELY.
 * ---------------------------------------------------------------------------
 * It logs BEFORE transmitting and refuses to transmit without an audit row, because the
 * transmission IS the disclosure and cannot be recalled. The action is the shared
 * `statements_parsed` with a `cis-statements/`-prefixed subject: the vocabulary lives only
 * in a column comment that is last-writer-wins and cannot append, so adding an action
 * means a migration restating the entire superset — and the bucket prefix already makes
 * the document class recoverable.
 *
 * ---------------------------------------------------------------------------
 * THE FILE LIST HAS TWO SOURCES, AND THE INDEX MEANS THE RESOLVER'S ORDER.
 * ---------------------------------------------------------------------------
 * getCisParseTarget prefers `cis_documents.files` and falls back to a bucket listing for
 * rows predating that column — which on quibo-live is the only submitted CIS document
 * there is. A listed object has no MIME, so this route resolves it from the signed-URL
 * response's content-type and lets buildStatementBlock refuse anything unsupported.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { createSignedUrl } from "@/lib/admin/files";
import {
  PARSE_MODEL,
  sendCisStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { getCisParseTarget } from "@/lib/cis-documents/parse-target";
import {
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "@/lib/cis-documents/parsed-store";
import { readEnv } from "@/lib/env";
import {
  parseCisStatementResponse,
  reconcileCisStatement,
} from "@/lib/statement-parse/cis-statement";
import { summariseFiles } from "@/lib/statement-parse/file-status";

export const dynamic = "force-dynamic";

/** Outcome of parsing the one requested file. Mirrors the bank route's FileReport so one
 * client component can drive both. */
export interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  /** Whether the row was actually written. False means the document WAS transmitted but
   * nothing persisted, so a reload will show this file as outstanding. */
  stored: boolean;
}

/** Validate `index`. Missing, non-integer and negative fail identically, before any read. */
function readIndex(
  body: unknown,
): { ok: true; index: number } | { ok: false; error: string } {
  const index = (body as { index?: unknown } | null)?.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return { ok: false, error: "index must be a non-negative integer" };
  }
  return { ok: true, index };
}

/** Validate the optional `force` flag. Strict boolean, never coerced — a truthy string
 * silently meaning "yes" would turn a typo into a fresh, irreversible disclosure. */
function readForce(
  body: unknown,
): { ok: true; force: boolean } | { ok: false; error: string } {
  const force = (body as { force?: unknown } | null)?.force;
  if (force === undefined) return { ok: true, force: false };
  if (typeof force !== "boolean") {
    return { ok: false, error: "force must be a boolean" };
  }
  return { ok: true, force };
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ documentId: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // The transport's own gate. While off, the endpoint effectively does not exist.
  if (!AI_PARSE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const parsedIndex = readIndex(body);
  if (!parsedIndex.ok) {
    return NextResponse.json({ error: parsedIndex.error }, { status: 400 });
  }
  const { index } = parsedIndex;

  const parsedForce = readForce(body);
  if (!parsedForce.ok) {
    return NextResponse.json({ error: parsedForce.error }, { status: 400 });
  }
  const { force } = parsedForce;

  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const { documentId } = await context.params;
  const resolved = await getCisParseTarget(documentId);
  if (!resolved.ok) {
    // not_found and read_failed are kept apart: a 404 during a database blip is a
    // confident lie about a submission that exists.
    return resolved.reason === "not_found"
      ? NextResponse.json({ error: "not_found" }, { status: 404 })
      : NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const { target } = resolved;

  if (index >= target.files.length) {
    return NextResponse.json(
      {
        error: `index ${index} is out of range for a ${target.files.length}-file submission`,
      },
      { status: 400 },
    );
  }

  const file = target.files[index];

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // Before the signed URL, the audit row and the transmission, because what it prevents
  // is irreversible. The rule lives in the shared summariser so this route and the admin
  // card reach the same verdict.
  const rows = await getParsedCisStatementsForDocument(documentId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Conflating them would let a transient
    // blip authorise re-transmitting a statement that already parsed. This does block a
    // FIRST parse during an outage — the right direction.
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const statuses = summariseFiles(
    // `|| null`, not `?? null`: a stored jsonb entry can carry an EMPTY path, and "" must
    // reach the summariser as no_file rather than as a real path it could key a row on.
    // Such a file then fails at createSignedUrl below and is recorded file_unavailable,
    // which is the honest outcome — it cannot be signed or transmitted.
    target.files.map((f) => f.path || null),
    rows,
    reconcileCisStatement,
  );
  if (statuses[index]?.kind === "reconciled" && !force) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing.
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `cis-statements/${file.path}`,
      leadId: target.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json({ error: "already_reconciled" }, { status: 409 });
  }

  /** Record and report a failure for the requested file. */
  const fail = async (
    reconCode: string,
    detail: string,
  ): Promise<FileReport> => {
    const stored = await recordParsedCisStatement({
      documentId,
      leadId: target.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: null,
      model: PARSE_MODEL,
      usage: null,
    });
    return { path: file.path, outcome: "failed", reconCode, detail, stored };
  };

  const url = await createSignedUrl("cis-statements", file.path);
  if (!url) {
    return NextResponse.json(
      await fail("file_unavailable", "Could not read the stored file."),
    );
  }

  const response = await fetch(url);
  if (!response.ok) {
    return NextResponse.json(
      await fail("file_unavailable", "Could not read the stored file."),
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  // The stored entry's type when we have one; otherwise what storage served it as. No
  // extension guessing — buildStatementBlock refuses an unsupported type with a
  // diagnostic, which is better than inventing a fact about a customer's document.
  const mime =
    file.type || response.headers.get("content-type")?.split(";")[0] || "";

  // Log BEFORE transmitting, and fail closed. See the header.
  const recorded = await logAdminAction({
    action: "statements_parsed",
    actor: profile,
    subjectType: "file",
    subjectId: `cis-statements/${file.path}`,
    leadId: target.leadId,
    // Metadata: type and model. NEVER contents or a transcribed figure. No size here —
    // the listing fallback has none, and a sometimes-absent field reads as a bug.
    metadata: { mime, model: PARSE_MODEL },
  });
  if (!recorded) {
    console.error(
      "[audit] CIS parse withheld — audit row could not be written",
      { actor: profile.email, path: file.path },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const sent = await sendCisStatementForParse({ bytes, mime, apiKey });
  if (!sent.ok) {
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `cis-statements/${file.path}`,
      leadId: target.leadId,
      outcome: "failed",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json(await fail("transport_failed", sent.error));
  }

  const parsed = parseCisStatementResponse(sent.text);
  if (!parsed.ok) {
    return NextResponse.json(await fail("invalid_response", parsed.error));
  }

  const outcome = reconcileCisStatement(parsed.value);
  if (outcome.status === "unreconciled") {
    const first = outcome.issues[0];
    const reconCode = first?.code ?? null;
    const detail = first?.detail ?? null;
    // A failed reconciliation is a FINDING: the statement is stored, because the
    // discrepancy is usually what lets someone find the misread.
    const stored = await recordParsedCisStatement({
      documentId,
      leadId: target.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: outcome.statement,
      model: PARSE_MODEL,
      usage: sent.usage,
    });
    return NextResponse.json({
      path: file.path,
      outcome: "failed",
      reconCode,
      detail,
      stored,
    } satisfies FileReport);
  }

  const stored = await recordParsedCisStatement({
    documentId,
    leadId: target.leadId,
    filePath: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: outcome.statement,
    model: PARSE_MODEL,
    usage: sent.usage,
  });

  return NextResponse.json({
    path: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    stored,
  } satisfies FileReport);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run "app/api/admin/cis-documents/[documentId]/parse/route.test.ts"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "app/api/admin/cis-documents/[documentId]/parse"
git commit -m "feat(parse): add the admin CIS statement parse route"
```

---

### Task 8: The client-safe view, and the lead-detail wiring

**Files:**
- Create: `lib/admin/parse-view.ts`, `lib/admin/cis-parse-view.ts`,
  `lib/admin/cis-parse-view.test.ts`
- Modify: `lib/admin/bank-parse-view.ts`, `lib/admin/lead-detail.ts`
- Test: `lib/admin/lead-detail.test.ts`

**Interfaces:**
- Consumes: `FileParseStatus` (Task 3), `getParsedCisStatementsForDocument` (Task 2),
  `getCisParseTarget` (Task 6).
- Produces:
  - `interface ParseFileView { path: string | null; name: string; status: "no_file" | "unparsed" | "reconciled" | "failed"; reconCode: string | null; detail: string | null }`
  - `interface CisDocumentParse { documentId: string; files: ParseFileView[]; readFailed: boolean }`
  - `function toCisParseFiles(files, statuses): ParseFileView[]`
  - `function loadCisDocumentParse(documentId: string): Promise<CisDocumentParse>`
  - `CisDocSummary` gains `parse: CisDocumentParse | null`.
  - `BankParseFile` becomes `type BankParseFile = ParseFileView` — every existing import
    keeps working.

- [ ] **Step 1: Write the failing test**

Create `lib/admin/cis-parse-view.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { toCisParseFiles } from "@/lib/admin/cis-parse-view";

describe("toCisParseFiles", () => {
  it("never lets a transcription cross to the client", () => {
    // THE PRIVACY BOUNDARY. A reconciled status carries the whole transcribed statement
    // — every figure — and props cross to the browser. The staff member who needs the
    // figures opens the source document through FileLink, which mints a 60s signed URL
    // and writes a file_opened audit row.
    const out = toCisParseFiles(
      [{ path: "p.pdf", name: "march.pdf", type: "application/pdf" }],
      [
        {
          kind: "reconciled",
          statement: { grossPence: 500_000, deductedPence: 100_000 } as never,
        },
      ],
    );
    expect(out).toEqual([
      {
        path: "p.pdf",
        name: "march.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
    ]);
    expect(JSON.stringify(out)).not.toContain("500000");
    expect(JSON.stringify(out)).not.toContain("grossPence");
  });

  it("carries a failure's code and detail, which is what makes it actionable", () => {
    expect(
      toCisParseFiles(
        [{ path: "p.pdf", name: "march.pdf", type: "application/pdf" }],
        [{ kind: "failed", reconCode: "liable_mismatch", detail: "off by £1" }],
      ),
    ).toEqual([
      {
        path: "p.pdf",
        name: "march.pdf",
        status: "failed",
        reconCode: "liable_mismatch",
        detail: "off by £1",
      },
    ]);
  });

  it("never compacts, so an index still selects the same file", () => {
    const out = toCisParseFiles(
      [
        { path: "", name: "broken.pdf", type: "" },
        { path: "b.pdf", name: "april.pdf", type: "application/pdf" },
      ],
      [{ kind: "no_file" }, { kind: "unparsed" }],
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.path).toBeNull();
    expect(out[1]?.name).toBe("april.pdf");
  });

  it("defaults a missing status to no_file rather than assuming unparsed", () => {
    // "Unparsed" would invite a transmission for a file we know nothing about.
    const out = toCisParseFiles(
      [{ path: "a.pdf", name: "a.pdf", type: "application/pdf" }],
      [],
    );
    expect(out[0]?.status).toBe("no_file");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/admin/cis-parse-view.test.ts`
Expected: FAIL — cannot resolve `@/lib/admin/cis-parse-view`.

- [ ] **Step 3: Add the shared view type**

Create `lib/admin/parse-view.ts`:

```ts
/**
 * The per-file shape a parse runner receives — shared by the bank and CIS cards.
 *
 * ⚠️ This is a PRIVACY BOUNDARY, not just a convenience. A reconciled `FileParseStatus`
 * carries the whole transcribed statement, and props cross to the browser. Only the
 * operator-facing summary belongs here: the transcription has no use in this UI, and the
 * staff member who needs the figures can open the source document through FileLink, which
 * mints a 60s signed URL and writes a `file_opened` audit row.
 */

/** One file as a runner sees it. Never holds a transcription. */
export interface ParseFileView {
  /** Null when the stored entry carries no path — that file cannot be parsed. */
  path: string | null;
  name: string;
  status: "no_file" | "unparsed" | "reconciled" | "failed";
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY name a transcribed figure — that is what makes a
   * failure actionable, and the staff member reading it is already entitled to the
   * source document.
   */
  detail: string | null;
}
```

In `lib/admin/bank-parse-view.ts`, replace the `BankParseFile` interface with an alias and
keep everything else:

```ts
import type { ParseFileView } from "@/lib/admin/parse-view";

/** One bank file as the runner sees it. An alias — the shape is shared with the CIS card,
 * and the privacy note now lives on ParseFileView. */
export type BankParseFile = ParseFileView;
```

- [ ] **Step 4: Write the CIS view**

Create `lib/admin/cis-parse-view.ts`:

```ts
/**
 * Narrow a CIS submission's files + parse statuses to the shape the runner receives, and
 * load that view for one submission.
 *
 * The mapper is pure, so the privacy boundary (see lib/admin/parse-view.ts) is testable
 * without a database or a render.
 */

import "server-only";
import type { ParseFileView } from "@/lib/admin/parse-view";
import {
  type CisParseFileTarget,
  getCisParseTarget,
} from "@/lib/cis-documents/parse-target";
import { getParsedCisStatementsForDocument } from "@/lib/cis-documents/parsed-store";
import { reconcileCisStatement } from "@/lib/statement-parse/cis-statement";
import {
  type FileParseStatus,
  summariseFiles,
} from "@/lib/statement-parse/file-status";
import type { ParsedCisStatement } from "@/lib/statement-parse/types";

/** A submission's files, plus whether their state could be read at all. */
export interface CisDocumentParse {
  documentId: string;
  files: ParseFileView[];
  /**
   * True when parsed_cis_statements could not be read. The runner then shows nothing and
   * offers no Parse button: without knowing what already reconciled, the only options are
   * to guess — which risks re-transmitting — or to say so. Mirrors the route's 503
   * `read_failed`.
   */
  readFailed: boolean;
}

/** Map files + statuses (index-aligned) to the client shape. Never compacts. */
export function toCisParseFiles(
  files: readonly CisParseFileTarget[],
  statuses: readonly FileParseStatus<ParsedCisStatement>[],
): ParseFileView[] {
  return files.map((file, i) => {
    // Default to no_file, never unparsed: "unparsed" would invite a transmission for a
    // file whose state we do not actually know.
    const status = statuses[i] ?? { kind: "no_file" as const };
    return {
      path: file.path || null,
      name: file.name || `File ${i + 1}`,
      status: status.kind,
      reconCode: status.kind === "failed" ? status.reconCode : null,
      detail: status.kind === "failed" ? status.detail : null,
    };
  });
}

/**
 * Load one submission's parse view.
 *
 * Resolves its files through the SAME resolver the route uses, so the card and the route
 * agree on what an index means — a card built from a different ordering would parse the
 * wrong document under the right name.
 */
export async function loadCisDocumentParse(
  documentId: string,
): Promise<CisDocumentParse> {
  const resolved = await getCisParseTarget(documentId);
  if (!resolved.ok) {
    return { documentId, files: [], readFailed: true };
  }

  const rows = await getParsedCisStatementsForDocument(documentId);
  if (rows === null) {
    return { documentId, files: [], readFailed: true };
  }

  const statuses = summariseFiles(
    resolved.target.files.map((f) => f.path || null),
    rows,
    reconcileCisStatement,
  );
  return {
    documentId,
    files: toCisParseFiles(resolved.target.files, statuses),
    readFailed: false,
  };
}
```

- [ ] **Step 5: Wire it into the lead-detail aggregator**

In `lib/admin/lead-detail.ts`, import `loadCisDocumentParse`, add `parse` to the
`CisDocSummary` interface, and populate it inside the existing `Promise.all` map:

```ts
  /**
   * The AI-parse view for this submission, or null when the transport is off — the card
   * must not render a control asserting a capability this environment lacks.
   *
   * NOTE the file list here and `files` below are resolved DIFFERENTLY on purpose:
   * `files` is a bucket listing (what FileLink needs), while `parse.files` comes from the
   * shared resolver the route uses, because an index has to mean the same thing in both.
   */
  parse: CisDocumentParse | null;
```

```ts
      parse: AI_PARSE_ENABLED ? await loadCisDocumentParse(String(d.id)) : null,
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/admin/cis-parse-view.test.ts lib/admin/lead-detail.test.ts`
Expected: PASS. `lead-detail.test.ts` may need its CIS fixtures extended with the new
field — that is an additive change to a test fixture, not a behaviour change.

- [ ] **Step 7: Typecheck and commit**

Run: `npm run typecheck`

```bash
git add lib/admin/parse-view.ts lib/admin/cis-parse-view.ts lib/admin/cis-parse-view.test.ts lib/admin/bank-parse-view.ts lib/admin/lead-detail.ts lib/admin/lead-detail.test.ts
git commit -m "feat(parse): load a CIS submission's parse view for the admin card"
```

---

### Task 9: One runner, two document types

**Files:**
- Create: `components/admin/ParseRunner.tsx`
- Modify: `components/admin/StatementParseRunner.tsx`
- Test: `components/admin/StatementParseRunner.test.tsx` (must pass **unchanged**)

**Interfaces:**
- Consumes: `ParseFileView` (Task 8).
- Produces: `function ParseRunner(props: { endpoint: string; chainEndpoint?: string; files: ParseFileView[]; readFailed: boolean }): JSX.Element`.
  `StatementParseRunner`'s own props (`batchId`, `files`, `readFailed`) are **unchanged**.

⚠️ **`chainEndpoint` is a string, not a callback.** A server component cannot pass a
function to a client component, so the bank's batch step has to be expressed as data.

- [ ] **Step 1: Move the runner body into a shared component**

Create `components/admin/ParseRunner.tsx` containing, verbatim from
`StatementParseRunner.tsx`: the `FileReport` interface, `LiveState`, `messageFor`,
`isOutstanding`, `FileRow`, `describe`, `detailText`, and the component body — with three
changes:

1. props become `{ endpoint, chainEndpoint, files, readFailed }`;
2. `fetch(\`/api/admin/bank-statements/${batchId}/parse\`)` becomes `fetch(endpoint)`;
3. the chain block runs **only when `chainEndpoint` is set**:

```tsx
    // The batch verdict is meaningless over anything less than the complete set, so it is
    // asked for once, at the end — not per file. Only the bank side has one: a CIS
    // statement carries no running balance, so there is nothing to chain.
    if (!stopRef.current && chainEndpoint) {
      try {
        const res = await fetch(chainEndpoint, { method: "POST" });
        const data = (await res.json().catch(() => null)) as {
          batch?: string;
        } | null;
        if (res.ok && data?.batch) setBatchVerdict(data.batch);
      } catch {
        // A missing verdict is not worth an error state: every per-file outcome is
        // already on screen and durable.
      }
    }
```

Keep the file header's two load-bearing sections (ONE FILE AT A TIME / IT SKIPS WHAT
ALREADY RECONCILED) and generalise their wording from "bank statement" to "statement".
Keep the `biome-ignore` on the index key and its explanation.

- [ ] **Step 2: Reduce `StatementParseRunner` to a wrapper**

Replace the body of `components/admin/StatementParseRunner.tsx` with:

```tsx
"use client";

/**
 * The bank-statement door onto ParseRunner: one batch's parse loop plus its batch-wide
 * chain check, from the Bank statements card on /admin/leads/[id].
 *
 * Kept as a named component with its original props so every call site and its tests are
 * untouched by the extraction — that is the proof the shared runner did not change what
 * the working bank path does.
 */

import { ParseRunner } from "@/components/admin/ParseRunner";
import type { BankParseFile } from "@/lib/admin/bank-parse-view";

export function StatementParseRunner({
  batchId,
  files,
  readFailed,
}: {
  batchId: string;
  files: BankParseFile[];
  readFailed: boolean;
}) {
  return (
    <ParseRunner
      endpoint={`/api/admin/bank-statements/${batchId}/parse`}
      chainEndpoint={`/api/admin/bank-statements/${batchId}/chain`}
      files={files}
      readFailed={readFailed}
    />
  );
}
```

- [ ] **Step 3: Run the existing bank runner tests to verify nothing regressed**

Run: `npx vitest run components/admin/StatementParseRunner.test.tsx`
Expected: PASS **with no edits to the test file**. If it needs an edit, the extraction
changed behaviour — revert and redo.

⚠️ If these tests fail with `Cannot read properties of null (reading 'useContext')`, check
for a stale worktree under `.claude/worktrees/` before touching the component: Vitest's
glob descends into dot-directories, and a second copy of the suite with no `node_modules`
resolves React to null. `vitest.config.ts` excludes `**/.claude/worktrees/**` — confirm
that exclusion still spreads `configDefaults.exclude`.

- [ ] **Step 4: Add CIS coverage for the shared runner**

Create `components/admin/ParseRunner.test.tsx` with two cases the bank tests cannot cover:

```tsx
it("asks for no batch verdict when no chainEndpoint is given", async () => {
  // A CIS statement has no running balance, so there is nothing to chain — and a POST to
  // a route that does not exist would surface as a phantom failure.
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      return {
        ok: true,
        json: async () => ({
          path: "p.pdf",
          outcome: "reconciled",
          reconCode: null,
          detail: null,
          stored: true,
        }),
      } as unknown as Response;
    }),
  );

  render(
    <ParseRunner
      endpoint="/api/admin/cis-documents/doc-1/parse"
      files={[
        {
          path: "p.pdf",
          name: "march.pdf",
          status: "unparsed",
          reconCode: null,
          detail: null,
        },
      ]}
      readFailed={false}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: /parse 1 file/i }));
  expect(calls).toEqual(["/api/admin/cis-documents/doc-1/parse"]);
  expect(calls.some((u) => u.endsWith("/chain"))).toBe(false);
});

it("offers no parse control at all when the parse state could not be read", () => {
  render(
    <ParseRunner
      endpoint="/api/admin/cis-documents/doc-1/parse"
      files={[]}
      readFailed
    />,
  );
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});
```

Copy the render/user-event imports and setup idiom from `StatementParseRunner.test.tsx`.

⚠️ Do **not** assert `getByRole("link")` anywhere in this file — Base UI's `Button`
stamps `role="button"` even on a rendered `<a href>`.

- [ ] **Step 5: Run both runner test files**

Run: `npx vitest run components/admin/ParseRunner.test.tsx components/admin/StatementParseRunner.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add components/admin/ParseRunner.tsx components/admin/ParseRunner.test.tsx components/admin/StatementParseRunner.tsx
git commit -m "refactor(admin): share one per-file parse runner across document types"
```

---

### Task 10: Put the control in the CIS documents card

**Files:**
- Modify: `app/admin/leads/[id]/page.tsx`, `config/ai-parse.ts`

**Interfaces:**
- Consumes: `CisDocSummary.parse` (Task 8), `ParseRunner` (Task 9).
- Produces: nothing downstream.

- [ ] **Step 1: Render the runner in the CIS card**

In `app/admin/leads/[id]/page.tsx`, inside the `cisDocuments.map((d) => ...)` block, after
the existing `FileLink` list, mirroring the Bank statements card at line 534:

```tsx
                    {/* The parse trigger renders ONLY while the transport is enabled: the
                        route 404s when AI_PARSE_ENABLED is unset, so a visible control
                        would assert a capability this environment lacks. Same gate as the
                        Bank statements card above — one flag, one disclosure decision, now
                        two routes. */}
                    {AI_PARSE_ENABLED && d.parse ? (
                      <ParseRunner
                        endpoint={`/api/admin/cis-documents/${d.id}/parse`}
                        files={d.parse.files}
                        readFailed={d.parse.readFailed}
                      />
                    ) : null}
```

Add `import { ParseRunner } from "@/components/admin/ParseRunner";`. `AI_PARSE_ENABLED` is
already imported for the bank card.

**No `chainEndpoint`, and no categorise button.** There is no CIS chain route by design
(Task 7's header), and categorisation runs over bank transactions, not CIS statements.

- [ ] **Step 2: Correct the flag's own documentation**

In `config/ai-parse.ts`, the comment currently names one route. Replace that paragraph:

```
 *  While false, BOTH admin parse routes respond 404 (the endpoints effectively do not
 *  exist) — POST /api/admin/bank-statements/[batchId]/parse and
 *  POST /api/admin/cis-documents/[documentId]/parse — so no customer document of either
 *  kind can be transmitted to a third-party model however the route is reached.
 *
 *  ⚠️ ONE FLAG, TWO ROUTES, AND IT IS ALREADY SET IN PRODUCTION. Turning this on enables
 *  both. That is deliberate: the disclosure decision behind it — that a customer's
 *  financial documents may go to Anthropic for transcription — is one decision, taken
 *  once and published on /privacy, where Anthropic is listed as an active sub-processor.
 *  A second gate would imply a second decision that was never made. Both routes remain
 *  admin-triggered, so nothing transmits without a staff click.
```

- [ ] **Step 3: Verify the page renders and typechecks**

Run: `npm run typecheck`
Expected: clean.

Then start the dev server (`npm run dev`) and open a lead with a submitted CIS document at
`/admin/leads/<id>`. Expected: an "AI parse" row inside the CIS documents card listing each
file with "Not parsed" and a "Parse N files" button. Do **not** click it against a real
customer document unless you intend a real transmission — see the risks below.

- [ ] **Step 4: Run the full gauntlet**

```bash
npm test && npm run typecheck && npm run build
```
Expected: all green. If `next build` fails in this worktree, run `nvm use && npm ci` first.

⚠️ Do **not** run `npm run cf-typegen` — regenerating `cloudflare-env.d.ts` makes
`Response.json()` return `unknown` and fails the build at `PrepareReturnForm.tsx`.

- [ ] **Step 5: Commit and open the PR**

```bash
git add "app/admin/leads/[id]/page.tsx" config/ai-parse.ts
git commit -m "feat(admin): offer AI parse on a lead's CIS documents"
```

Then open the PR into `develop` with a Conventional-Commit **title** (it becomes the
squashed commit):

> `feat(parse): wire the CIS statement parser into an admin route`

Body should carry: the spec link, the "no on-upload trigger — that is work item 6" note, and
⚠️ **this ships reachable in production**, because `AI_PARSE_ENABLED` is already set there.

---

## Post-merge verification

Neither of these is a test, and both matter more than the tests.

- [ ] **The key's first real exercise.** `ANTHROPIC_API_KEY` is proven non-empty in both
  environments but has **never been exercised against a CIS parse** — quibo-live has run
  zero parses of any kind. What is proven today is length, not validity, so the first real
  document is also this key's first proof. Watch that run; a wrong-but-non-empty key fails
  at the model call, as an auth failure against a customer's file.
- [ ] **The identity prohibition, against a real statement.** Task 5 asserts the prompt
  still forbids transcribing the subcontractor's UTR, NI number, name and address. After
  the first real parse, read the stored `parsed` jsonb and confirm none of them came back.
  A regression here is a materially larger disclosure than a wrong figure, and nothing
  downstream would notice.

## Deliberately out of scope

- **The on-upload trigger.** Work item 6 first (hooking `lib/bank-statements/store.ts`,
  where all three bank upload doors converge), then hook `lib/cis-documents/store.ts` the
  same way. Item 6 is where caps, idempotency and background execution get decided — this
  is the first unbounded spend path in the application.
- **Consuming parsed CIS figures downstream.** Nothing reads `parsed_cis_statements` yet.
  The obvious future consumer is the second check's materials rule, which today compares a
  claim against the customer-declared `cis_materials_declared` rather than against what the
  statement prints. That is a tax-correctness change and needs its own task.
- **`lib/admin/files.ts`' stale header** ("the cis_documents table has no file list").
