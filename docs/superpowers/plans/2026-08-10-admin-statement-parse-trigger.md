# Admin UI Trigger for the Statement-Parse Routes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give staff a button on the admin lead detail page that drives the already-merged statement-parse routes one file at a time, showing each file's stored outcome.

**Architecture:** One new pure module (`summariseParsedFiles`) becomes the single definition of "what state is this file in", shared by the chain route, the lead-detail page, and a new server-side guard in the parse route. A client component walks the outstanding files sequentially, because twelve Opus calls cannot fit in one Cloudflare request. Parse state is read from `parsed_statements` on page load, so a run resumes rather than re-transmits.

**Tech Stack:** Next.js 16 App Router (React 19), TypeScript strict, Vitest (+ `@testing-library/react`, jsdom per-file via `// @vitest-environment jsdom`), Supabase service-role client, Tailwind v4 + shadcn/ui `base-nova` on Base UI.

**Spec:** [`docs/superpowers/specs/2026-08-10-admin-statement-parse-trigger-design.md`](../specs/2026-08-10-admin-statement-parse-trigger-design.md)

## Global Constraints

- **Never state the reconciliation rule in a prompt or comment near `lib/statement-parse/`.** A model that knows `opening + in − out = closing` will *satisfy* it by inventing the transaction that closes the gap. `RECONCILIATION_LEAK_MARKERS` in `lib/statement-parse/protocol.ts` fails CI on such phrases. Nothing in this plan edits a prompt; keep it that way.
- **One file per parse request.** `MAX_BANK_STATEMENT_FILES` is 12 and twelve sequential Opus calls exceed Cloudflare's ~100s origin timeout. Never fan out, never loop server-side.
- **Never log file contents or a transcribed figure** from a route (`console.*` or audit `metadata`). Size, MIME and model only.
- **Index alignment is load-bearing.** `bank_statement_uploads.files` (jsonb) is the one source of the file list; never compact or filter an array that is index-aligned with it.
- **Money is integer pence.** Never `parseFloat`, never a tolerance.
- **Branch/commit:** work is already on `worktree-feature+admin-statement-parse-trigger`. Conventional Commits. Never commit to `develop`/`main` (a PreToolUse hook blocks it).
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before each commit.
- **Worktree gotcha:** `npm run build` needs `npm ci` inside the worktree first (test/typecheck/lint resolve from the parent checkout, Turbopack does not).
- **Biome, not ESLint.** `npm run lint` is `biome check .`. `next lint` was removed in Next 16.

---

### Task 1: The pure parse-status summariser

The one definition of "what state is this file in". Extracted so the chain route, the lead page and the parse route's guard cannot drift apart. It re-derives reconciliation with `reconcileBankStatement` instead of trusting the stored `outcome` column, because the `Reconciled<T>` brand does not survive a round trip through jsonb.

**Files:**
- Create: `lib/bank-statements/parsed-status.ts`
- Create: `lib/bank-statements/parsed-status.test.ts`
- Modify: `lib/bank-statements/parsed-store.ts` (comment correction on the `detail` field, ~line 30)

**Interfaces:**
- Consumes: `ParsedStatementRecord` from `lib/bank-statements/parsed-store.ts`; `reconcileBankStatement` from `lib/statement-parse/bank-statement.ts`; `ParsedBankStatement`, `Reconciled` from `lib/statement-parse/types.ts`.
- Produces: `FileParseStatus` (union with `kind: "no_file" | "unparsed" | "reconciled" | "failed"`) and `summariseParsedFiles(filePaths: readonly (string | null)[], rows: readonly ParsedStatementRecord[]): FileParseStatus[]`.

- [ ] **Step 1: Write the failing test**

Create `lib/bank-statements/parsed-status.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

/**
 * `reconcileBankStatement` is mocked so these tests exercise THIS module's rules —
 * dedup, re-derivation, index alignment — rather than the reconciliation gate, which
 * has its own suite. The mock keys off a marker field on the fake statement.
 */
vi.mock("@/lib/statement-parse/bank-statement", () => ({
  reconcileBankStatement: (s: { good?: boolean }) =>
    s.good
      ? { status: "reconciled", statement: s, issues: [] }
      : {
          status: "unreconciled",
          statement: s,
          issues: [{ code: "balance_mismatch", detail: "live detail" }],
        },
}));

import {
  type FileParseStatus,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";

/** Minimal row; `parsed` is cast because the real shape is irrelevant to these rules. */
function row(over: Partial<ParsedStatementRecord>): ParsedStatementRecord {
  return {
    batchId: "b1",
    leadId: "l1",
    filePath: "l1/jan.pdf",
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: null,
    model: "m",
    usage: null,
    parsedAt: "2026-08-01T00:00:00Z",
    ...over,
  };
}

/** A fake statement the mocked gate will accept or reject. */
function stmt(good: boolean) {
  return { good } as unknown as ParsedStatementRecord["parsed"];
}

describe("summariseParsedFiles", () => {
  it("reports a file with no rows as unparsed", () => {
    expect(summariseParsedFiles(["l1/jan.pdf"], [])).toEqual([
      { kind: "unparsed" },
    ] satisfies FileParseStatus[]);
  });

  it("reports a null path as no_file without consulting rows", () => {
    expect(summariseParsedFiles([null], [])).toEqual([
      { kind: "no_file" },
    ] satisfies FileParseStatus[]);
  });

  it("keeps the result index-aligned with the paths given", () => {
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf", null, "l1/mar.pdf"],
      [row({ filePath: "l1/mar.pdf", parsed: stmt(true) })],
    );
    expect(statuses.map((s) => s.kind)).toEqual([
      "unparsed",
      "no_file",
      "reconciled",
    ]);
  });

  it("re-derives reconciliation instead of trusting the stored outcome", () => {
    // The row SAYS reconciled; the live gate disagrees. The live answer wins.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [row({ outcome: "reconciled", parsed: stmt(false) })],
    );
    expect(statuses[0]).toEqual({
      kind: "failed",
      reconCode: "balance_mismatch",
      detail: "live detail",
    });
  });

  it("does NOT let a later parsed-null failure erase an earlier transcription", () => {
    // The append-only trap: a retry that dies at the signed-URL mint writes a `failed`
    // row with parsed: null AFTER a good attempt. Keeping "the latest row" would drop
    // the file out of the batch entirely — neither reconciled nor unparsed.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({ parsed: stmt(true), parsedAt: "2026-08-01T00:00:00Z" }),
        row({
          outcome: "failed",
          parsed: null,
          reconCode: "file_unavailable",
          detail: "Could not read the stored file.",
          parsedAt: "2026-08-02T00:00:00Z",
        }),
      ],
    );
    expect(statuses[0].kind).toBe("reconciled");
  });

  it("falls back to the latest row's stored code when nothing ever transcribed", () => {
    // No `parsed` to re-derive from, so the stored row is the only record of what failed.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({
          outcome: "failed",
          parsed: null,
          reconCode: "transport_failed",
          detail: "upstream 529",
        }),
      ],
    );
    expect(statuses[0]).toEqual({
      kind: "failed",
      reconCode: "transport_failed",
      detail: "upstream 529",
    });
  });

  it("ignores rows belonging to other files", () => {
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [row({ filePath: "l1/feb.pdf", parsed: stmt(true) })],
    );
    expect(statuses[0].kind).toBe("unparsed");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/bank-statements/parsed-status"`.

> Note: the repo's PostToolUse quality hook typechecks every `.ts` edit, so you cannot sit in a red state across edits. Treat the hook's error on the not-yet-created module as this step's "verify it fails" evidence if the run itself is blocked.

- [ ] **Step 3: Write the implementation**

Create `lib/bank-statements/parsed-status.ts`:

```ts
/**
 * The single definition of "what state is this file in", derived from the append-only
 * `parsed_statements` rows.
 *
 * Pure: no database, no network. Three callers share it — the batch-chain route, the
 * admin lead-detail page, and the parse route's already-reconciled guard — so that they
 * agree by construction rather than by three matching comments. A second surface with
 * its own copy of these rules would drift, and the thing it would drift about is whether
 * to re-send a customer's bank statement to a third-party processor.
 *
 * ⚠️ Reconciliation is RE-DERIVED, never read off the stored `outcome` column. Only
 * `reconcileBankStatement` can mint a `Reconciled<ParsedBankStatement>`, and that brand
 * cannot survive a round trip through jsonb — a stored `outcome` is a snapshot from
 * whenever the row was written, not a live guarantee. The gate's logic may have changed
 * since, or the row may simply be wrong.
 */

import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import { reconcileBankStatement } from "@/lib/statement-parse/bank-statement";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/** One file's state. `no_file` is a batch row whose jsonb entry carries no path. */
export type FileParseStatus =
  | { kind: "no_file" }
  | { kind: "unparsed" }
  | { kind: "reconciled"; statement: Reconciled<ParsedBankStatement> }
  | { kind: "failed"; reconCode: string | null; detail: string | null };

/**
 * Summarise every file in a batch, index-aligned with `filePaths`.
 *
 * `filePaths` accepts null entries because `BankFile.path` is optional in the stored
 * jsonb. Such a file can never be signed or transmitted, so it gets its own `no_file`
 * kind rather than being dropped — dropping it would shift every later index and pair a
 * file's index with a different file's path, which in the parse route means transmitting
 * the WRONG document under the right path.
 */
export function summariseParsedFiles(
  filePaths: readonly (string | null)[],
  rows: readonly ParsedStatementRecord[],
): FileParseStatus[] {
  // Rows arrive oldest-first (getParsedStatementsForBatch), so the last `.set()` wins.
  // The two maps are deliberately separate: `latestRow` answers "was this attempted at
  // all", while `latestParsed` answers "what is the newest actual transcription". A
  // single map would let a later parsed-null failure erase an earlier good attempt, and
  // the file would then count as neither reconciled nor unparsed — silently vanishing.
  const latestRow = new Map<string, ParsedStatementRecord>();
  const latestParsed = new Map<string, ParsedBankStatement>();
  for (const row of rows) {
    latestRow.set(row.filePath, row);
    if (row.parsed) latestParsed.set(row.filePath, row.parsed);
  }

  return filePaths.map((path) => {
    if (!path) return { kind: "no_file" };

    const parsed = latestParsed.get(path);
    if (parsed) {
      const outcome = reconcileBankStatement(parsed);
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

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/bank-statements/parsed-status.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Correct the false comment on `parsed_statements.detail`**

In `lib/bank-statements/parsed-store.ts`, the `detail` field on `ParsedStatementRow` currently reads:

```ts
  /** Operator-facing diagnostic. NEVER file contents or a transcribed figure. */
  detail: string | null;
```

That is not true, and a false guarantee in a comment gets trusted later. `lib/statement-parse/bank-statement.ts:300` builds ``the printed closing balance is ${formatPence(...)}`` and the parse route writes `issues[0].detail` straight in. Replace with:

```ts
  /**
   * Operator-facing diagnostic. MAY contain a transcribed figure — a balance-mismatch
   * issue names the printed closing balance, and the route stores that string verbatim.
   * That is acceptable *in this table only*, because the sibling `parsed` column already
   * holds the entire transcription, so the diagnostic discloses strictly less than the
   * row it sits in. Do NOT copy this string into `admin_audit_log.metadata`, whose
   * no-figures rule is real and whose readership is wider.
   *
   * Never file contents. Never a raw model response — that is what `parsed`'s type
   * forbids at compile time.
   */
  detail: string | null;
```

Also fix the file header's guarantee ledger, which repeats the claim. Change:

```ts
 * constraining its content is the caller's job (the route decides what diagnostic text
 * to write), so that half still rests on caller discipline, not the type system.
```

to:

```ts
 * constraining its content is the caller's job (the route decides what diagnostic text
 * to write), so that half still rests on caller discipline, not the type system. In
 * practice the route writes a reconciliation issue's `detail`, which DOES name a
 * transcribed balance — see the field's own comment for why that is acceptable here and
 * nowhere wider.
```

- [ ] **Step 6: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass.

```bash
git add lib/bank-statements/parsed-status.ts lib/bank-statements/parsed-status.test.ts lib/bank-statements/parsed-store.ts
git commit -m "feat(bank-statements): extract the parsed-file status rules into one pure module"
```

---

### Task 2: Refactor the chain route onto the summariser

Behaviour-preserving. The existing chain tests staying green **is** the proof, so do not edit them.

**Files:**
- Modify: `app/api/admin/bank-statements/[batchId]/chain/route.ts:121-155`

**Interfaces:**
- Consumes: `summariseParsedFiles`, `FileParseStatus` from Task 1.
- Produces: nothing new. `classifyBatch` and the response shape `{ batch, unparsedFiles }` are unchanged.

- [ ] **Step 1: Run the existing chain tests to establish the green baseline**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/chain/route.test.ts"`
Expected: PASS. Note the count — it must be identical after the refactor.

- [ ] **Step 2: Replace the inline dedup with the shared summariser**

In `app/api/admin/bank-statements/[batchId]/chain/route.ts`, replace the block from `const attemptedPaths = new Set<string>();` through the `unparsedFiles` assignment with:

```ts
  // The dedup rule, the attempted-vs-transcribed split and the re-derivation all live in
  // lib/bank-statements/parsed-status.ts now — shared with the lead-detail page and the
  // parse route's guard so the three cannot disagree about what "parsed" means. The
  // traps this used to spell out inline are documented there.
  const statuses = summariseParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );

  const reconciledStatements = statuses.flatMap((s) =>
    s.kind === "reconciled" ? [s.statement] : [],
  );
  const reconciledCount = reconciledStatements.length;

  // The chain runs only over a complete set — its whole purpose is joining each
  // statement to the next, which is meaningless across a gap.
  const chainHeld =
    reconciledCount === batch.files.length && batch.files.length > 0
      ? reconcileBankBatch(reconciledStatements).status === "reconciled"
      : false;

  // A `no_file` entry is deliberately NOT listed as unparsed: it can never be parsed, so
  // reporting it as outstanding work would send a driving loop after a file that does not
  // exist. (Previously such an entry surfaced here as `undefined`. The store's own types
  // say path is always present, so this is a correctness tidy, not a live behaviour change.)
  const unparsedFiles = batch.files
    .map((f) => f.path)
    .filter((_path, i) => statuses[i].kind === "unparsed");
```

Then update the imports at the top of the file:

```ts
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
```

and remove the now-unused `reconcileBankStatement` import and the `ParsedBankStatement` type import, keeping `reconcileBankBatch`:

```ts
import { reconcileBankBatch } from "@/lib/statement-parse/bank-statement";
```

- [ ] **Step 3: Trim the file header's now-relocated traps**

The header's numbered traps (1) and (2) describe rules that moved. Keep (1) — the `null`-vs-`[]` read-failure rule still lives in this route. Replace trap (2)'s paragraph with a pointer:

```ts
 * (2) The append-only dedup rule ("keep the latest row that CARRIES a transcription",
 *     tracked separately from "was this file attempted at all") moved to
 *     lib/bank-statements/parsed-status.ts, which this route now calls. It is shared
 *     rather than reimplemented because the lead-detail page and the parse route's
 *     re-transmission guard must reach the same verdict this route does.
```

- [ ] **Step 4: Run the chain tests to verify they still pass, unedited**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/chain/route.test.ts"`
Expected: PASS, same count as Step 1, with **no changes to the test file**.

> If a test fails, the refactor changed behaviour — fix the route, not the test.

- [ ] **Step 5: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add "app/api/admin/bank-statements/[batchId]/chain/route.ts"
git commit -m "refactor(bank-statements): read the chain route's file states from the shared summariser"
```

---

### Task 3: Per-index signed URL on the store

Today every single-file parse mints signed URLs for the whole batch: driving 12 files one at a time mints 144 ten-minute URLs to use 12.

**Files:**
- Modify: `lib/bank-statements/store.ts` (interface ~line 97, memory stub ~line 159, Supabase impl ~line 279)
- Modify: `lib/bank-statements/store.test.ts` (append a describe block)

**Interfaces:**
- Produces: `BankStatementStore.createSignedUrl(uploadId: string, index: number): Promise<string | null>`.

- [ ] **Step 1: Write the failing test**

Append to `lib/bank-statements/store.test.ts`:

```ts
describe("createSignedUrl (per index)", () => {
  /** Minimal fake of the two Supabase surfaces the store touches. */
  function fakeClient(files: { path: string }[]) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { files } }) }),
        }),
      }),
      storage: {
        from: () => ({
          createSignedUrl: async (path: string) => ({
            data: { signedUrl: `signed:${path}` },
          }),
        }),
      },
    } as unknown as ConstructorParameters<typeof SupabaseBankStatementStore>[0];
  }

  const FILES = [{ path: "l1/jan.pdf" }, { path: "l1/feb.pdf" }];

  it("resolves the same URL the batch variant puts at that index", async () => {
    const store = new SupabaseBankStatementStore(fakeClient(FILES));
    const all = await store.createSignedUrls("b1");
    expect(await store.createSignedUrl("b1", 1)).toBe(all[1]);
    expect(await store.createSignedUrl("b1", 1)).toBe("signed:l1/feb.pdf");
  });

  it("returns null for an out-of-range index rather than throwing", async () => {
    const store = new SupabaseBankStatementStore(fakeClient(FILES));
    expect(await store.createSignedUrl("b1", 5)).toBeNull();
  });

  it("returns null when the indexed file carries no path", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient([{ path: "l1/jan.pdf" }, {} as { path: string }]),
    );
    expect(await store.createSignedUrl("b1", 1)).toBeNull();
  });
});
```

Ensure `SupabaseBankStatementStore` is imported at the top of the test file (add to the existing import from `@/lib/bank-statements/store` if it is not already there).

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/bank-statements/store.test.ts`
Expected: FAIL — `store.createSignedUrl is not a function`.

- [ ] **Step 3: Add the method to the interface**

In `lib/bank-statements/store.ts`, directly beneath the existing `createSignedUrls` declaration in the `BankStatementStore` interface:

```ts
  /**
   * Sign ONE file by its index in the batch's `files` array.
   *
   * The parse route transmits a single file per request, so the batch-wide variant minted
   * a dozen ten-minute URLs to use one — 144 of them across a 12-file batch. This takes an
   * INDEX rather than a path on purpose: re-reading and indexing keeps the "this URL
   * belongs to this batch" binding, which a path-taking variant would hand to the caller.
   *
   * Returns null when the batch is unreadable, the index is out of range, or that file
   * carries no path — the same "this one file is unavailable" signal a null slot carries
   * in createSignedUrls.
   */
  createSignedUrl(uploadId: string, index: number): Promise<string | null>;
```

- [ ] **Step 4: Implement it on both stores**

In `MemoryBankStatementStore`, beside its `createSignedUrls`:

```ts
  async createSignedUrl(): Promise<string | null> {
    // The stub persists nothing, so there is no object to sign.
    return null;
  }
```

In `SupabaseBankStatementStore`, after `createSignedUrls`:

```ts
  async createSignedUrl(
    uploadId: string,
    index: number,
  ): Promise<string | null> {
    const { data: row, error } = await this.client
      .from("bank_statement_uploads")
      .select("files")
      .eq("id", uploadId)
      .maybeSingle();
    if (error || !row) return null;

    // Index into the SAME jsonb array createSignedUrls and getBatch read, so the caller's
    // index selects the same file every one of those surfaces would.
    const files = (row.files ?? []) as { path?: string }[];
    const path = files[index]?.path;
    if (!path) return null;

    const { data } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    return data?.signedUrl ?? null;
  }
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run lib/bank-statements/store.test.ts`
Expected: PASS.

- [ ] **Step 6: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add lib/bank-statements/store.ts lib/bank-statements/store.test.ts
git commit -m "feat(bank-statements): sign one statement by index instead of the whole batch"
```

---

### Task 4: Parse route — `force`, the re-transmission guard, and `stored`

Three changes to one route: a strict-boolean `force`, a server-side refusal to re-send an already-reconciled file, and honest reporting of whether the result was persisted.

**Files:**
- Modify: `app/api/admin/bank-statements/[batchId]/parse/route.ts`
- Modify: `app/api/admin/bank-statements/[batchId]/parse/route.test.ts`

**Interfaces:**
- Consumes: `summariseParsedFiles` (Task 1); `createSignedUrl` (Task 3).
- Produces: `FileReport` gains `stored: boolean`. Request body gains optional `force?: boolean`. New responses: `409 { error: "already_reconciled" }` and `503 { error: "read_failed" }`.

- [ ] **Step 1: Write the failing tests**

In `app/api/admin/bank-statements/[batchId]/parse/route.test.ts`, add `createSignedUrl` and `getParsedStatementsForBatch` to the existing mocks. Change the store mock to:

```ts
const getBatch = vi.fn();
const createSignedUrls = vi.fn();
const createSignedUrl = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch, createSignedUrls, createSignedUrl }),
}));
```

and extend the parsed-store mock:

```ts
const recordParsedStatement = vi.fn(async (_row: unknown) => true);
const getParsedStatementsForBatch = vi.fn(async (_id: string) => [] as unknown[]);
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));
```

Add a mock for the summariser so these tests drive file state directly:

```ts
const summariseParsedFiles = vi.fn(() => [{ kind: "unparsed" }]);
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: (paths: unknown, rows: unknown) =>
    summariseParsedFiles(paths as never, rows as never),
}));
```

Then append this describe block (adjust the request/params helper names to match the ones already in the file):

```ts
describe("re-transmission guard and reporting", () => {
  it("refuses an already-reconciled file with 409 and transmits nothing", async () => {
    summariseParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);

    const res = await POST(req({ index: 0 }), params("b1"));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "already_reconciled" });
    // The whole point: nothing left the system boundary.
    expect(sendStatementForParse).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("records the refusal as a denied audit entry", async () => {
    summariseParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);

    await POST(req({ index: 0 }), params("b1"));

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "statements_parsed",
        outcome: "denied",
      }),
    );
  });

  it("does NOT withhold the refusal when the audit write fails", async () => {
    // Unlike the transmission path, a refusal discloses nothing, so failing closed here
    // would protect nothing and turn a correct 409 into a confusing 503.
    summariseParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);
    state.recorded = false;

    const res = await POST(req({ index: 0 }), params("b1"));

    expect(res.status).toBe(409);
  });

  it("transmits an already-reconciled file when force is true", async () => {
    summariseParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);

    const res = await POST(req({ index: 0, force: true }), params("b1"));

    expect(res.status).toBe(200);
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-boolean force with 400 before reading the batch", async () => {
    const res = await POST(req({ index: 0, force: "yes" }), params("b1"));

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("answers 503 read_failed when the stored rows cannot be read", async () => {
    // null is a READ FAILURE, never "no rows yet". Confusing the two would authorise a
    // re-transmission of a file that already parsed successfully.
    getParsedStatementsForBatch.mockResolvedValue(null as never);

    const res = await POST(req({ index: 0 }), params("b1"));

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "read_failed" });
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("reports stored: false when persistence fails after a good parse", async () => {
    recordParsedStatement.mockResolvedValue(false);

    const res = await POST(req({ index: 0 }), params("b1"));
    const body = await res.json();

    expect(body.outcome).toBe("reconciled");
    expect(body.stored).toBe(false);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/parse/route.test.ts"`
Expected: FAIL — the 409/503 tests get 200s, and `body.stored` is `undefined`.

- [ ] **Step 3: Add the `force` reader and extend `FileReport`**

In the route, extend the report interface:

```ts
/** Outcome of parsing the one requested file. */
export interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  /**
   * Whether the parsed_statements row was actually written. False means the work
   * happened — and the document WAS transmitted — but nothing persisted, so a reload
   * will show this file as outstanding. Reporting the outcome without this would be a
   * success claim with no row behind it.
   */
  stored: boolean;
}
```

Add beside `readIndex`:

```ts
/**
 * Validate the optional `force` flag: re-send a file that already reconciled.
 *
 * Strict boolean, never coerced — the FilingTradingPeriod precedent. A truthy string
 * silently meaning "yes" would turn a typo into a fresh disclosure of a customer's bank
 * statement to a third-party processor.
 */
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
```

Call it immediately after `readIndex` in the handler:

```ts
  const parsedForce = readForce(body);
  if (!parsedForce.ok) {
    return NextResponse.json({ error: parsedForce.error }, { status: 400 });
  }
  const { force } = parsedForce;
```

- [ ] **Step 4: Add the guard, before anything is minted or sent**

In the handler, replace the block that currently reads:

```ts
  const file = batch.files[index];
  // Signed URLs are index-aligned with `files` by contract (see
  // BankStatementStore.createSignedUrls) — never compact this array, or a later
  // file's URL would silently pair with an earlier file's path.
  const signedUrls = await store.createSignedUrls(batchId);
  const url = signedUrls[index];
```

with:

```ts
  const file = batch.files[index];

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // This runs BEFORE the signed URL, the audit row and the transmission, because the
  // thing being prevented is an irreversible disclosure. The rule lives in the shared
  // summariser, so this route, the chain route and the admin UI reach the same verdict.
  const rows = await getParsedStatementsForBatch(batchId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Treating the two alike would let a
    // transient DB blip authorise re-transmitting a file that already parsed. This does
    // block a FIRST parse during an outage — the right direction: a refusal costs a
    // retry, a wrong transmission cannot be recalled.
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const statuses = summariseParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );
  if (statuses[index]?.kind === "reconciled" && !force) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing, so
    // withholding it protects nothing. The transmission path below still fails closed.
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json({ error: "already_reconciled" }, { status: 409 });
  }

  // One URL for the one file being sent — see BankStatementStore.createSignedUrl for why
  // this takes an index rather than a path.
  const url = await store.createSignedUrl(batchId, index);
```

Add the imports:

```ts
import {
  getParsedStatementsForBatch,
  recordParsedStatement,
} from "@/lib/bank-statements/parsed-store";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
```

- [ ] **Step 5: Capture every `recordParsedStatement` return**

Change the `fail` helper to:

```ts
  /** Record and report a failure for the requested file. */
  const fail = async (
    reconCode: string,
    detail: string,
  ): Promise<FileReport> => {
    const stored = await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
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
```

In the unreconciled branch, capture the boolean and include it:

```ts
    const stored = await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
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
```

And in the reconciled branch:

```ts
  const stored = await recordParsedStatement({
    batchId,
    leadId: batch.leadId,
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
```

- [ ] **Step 6: Update the route header**

Append to the file header, before the final `IMPORTANT:` line:

```ts
 * ---------------------------------------------------------------------------
 * IT REFUSES TO RE-SEND A FILE THAT ALREADY RECONCILED.
 * ---------------------------------------------------------------------------
 * Retrying a failure is the obvious intent of a driving loop. Re-sending a statement
 * that already reconciled is a fresh, irreversible disclosure with nothing to gain, so
 * it takes an explicit `force: true` — which the admin UI only sends behind a confirm
 * that names the cost. The guard is HERE rather than in the UI because the UI is one
 * caller among several (curl still works, and two browser tabs are two callers), and
 * what it would bypass is a customer's financial data leaving the system boundary.
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run "app/api/admin/bank-statements/[batchId]/parse/route.test.ts"`
Expected: PASS, including every pre-existing test in the file.

- [ ] **Step 8: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add "app/api/admin/bank-statements/[batchId]/parse/route.ts" "app/api/admin/bank-statements/[batchId]/parse/route.test.ts"
git commit -m "feat(bank-statements): refuse to re-transmit a reconciled statement without force"
```

---

### Task 5: Surface per-file parse state on the lead detail

Server-side only: fetch the rows, run the summariser, and narrow to a shape safe to hand a client component.

**Files:**
- Modify: `lib/admin/lead-detail.ts`
- Create: `lib/admin/bank-parse-view.ts`
- Create: `lib/admin/bank-parse-view.test.ts`

**Interfaces:**
- Consumes: `summariseParsedFiles`, `FileParseStatus` (Task 1); `getParsedStatementsForBatch` from `lib/bank-statements/parsed-store.ts`; `BankFile` from `lib/admin/lead-detail.ts`.
- Produces: `BankParseFile`, `BankBatchParse`, `toBankParseFiles(files, statuses)` in `lib/admin/bank-parse-view.ts`; `LeadDetail.bankParse: BankBatchParse[]`.

- [ ] **Step 1: Write the failing test**

Create `lib/admin/bank-parse-view.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { toBankParseFiles } from "@/lib/admin/bank-parse-view";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";
import type { ParsedBankStatement, Reconciled } from "@/lib/statement-parse/types";

/** A branded statement, only ever used to prove it does NOT reach the output. */
const BRANDED = { closingBalancePence: 123456 } as unknown as Reconciled<ParsedBankStatement>;

describe("toBankParseFiles", () => {
  it("names a file with no stored name by its position", () => {
    const out = toBankParseFiles([{ path: "l1/a.pdf" }], [{ kind: "unparsed" }]);
    expect(out[0].name).toBe("File 1");
  });

  it("never carries the transcribed statement into the client shape", () => {
    const out = toBankParseFiles(
      [{ path: "l1/a.pdf", name: "Jan.pdf" }],
      [{ kind: "reconciled", statement: BRANDED }],
    );
    expect(out[0]).toEqual({
      path: "l1/a.pdf",
      name: "Jan.pdf",
      status: "reconciled",
      reconCode: null,
      detail: null,
    });
    expect(JSON.stringify(out)).not.toContain("123456");
  });

  it("carries the recon code and diagnostic through for a failure", () => {
    const statuses: FileParseStatus[] = [
      { kind: "failed", reconCode: "balance_mismatch", detail: "does not add up" },
    ];
    const out = toBankParseFiles([{ path: "l1/a.pdf", name: "Jan.pdf" }], statuses);
    expect(out[0].status).toBe("failed");
    expect(out[0].reconCode).toBe("balance_mismatch");
    expect(out[0].detail).toBe("does not add up");
  });

  it("keeps a path-less file in place rather than dropping it", () => {
    const out = toBankParseFiles(
      [{ name: "Broken" }, { path: "l1/b.pdf", name: "Feb.pdf" }],
      [{ kind: "no_file" }, { kind: "unparsed" }],
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ path: null, status: "no_file" });
    // Index 1 must still be Feb — compacting would shift it to 0 and desync every
    // index the runner posts to the parse route.
    expect(out[1]).toMatchObject({ path: "l1/b.pdf", status: "unparsed" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/admin/bank-parse-view.test.ts`
Expected: FAIL — cannot resolve `@/lib/admin/bank-parse-view`.

- [ ] **Step 3: Write the view mapper**

Create `lib/admin/bank-parse-view.ts`:

```ts
/**
 * Narrow a batch's files + parse statuses to the shape the admin client component
 * receives.
 *
 * ⚠️ This is a PRIVACY BOUNDARY, not just a convenience. `FileParseStatus`'s reconciled
 * variant carries the whole transcribed statement — every transaction, every balance —
 * and props cross to the browser. Only the operator-facing summary belongs there: the
 * transcription itself has no use in this UI, and the staff member who needs the figures
 * can open the source document through FileLink, which mints a 60s signed URL and writes
 * a `file_opened` audit row.
 *
 * Pure, so the boundary is testable without a database or a render.
 */

import type { BankFile } from "@/lib/admin/lead-detail";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";

/** One file as the runner sees it. Never holds a transcription. */
export interface BankParseFile {
  /** Null when the stored jsonb entry carries no path — that file cannot be parsed. */
  path: string | null;
  name: string;
  status: FileParseStatus["kind"];
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY name a transcribed balance (a balance-mismatch issue
   * quotes the printed closing balance) — that is what makes a failure actionable, and
   * the staff member reading it is already entitled to the source document.
   */
  detail: string | null;
}

/** A batch's files, plus whether their state could be read at all. */
export interface BankBatchParse {
  batchId: string;
  files: BankParseFile[];
  /**
   * True when `parsed_statements` could not be read. The runner then shows nothing and
   * offers no Parse button: without knowing what already reconciled, the only options are
   * to guess — which risks re-transmitting — or to say so. Mirrors the parse route's own
   * 503 `read_failed`.
   */
  readFailed: boolean;
}

/** Map files + statuses (index-aligned) to the client shape. Never compacts. */
export function toBankParseFiles(
  files: readonly BankFile[],
  statuses: readonly FileParseStatus[],
): BankParseFile[] {
  return files.map((file, i) => {
    const status = statuses[i] ?? { kind: "no_file" as const };
    return {
      path: file.path ?? null,
      name: file.name ?? `File ${i + 1}`,
      status: status.kind,
      reconCode: status.kind === "failed" ? status.reconCode : null,
      detail: status.kind === "failed" ? status.detail : null,
    };
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/admin/bank-parse-view.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Fetch the rows in `getLeadDetail`**

In `lib/admin/lead-detail.ts`, add the imports:

```ts
import {
  type BankBatchParse,
  toBankParseFiles,
} from "@/lib/admin/bank-parse-view";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
```

Add the field to `LeadDetail`:

```ts
  /** Per-file parse state for each bank-statement batch, index-aligned with its files. */
  bankParse: BankBatchParse[];
```

After the existing `Promise.all` destructuring (and before the `auditTrail` mapping), add:

```ts
  // Parse state per batch. One read per batch rather than a single lead-wide query: it
  // reuses getParsedStatementsForBatch's null-vs-empty contract, which is what lets a
  // read FAILURE stay distinguishable from "nothing parsed yet". A lead has one or two
  // batches in practice, so the extra round trips are not worth losing that distinction.
  const bankParse: BankBatchParse[] = await Promise.all(
    bankStatements.map(async (b) => {
      const batchId = String(b.id);
      const files = (Array.isArray(b.files) ? b.files : []) as BankFile[];
      const rows = await getParsedStatementsForBatch(batchId);
      if (rows === null) {
        return { batchId, files: [], readFailed: true };
      }
      const statuses = summariseParsedFiles(
        files.map((f) => f.path ?? null),
        rows,
      );
      return { batchId, files: toBankParseFiles(files, statuses), readFailed: false };
    }),
  );
```

Add `bankParse` to the returned object.

- [ ] **Step 6: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add lib/admin/bank-parse-view.ts lib/admin/bank-parse-view.test.ts lib/admin/lead-detail.ts
git commit -m "feat(admin): read per-file statement parse state into the lead detail"
```

---

### Task 6: The `StatementParseRunner` client component

Drives the outstanding files one at a time, then calls chain.

**Files:**
- Create: `components/admin/StatementParseRunner.tsx`
- Create: `components/admin/StatementParseRunner.test.tsx`

**Interfaces:**
- Consumes: `BankParseFile`, `BankBatchParse` (Task 5); `POST /api/admin/bank-statements/[batchId]/parse` returning `FileReport` (Task 4); `POST .../chain` returning `{ batch, unparsedFiles }`.
- Produces: `StatementParseRunner({ batchId, files, readFailed })`.

- [ ] **Step 1: Write the failing test**

Create `components/admin/StatementParseRunner.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * What matters here is the DRIVING LOOP, not the markup: which files it sends, in what
 * order, one at a time, and that Stop halts it. A loop that fans out would 524 against
 * Cloudflare's origin timeout, and a loop that re-sends a reconciled file would disclose
 * a customer's statement to a third party for no gain. Both are silent failures in a
 * screenshot, so they are asserted here.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatementParseRunner } from "@/components/admin/StatementParseRunner";
import type { BankParseFile } from "@/lib/admin/bank-parse-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function file(over: Partial<BankParseFile>): BankParseFile {
  return {
    path: "l1/a.pdf",
    name: "A.pdf",
    status: "unparsed",
    reconCode: null,
    detail: null,
    ...over,
  };
}

/** Indices posted to the parse route, in call order. */
function parsedIndices(fetchMock: ReturnType<typeof vi.fn>): number[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/parse"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).index);
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) =>
    String(url).endsWith("/chain")
      ? new Response(JSON.stringify({ batch: "reconciled", unparsedFiles: [] }))
      : new Response(
          JSON.stringify({
            path: "l1/a.pdf",
            outcome: "reconciled",
            reconCode: null,
            detail: null,
            stored: true,
          }),
        ),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("StatementParseRunner", () => {
  it("drives only the outstanding files, in index order", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[
          file({ name: "Jan", status: "reconciled" }),
          file({ name: "Feb", status: "failed", reconCode: "transport_failed" }),
          file({ name: "Mar", status: "unparsed" }),
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    // Index 0 already reconciled — never re-sent. 1 (failed) and 2 (unparsed) are.
    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([1, 2]));
  });

  it("never sends a path-less file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ path: null, status: "no_file" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([1]));
  });

  it("calls chain once, after the last file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.filter((u) => u.endsWith("/chain"))).toHaveLength(1);
      expect(urls[urls.length - 1]).toContain("/chain");
    });
  });

  it("keeps going after one file fails", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/chain")) {
        return new Response(JSON.stringify({ batch: "partial", unparsedFiles: [] }));
      }
      const { index } = JSON.parse(String(init?.body));
      return index === 0
        ? new Response(JSON.stringify({ error: "read_failed" }), { status: 503 })
        : new Response(
            JSON.stringify({
              path: "l1/b.pdf",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              stored: true,
            }),
          );
    });

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    // One unreadable statement must not abandon the rest of the tax year.
    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([0, 1]));
  });

  it("reports a parse that could not be recorded", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/chain")
        ? new Response(JSON.stringify({ batch: "partial", unparsedFiles: [] }))
        : new Response(
            JSON.stringify({
              path: "l1/a.pdf",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              stored: false,
            }),
          ),
    );

    render(
      <StatementParseRunner batchId="b1" readFailed={false} files={[file({})]} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    await waitFor(() =>
      expect(screen.getByText(/not recorded/i)).toBeDefined(),
    );
  });

  it("offers no Parse button when the stored state could not be read", () => {
    render(<StatementParseRunner batchId="b1" readFailed={true} files={[]} />);

    expect(screen.queryByRole("button", { name: /^parse/i })).toBeNull();
    expect(screen.getByText(/couldn't load parse state/i)).toBeDefined();
  });

  it("offers no Parse button when nothing is outstanding", () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ status: "reconciled" })]}
      />,
    );

    expect(screen.queryByRole("button", { name: /^parse/i })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/admin/StatementParseRunner.test.tsx`
Expected: FAIL — cannot resolve `@/components/admin/StatementParseRunner`.

> These tests use `fireEvent` from `@testing-library/react` (already a devDependency) rather than `@testing-library/user-event`, which is **not** installed. A click is all this component needs; adding a dependency for ergonomics would not earn its place.

- [ ] **Step 3: Write the component**

Create `components/admin/StatementParseRunner.tsx`:

```tsx
"use client";

/**
 * Drives the statement-parse routes for ONE bank-statement batch, from the Bank
 * statements card on /admin/leads/[id].
 *
 * ---------------------------------------------------------------------------
 * ONE FILE AT A TIME. NEVER FAN OUT.
 * ---------------------------------------------------------------------------
 * MAX_BANK_STATEMENT_FILES is 12 (a full tax year), and twelve sequential Opus calls
 * cannot finish inside Cloudflare's ~100s origin timeout — which is why the route parses
 * ONE file per request. This loop awaits each file before starting the next. Sequential
 * rather than concurrent is also what makes Stop meaningful (one file in flight) and what
 * keeps the model's rate limits out of the picture; the bottleneck is the model, so
 * concurrency buys little and costs both.
 *
 * ---------------------------------------------------------------------------
 * IT SKIPS WHAT ALREADY RECONCILED — AND SO DOES THE ROUTE.
 * ---------------------------------------------------------------------------
 * Every parse re-transmits a customer's bank statement to a third-party processor, and a
 * sent document cannot be recalled. So the batch button walks only the outstanding files
 * (unparsed, failed, and never a path-less one), and re-running a reconciled file is a
 * per-file action behind a confirm that names the cost. That rule is enforced AGAIN in
 * the route (409 `already_reconciled` unless `force: true`), because this component is
 * one caller among several — curl still works, and two open tabs are two callers.
 *
 * Stop halts the loop AFTER the file in flight, never mid-request: a request already sent
 * cannot be unsent. Closing the tab does the same thing, and no beforeunload warning is
 * shown — every completed file is already durable in parsed_statements, so pressing Parse
 * again simply resumes on what is left.
 */

import { Sparkles, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import type { BankParseFile } from "@/lib/admin/bank-parse-view";

/** What the parse route returns for one file. Mirrors its exported FileReport. */
interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  stored: boolean;
}

/** Live state for one file, layered over the server-rendered status. */
type LiveState =
  | { kind: "parsing" }
  | { kind: "done"; report: FileReport }
  | { kind: "error"; message: string };

/**
 * Failure copy by server error CODE — never the server's human prose, which gets
 * reworded. Mirrors UploadLinkButton's messageFor.
 */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "audit_unavailable":
      return "Can't log this — retry";
    case "not_configured":
      return "ANTHROPIC_API_KEY isn't set";
    case "read_failed":
      return "Can't check what's already parsed — retry";
    case "already_reconciled":
      return "Already parsed (another tab got there first)";
    default:
      return status === 404
        ? "Parsing is off in this environment"
        : "Could not parse this file.";
  }
}

/** A file is outstanding when it has a path and has not reconciled. */
function isOutstanding(f: BankParseFile): boolean {
  return f.path !== null && f.status !== "reconciled";
}

export function StatementParseRunner({
  batchId,
  files,
  readFailed,
}: {
  batchId: string;
  files: BankParseFile[];
  readFailed: boolean;
}) {
  const router = useRouter();
  const [live, setLive] = React.useState<Record<number, LiveState>>({});
  const [running, setRunning] = React.useState(false);
  const [batchVerdict, setBatchVerdict] = React.useState<string | null>(null);
  // A ref, not state: the loop reads it between awaits, and a state read there would
  // close over the value from the render that started the run.
  const stopRef = React.useRef(false);

  /** Send one file. Returns nothing — the outcome lands in `live`. */
  async function parseOne(index: number, force: boolean) {
    setLive((prev) => ({ ...prev, [index]: { kind: "parsing" } }));
    try {
      const res = await fetch(
        `/api/admin/bank-statements/${batchId}/parse`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(force ? { index, force: true } : { index }),
        },
      );
      const data = (await res.json().catch(() => null)) as
        | (FileReport & { error?: string })
        | null;

      if (!res.ok || !data || data.error) {
        const message = messageFor(data?.error, res.status);
        setLive((prev) => ({ ...prev, [index]: { kind: "error", message } }));
        return;
      }
      setLive((prev) => ({ ...prev, [index]: { kind: "done", report: data } }));
    } catch {
      setLive((prev) => ({
        ...prev,
        [index]: { kind: "error", message: messageFor(undefined, 0) },
      }));
    }
  }

  async function run() {
    stopRef.current = false;
    setRunning(true);
    setBatchVerdict(null);

    const outstanding = files
      .map((f, i) => (isOutstanding(f) ? i : -1))
      .filter((i) => i >= 0);

    for (const index of outstanding) {
      // Checked between files, never mid-request.
      if (stopRef.current) break;
      // Awaited one at a time — see the header. A Promise.all here would 524.
      await parseOne(index, false);
    }

    // The batch verdict is meaningless over anything less than the complete set, so it
    // is asked for once, at the end — not per file.
    if (!stopRef.current) {
      try {
        const res = await fetch(
          `/api/admin/bank-statements/${batchId}/chain`,
          { method: "POST" },
        );
        const data = (await res.json().catch(() => null)) as {
          batch?: string;
        } | null;
        if (res.ok && data?.batch) setBatchVerdict(data.batch);
      } catch {
        // A missing verdict is not worth an error state: every per-file outcome is
        // already on screen and durable.
      }
    }

    setRunning(false);
    // Re-render the server tree so the card matches what is stored.
    router.refresh();
  }

  async function reparse(index: number) {
    if (
      !window.confirm(
        "This re-sends this statement to Anthropic. It already reconciled, so there is nothing to gain unless you know the stored result is wrong.",
      )
    ) {
      return;
    }
    setRunning(true);
    await parseOne(index, true);
    setRunning(false);
    router.refresh();
  }

  if (readFailed) {
    return (
      <p className="mt-2 text-xs text-destructive" role="alert">
        Couldn't load parse state — retry.
      </p>
    );
  }

  const outstandingCount = files.filter(isOutstanding).length;

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          AI parse
          {batchVerdict ? ` — batch ${batchVerdict}` : ""}
        </span>
        <div className="flex items-center gap-2">
          {running ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                stopRef.current = true;
              }}
            >
              <Square />
              Stop
            </Button>
          ) : null}
          {outstandingCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={running}
              onClick={run}
            >
              <Sparkles />
              {running
                ? "Parsing…"
                : `Parse ${outstandingCount} file${outstandingCount === 1 ? "" : "s"}`}
            </Button>
          ) : null}
        </div>
      </div>

      <ul className="space-y-1">
        {files.map((f, i) => (
          <FileRow
            key={f.path ?? `no-path-${i}`}
            file={f}
            live={live[i]}
            busy={running}
            onReparse={() => reparse(i)}
          />
        ))}
      </ul>
    </div>
  );
}

/** One file's line: name, current state, and (for a reconciled file) a re-parse action. */
function FileRow({
  file,
  live,
  busy,
  onReparse,
}: {
  file: BankParseFile;
  live: LiveState | undefined;
  busy: boolean;
  onReparse: () => void;
}) {
  // The live result of this session wins over the server-rendered status; on refresh the
  // server value catches up.
  const label = describe(file, live);
  const reconciled =
    live?.kind === "done"
      ? live.report.outcome === "reconciled"
      : file.status === "reconciled";

  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
      <span className="font-medium">{file.name}</span>
      <span className="flex items-center gap-2">
        <span
          className={
            label.tone === "bad"
              ? "text-destructive"
              : "text-muted-foreground"
          }
        >
          {label.text}
        </span>
        {reconciled && file.path && !busy ? (
          <Button type="button" variant="ghost" size="sm" onClick={onReparse}>
            Re-parse
          </Button>
        ) : null}
      </span>
    </li>
  );
}

/** Human state for one file, preferring this session's live result. */
function describe(
  file: BankParseFile,
  live: LiveState | undefined,
): { text: string; tone: "ok" | "bad" } {
  if (live?.kind === "parsing") return { text: "Parsing…", tone: "ok" };
  if (live?.kind === "error") return { text: live.message, tone: "bad" };
  if (live?.kind === "done") {
    const r = live.report;
    if (!r.stored) {
      // The document WAS transmitted but nothing persisted, so a reload will show this
      // file as outstanding again. Saying "reconciled" here would be a success claim
      // with no row behind it.
      return { text: "Parsed but not recorded — retry", tone: "bad" };
    }
    return r.outcome === "reconciled"
      ? { text: "Reconciled", tone: "ok" }
      : { text: detailText(r.reconCode, r.detail), tone: "bad" };
  }

  switch (file.status) {
    case "reconciled":
      return { text: "Reconciled", tone: "ok" };
    case "failed":
      return { text: detailText(file.reconCode, file.detail), tone: "bad" };
    case "no_file":
      return { text: "No stored file", tone: "bad" };
    default:
      return { text: "Not parsed", tone: "ok" };
  }
}

/** "code — detail", falling back to whichever is present. */
function detailText(code: string | null, detail: string | null): string {
  if (code && detail) return `${code} — ${detail}`;
  return code ?? detail ?? "Failed";
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run components/admin/StatementParseRunner.test.tsx`
Expected: PASS, 7 tests.

- [ ] **Step 5: Verify green and commit**

Run: `npm test && npm run typecheck && npm run lint`

```bash
git add components/admin/StatementParseRunner.tsx components/admin/StatementParseRunner.test.tsx
git commit -m "feat(admin): add the sequential statement-parse runner component"
```

---

### Task 7: Mount it, gate it, and update the docs

**Files:**
- Modify: `app/admin/leads/[id]/page.tsx` (imports; the Bank statements card, ~lines 447-498)
- Modify: `.claude/rules/document-intake.md`
- Modify: `.claude/rules/admin-dashboard.md`
- Modify: `CLAUDE.md` (Document Intake section)

**Interfaces:**
- Consumes: `StatementParseRunner` (Task 6); `LeadDetail.bankParse` (Task 5); `AI_PARSE_ENABLED` from `config/ai-parse.ts`.

- [ ] **Step 1: Mount the runner in the Bank statements card**

In `app/admin/leads/[id]/page.tsx`, add the imports:

```ts
import { StatementParseRunner } from "@/components/admin/StatementParseRunner";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
```

Add `bankParse` to the existing destructuring of `getLeadDetail`'s result (beside `bankStatements`).

Inside the `bankStatements.map((b) => {...})` body, after the closing `)` of the files block and before the closing `</div>`, add:

```tsx
                    {/* The parse trigger renders ONLY while the transport is enabled:
                        both routes 404 when AI_PARSE_ENABLED is unset, so a visible
                        control would assert a capability this environment lacks. */}
                    {AI_PARSE_ENABLED
                      ? (() => {
                          const parse = bankParse.find(
                            (p) => p.batchId === String(b.id),
                          );
                          return parse ? (
                            <StatementParseRunner
                              batchId={parse.batchId}
                              files={parse.files}
                              readFailed={parse.readFailed}
                            />
                          ) : null;
                        })()
                      : null}
```

- [ ] **Step 2: Verify the page compiles and the card is unchanged when the flag is off**

Run: `npm run typecheck`
Expected: PASS.

Confirm by reading the diff that with `AI_PARSE_ENABLED` false, nothing new renders — the card is byte-identical to today.

- [ ] **Step 3: Update `.claude/rules/document-intake.md`**

Find the passage stating the parse routes have no UI and are reachable only by curl, and replace it with:

```md
**The parse routes now have a UI trigger.** `components/admin/StatementParseRunner.tsx`
sits in the Bank statements card on `/admin/leads/[id]` and drives
`POST /api/admin/bank-statements/[batchId]/parse` **one file at a time** (never
concurrently — twelve sequential Opus calls exceed Cloudflare's ~100s origin timeout),
then calls `.../chain` once for the batch verdict. It renders only while
`AI_PARSE_ENABLED` is set, matching the routes' own 404.

Per-file state comes from `parsed_statements` on page load via
`summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](../../lib/bank-statements/parsed-status.ts)) —
the single definition of "what state is this file in", shared by the chain route, the lead
page and the parse route's guard so the three cannot drift. It **re-derives**
reconciliation rather than trusting the stored `outcome` column, because the
`Reconciled<T>` brand does not survive jsonb.

Because state is durable, a run **resumes** rather than restarts: the button walks only
outstanding files (unparsed or failed), and the route **refuses** an already-reconciled
file with `409 already_reconciled` unless the body carries `force: true` — which the UI
sends only behind a confirm naming the cost. The guard is in the route, not just the UI,
because curl still works and two tabs are two callers.

**Still not built:** no lock (two tabs can both pass the guard before either writes a
row), CIS statement parsing is still unwired, and a reconciled batch still feeds no
recompute and no return figure.
```

- [ ] **Step 4: Update `.claude/rules/admin-dashboard.md`**

In the fail-closed audit bullet, `statements_parsed` now also appears with `outcome: "denied"`. Append to that bullet:

```md
  The parse route also writes `statements_parsed` with `outcome: "denied"` when it refuses
  to re-send a file that already reconciled. That write is **best-effort, not fail-closed**
  — unlike the transmission it guards, a refusal discloses nothing, so withholding it would
  protect nothing and turn a correct 409 into a confusing 503.
```

- [ ] **Step 5: Update `CLAUDE.md`**

In the Document Intake section, the sentence stating the transport "is reached only through the admin route `POST /api/admin/bank-statements/[batchId]/parse`" should note the UI. Change it to:

```md
The transport lives outside it in [lib/anthropic/](lib/anthropic/), is reached through the
admin route `POST /api/admin/bank-statements/[batchId]/parse` — now driven from a UI in the
Bank statements card on the admin lead detail, one file per request — and is gated by
`AI_PARSE_ENABLED` ([config/ai-parse.ts](config/ai-parse.ts)), which is unset (off) by default.
```

- [ ] **Step 6: Add a corrections-ledger entry to `CLAUDE.md`**

Append to the **Corrections & gotchas** list:

```md
- **Trusting `parsed_statements.outcome` as the answer to "did this file parse?"** — the
  column is a snapshot from whenever the row was written, and the `Reconciled<T>` brand
  cannot survive jsonb, so a stored `reconciled` may disagree with what the gate says
  today. Worse, the table is **append-only**: a retry that dies at the signed-URL mint
  writes a `failed` row with `parsed: null` *after* a good attempt, so a naive "latest row
  per path" drops that file out of the batch entirely — neither reconciled nor unparsed,
  silently vanishing from a tax year. Both rules now live in one place,
  `summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](lib/bank-statements/parsed-status.ts)),
  shared by the chain route, the admin lead page and the parse route's re-transmission
  guard — because a second surface with its own copy would drift, and what it would drift
  about is whether to send a customer's bank statement to a third party again. Related:
  `parsed_statements.detail` **does** contain a transcribed balance despite its old comment
  swearing it never would; that is acceptable in that table only (the sibling `parsed`
  column holds the whole transcription) and must never be copied into
  `admin_audit_log.metadata`, whose no-figures rule is real.
```

- [ ] **Step 7: Full verification**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass.

Then, for the Cloudflare bundle (server code changed):

```bash
npm ci
npm run build
```

Expected: build succeeds. (`npm ci` inside the worktree is required — Turbopack will not resolve from the parent checkout.)

- [ ] **Step 8: Commit**

```bash
git add "app/admin/leads/[id]/page.tsx" .claude/rules/document-intake.md .claude/rules/admin-dashboard.md CLAUDE.md
git commit -m "feat(admin): trigger the statement parse from the lead detail page"
```

- [ ] **Step 9: Open the PR**

Use the repo's `/commit-push-pr` command, or equivalently push the branch and open a PR **into `develop`** with a Conventional Commit title (the title becomes the squashed commit):

```
feat(admin): drive the statement-parse routes from the lead detail page
```

---

## Manual verification (staging only)

`AI_PARSE_ENABLED` is set on staging only, and the route needs `ANTHROPIC_API_KEY`. On a staging lead with a bank-statement batch:

1. The Bank statements card shows one line per file, each "Not parsed".
2. **Parse N files** walks them one at a time — confirm in the network tab that each `/parse` request completes **before** the next begins, and that exactly one `/chain` call follows.
3. Reload: the outcomes persist (they came from `parsed_statements`, not React state).
4. Press Parse again: nothing is re-sent, because everything reconciled — the button is gone.
5. **Re-parse** on a reconciled file prompts, and only then transmits.
6. Mid-run, press **Stop**: the in-flight file completes, the next never starts.

---

## Self-Review

**Spec coverage.** Every spec section maps to a task: the summariser and the `detail` comment correction → Task 1; the chain refactor and the dropped `failedFiles` → Task 2; per-index signing → Task 3; `force`/409/`read_failed`/`stored` → Task 4; page-load state, the narrowed client shape and the `name`/`path` fallbacks → Task 5; the sequential loop, Stop, resumption, the confirm and the error-code map → Task 6; the `AI_PARSE_ENABLED` gate, mounting and docs → Task 7. The spec's "deliberately not built" list is recorded in Task 7's doc updates.

**One addition beyond the spec**, made while planning: `BankBatchParse.readFailed`. The spec specified the route's 503 on an unreadable `parsed_statements` but not what the *page* does when the same read fails. Guessing would risk re-transmission, so the runner renders "Couldn't load parse state" and offers no Parse button (Tasks 5 and 6).

**Placeholder scan.** No TBD/TODO; every code step carries the actual content.

**Type consistency.** `summariseParsedFiles(readonly (string | null)[], readonly ParsedStatementRecord[]) => FileParseStatus[]` is used identically in Tasks 2, 4 and 5. `FileParseStatus["kind"]` is the source of `BankParseFile.status`, so the four states cannot drift. `FileReport` gains `stored: boolean` in Task 4 and the component's local mirror in Task 6 matches field for field. `createSignedUrl(uploadId, index)` is declared in Task 3 and called with that arity in Task 4.
