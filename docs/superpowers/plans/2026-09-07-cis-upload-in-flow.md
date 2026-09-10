# CIS Upload In The Flow — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a files-only, skippable CIS statement upload step to the calculator immediately after lead capture, for tax year 2025/26 (6 April 2025 – 5 April 2026).

**Architecture:** A new `"cis"` step sits between `"capture"` and the existing bank-statement `"upload"` step. It authorises with the same `leadId` + `qb_sid` binding the bank-statement step already uses, because capture deliberately mints no session. Files land on the `cis_documents` row that capture already minted — the row `parsed_cis_statements.document_id` references — without claiming its token and without touching the identity columns. A new `statements_received_at` column separates "documents arrived" from `submitted_at`'s existing meaning of "the identity-bearing submission was claimed".

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest + Testing Library, Supabase (service-role), Tailwind v4 + shadcn `base-nova` on Base UI.

**Spec:** `docs/superpowers/specs/2026-09-07-cis-upload-in-flow-design.md`

## Global Constraints

- **British English** in all prose, copy, comments, commit messages and our own identifiers (`organise`, `categorise`, `behaviour`, `licence` as noun). Never respell an external identifier.
- **Never log** the upload token, storage paths, file contents, or any PII. Log error `.message` only.
- **No identity fields** at this step: no UTR, NI, full name, date of birth, address, postcode or phone.
- **No `DeclarationGate`** in the new component. It is already mounted in two flows; a third would double-record.
- **No session minted and no email sent** at this step, for the same reasons capture mints neither.
- **The token must not be claimed.** After a statements upload, `resolveToken` must still report `valid`.
- Tests use `toBeTruthy()` / `toBe(null)` — **jest-dom matchers are not installed**. Component test files need `// @vitest-environment jsdom` at the top (the default environment is `node`).
- Run `npm test`, `npm run typecheck`, `npm run lint` before every commit. Lint is Biome (`biome check .`) — `next lint` was removed in Next 16.
- ⚠️ **Do NOT apply the migration to quibo-test by hand.** The shared test database is migrated by the develop Deploy job; applying it from a feature branch first makes that job fail at "Apply database migrations" with orphan history rows.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/20260907120000_cis_documents_statements_received.sql` | Adds `statements_received_at`; documents why it is not `submitted_at` |
| `lib/case-status/store.ts` | Counts a files-only upload as documents received |
| `lib/admin/overview.ts` | Counts a files-only upload as an upload |
| `lib/admin/tables.ts`, `lib/admin/lead-detail.ts` | Surface the new column beside `submitted_at` |
| `lib/cis-documents/store.ts` | New `recordStatements` on the interface, Supabase impl and memory stub |
| `app/api/cis-documents/statements/route.ts` | The files-only endpoint |
| `components/cis-documents/CisStatementUploadForm.tsx` | The step's client island |
| `lib/calculator/steps.ts`, `lib/calculator/resume.ts`, `components/Calculator.tsx` | The `"cis"` step and its wiring |

---

### Task 1: The `statements_received_at` column and every reader of it

**Files:**
- Create: `supabase/migrations/20260907120000_cis_documents_statements_received.sql`
- Modify: `lib/case-status/store.ts` (the `cis` count in `loadCaseArtefacts`)
- Modify: `lib/admin/overview.ts` (`cisSubmittedLeadIds`)
- Modify: `lib/admin/tables.ts:141,147` (select list + column list)
- Modify: `lib/admin/lead-detail.ts:46,287,297` (type, select list, mapping)
- Test: `test/migrations.test.ts` (existing — run it, do not edit)

**Interfaces:**
- Consumes: nothing.
- Produces: the column `public.cis_documents.statements_received_at timestamptz`. `CisDocumentRow` in `lib/admin/lead-detail.ts` gains `statementsReceivedAt: string | null`.

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260907120000_cis_documents_statements_received.sql`:

```sql
-- CIS statements can now arrive WITHOUT the identity-bearing submission, from the
-- in-calculator step added for Rich's page 4 (6 Apr 2025 - 5 Apr 2026). That splits a
-- meaning `submitted_at` was carrying two of.
--
-- `submitted_at` means: the full submission was claimed - UTR, NI, date of birth and
-- the SA100 page TR 1 identity fields are stored, and the token is spent (single-use).
-- `statements_received_at` means: statement files are in the bucket for this row, and
-- nothing else was collected. The token is NOT spent, so the tokenised link keeps
-- working for both the CIS submission and the repeatable bank-statement door.
--
-- ⚠️ ANY NEW READER ASKING "did this customer send us documents?" MUST CHECK BOTH.
-- Checking only `submitted_at` silently reports a subbie who uploaded twelve monthly
-- statements through the calculator as having sent nothing. Two readers were updated
-- with this migration and are the pattern to copy:
--   * lib/case-status/store.ts   - drives the SUBBIE'S OWN case status
--   * lib/admin/overview.ts      - "leads with a submitted CIS upload"
-- Setting `submitted_at` from a files-only upload instead is NOT the fix: it would
-- claim the token and close the identity door on the customer's own emailed link.
--
-- No function is created or recreated here, so the SECURITY DEFINER grant trap in
-- .claude/rules/migrations.md does not apply to this migration.

alter table public.cis_documents
  add column if not exists statements_received_at timestamptz;

comment on column public.cis_documents.statements_received_at is
  'When statement files first arrived for this row WITHOUT the identity-bearing submission (the in-calculator CIS step). Stamped once, on the first batch. NULL means no files-only upload has happened - it does NOT mean no documents were sent, because a full submission stamps submitted_at instead. Any "have we got their documents?" check must consider BOTH columns.';

comment on table public.cis_documents is
  'Tokenised CIS document uploads (UTR/NI + statement files). One row per upload token, minted at link creation or at web capture. Two ways files arrive: the identity-bearing submission (submitted_at set, token spent) or the in-calculator files-only step (statements_received_at set, token NOT spent). Server-only: written via the service role; RLS on with no policies blocks client access. UTR/NI stored pgcrypto-encrypted (bytea); never log the key, plaintext PII, or file contents.';
```

- [ ] **Step 2: Run the migration guard to verify the version is free**

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS. A duplicate 14-digit prefix fails here rather than at deploy time.

- [ ] **Step 3: Teach the customer-facing case status about the new column**

In `lib/case-status/store.ts`, replace the `cis` entry of the `Promise.all` array. It currently reads:

```ts
    // Claimed submissions only: a minted-but-unused row is a link we sent, not
    // a document they returned.
    counted("cis_documents")
      .eq("lead_id", leadId)
      .not("submitted_at", "is", null),
```

with:

```ts
    // A minted-but-unused row is a link we sent, not a document they returned — so
    // one of the two arrival markers must be set. `submitted_at` is the
    // identity-bearing submission; `statements_received_at` is the in-calculator
    // files-only step. Checking only the first told a subbie who had just uploaded
    // twelve statements that we were still awaiting their documents.
    counted("cis_documents")
      .eq("lead_id", leadId)
      .or(
        "submitted_at.not.is.null,statements_received_at.not.is.null",
      ),
```

- [ ] **Step 4: Teach the admin overview about the new column**

In `lib/admin/overview.ts`, update `cisSubmittedLeadIds`. Replace its docblock and the `.not(...)` line:

```ts
/**
 * Leads that have sent us CIS documents. A cis_documents row exists from the moment a
 * link is minted, so a marker is what proves the customer uploaded anything — and there
 * are TWO: `submitted_at` (the identity-bearing submission) and `statements_received_at`
 * (the in-calculator files-only step). Either counts.
 */
async function cisSubmittedLeadIds(): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("cis_documents")
      .select("lead_id")
      .not("lead_id", "is", null)
      .or("submitted_at.not.is.null,statements_received_at.not.is.null")
      .range(0, DEFAULT_ROW_CAP - 1);
    return toLeadIdSet(data, error);
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Surface the column in the admin table**

In `lib/admin/tables.ts`, add `statements_received_at` to the select list on line 141 (after `submitted_at`) and add a column after the existing `Submitted` entry on line 147:

```ts
      { key: "statements_received_at", label: "Statements in", kind: "datetime" },
```

Both columns are shown, never one instead of the other: an operator has to be able to tell a files-only upload from a full submission, which is the whole reason the column exists.

- [ ] **Step 6: Surface the column on the lead detail page**

In `lib/admin/lead-detail.ts`: add `statementsReceivedAt: string | null;` to the interface beside `submittedAt` (line 46), add `statements_received_at` to the select string (line 287), and add the mapping beside line 297:

```ts
      statementsReceivedAt: (d.statements_received_at as string) ?? null,
```

- [ ] **Step 7: Run the full suite, typecheck and lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass. No existing test asserts the old single-column behaviour, so nothing should need editing.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20260907120000_cis_documents_statements_received.sql lib/case-status/store.ts lib/admin/overview.ts lib/admin/tables.ts lib/admin/lead-detail.ts
git commit -m "feat(cis): separate statements-received from the claimed CIS submission"
```

---

### Task 2: `recordStatements` on the CIS document store

**Files:**
- Modify: `lib/cis-documents/store.ts`
- Test: `lib/cis-documents/store.test.ts`

**Interfaces:**
- Consumes: `statements_received_at` from Task 1. `UploadFile` and `validateStatementFiles` from `@/lib/uploads/files`. `MAX_STATEMENT_FILES` from `@/config/uploads`. `cisFileMetadata(file, path)` → `{ name, type, size, path }`, already exported from this module.
- Produces:

```ts
export interface RecordStatementsInput {
  leadId: string;
  sessionId: string;
  consent: boolean;
  /** Server-stamped ISO string; never read from the client. */
  consentAt: string;
  files: UploadFile[];
}

export interface RecordStatementsResult {
  ok: boolean;
  error?: string;
}

// on interface CisDocumentStore:
recordStatements(input: RecordStatementsInput): Promise<RecordStatementsResult>;
```

- [ ] **Step 1: Write the failing tests**

Append to `lib/cis-documents/store.test.ts`. These run against `MemoryCisDocumentStore`, which is how this module is already tested — the Supabase implementation is exercised in production, not here.

```ts
describe("recordStatements — files-only CIS statements", () => {
  const input = (over: Partial<RecordStatementsInput> = {}) => ({
    leadId: "lead-1",
    sessionId: "sid-1",
    consent: true,
    consentAt: new Date().toISOString(),
    files: [pdf()],
    ...over,
  });

  it("accepts a statements-only batch", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input());
    expect(res.ok).toBe(true);
  });

  it("DOES NOT claim the token — the emailed link keeps working", async () => {
    // The invariant the whole design rests on. Claiming it here would make
    // resolveToken report "used", closing the identity door and the repeatable
    // bank-statement door on the subbie's own link.
    const store = new MemoryCisDocumentStore();
    const link = await store.createUploadLink("lead-1");
    expect(link.ok).toBe(true);

    await store.recordStatements(input());

    const token = link.token as string;
    expect((await store.resolveToken(token)).status).toBe("valid");
  });

  it("refuses an empty file set", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ files: [] }));
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it("refuses more files than the CIS cap", async () => {
    const store = new MemoryCisDocumentStore();
    const tooMany = Array.from({ length: MAX_STATEMENT_FILES + 1 }, pdf);
    const res = await store.recordStatements(input({ files: tooMany }));
    expect(res.ok).toBe(false);
  });

  it("refuses a missing session id", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ sessionId: "  " }));
    expect(res.ok).toBe(false);
  });

  it("refuses an unticked consent box", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ consent: false }));
    expect(res.ok).toBe(false);
  });

  it("never logs file contents or the token", async () => {
    const store = new MemoryCisDocumentStore();
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const link = await store.createUploadLink("lead-1");
    await store.recordStatements(input());
    const logged = [...spy.mock.calls, ...errSpy.mock.calls]
      .flat()
      .map(String)
      .join(" ");
    expect(logged).not.toContain(link.token as string);
    expect(logged).not.toContain("statement.pdf");
    spy.mockRestore();
    errSpy.mockRestore();
  });
});
```

Add `MAX_STATEMENT_FILES` and `RecordStatementsInput` to the file's imports.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/cis-documents/store.test.ts`
Expected: FAIL — `store.recordStatements is not a function`.

- [ ] **Step 3: Add the types and the interface method**

In `lib/cis-documents/store.ts`, after `SubmitResult`:

```ts
/**
 * A files-only CIS statement batch from the in-calculator step (Rich's page 4).
 *
 * Deliberately carries NO identity: no UTR, NI, name, date of birth or address. Those
 * are collected once, later, by `prepare_return` for the SA100. Asking for a National
 * Insurance number before the subbie has seen their refund figure is the thing Rich's
 * v3.3 pack calls capturing too much.
 */
export interface RecordStatementsInput {
  leadId: string;
  /** qb_sid at upload time — must match the session stamped on the lead at capture. */
  sessionId: string;
  consent: boolean;
  /** Server-stamped ISO string; never read from the client. */
  consentAt: string;
  files: UploadFile[];
}

export interface RecordStatementsResult {
  ok: boolean;
  error?: string;
}
```

On `interface CisDocumentStore`, after `submitCisDocuments`:

```ts
  /**
   * Record a files-only statement batch for a lead, from the in-calculator step.
   *
   * ⚠️ MUST NOT CLAIM THE TOKEN. It stamps `statements_received_at`, never
   * `submitted_at`, so `resolveToken` still reports `valid` afterwards and the
   * subbie's emailed link keeps opening both the CIS submission and the repeatable
   * bank-statement door. It never writes the identity columns.
   */
  recordStatements(input: RecordStatementsInput): Promise<RecordStatementsResult>;
```

Add a shared validator beside `validateSubmission`:

```ts
/** Shape validation for a files-only batch. Never trusts the client's own guard. */
function validateStatementsOnly(input: RecordStatementsInput): string | null {
  if (!input.leadId || input.leadId.trim().length === 0) {
    return "A lead id is required.";
  }
  if (!input.sessionId || input.sessionId.trim().length === 0) {
    return "We couldn't match this upload to your session. Please start again.";
  }
  if (!input.consent) {
    return "Please tick the box so we can store and check your statements.";
  }
  return validateStatementFiles(input.files, MAX_STATEMENT_FILES);
}
```

Import `MAX_STATEMENT_FILES` from `@/config/uploads` and `validateStatementFiles` from `@/lib/uploads/files` if not already imported.

- [ ] **Step 4: Implement it on the memory stub**

Add to `MemoryCisDocumentStore`. Give the token map a `statementsReceivedAt` field so a dev session behaves, then:

```ts
  async recordStatements(
    input: RecordStatementsInput,
  ): Promise<RecordStatementsResult> {
    const validationError = validateStatementsOnly(input);
    if (validationError) return { ok: false, error: validationError };

    // No `leads` table here, so the session↔lead binding cannot be checked: the
    // Supabase implementation owns it, exactly as it owns encryption and storage.
    // Shape only, and never a log line naming a file or a token.
    const existing = [...this.tokens.entries()].find(
      ([, v]) => v.leadId === input.leadId && !v.revoked,
    );
    if (existing) {
      existing[1].statementsReceivedAt =
        existing[1].statementsReceivedAt ?? input.consentAt;
      return { ok: true };
    }
    const minted = await this.createUploadLink(input.leadId);
    if (!minted.ok) return { ok: false, error: minted.error };
    return { ok: true };
  }
```

- [ ] **Step 5: Implement it on the Supabase store**

Add to `SupabaseCisDocumentStore`:

```ts
  async recordStatements(
    input: RecordStatementsInput,
  ): Promise<RecordStatementsResult> {
    const validationError = validateStatementsOnly(input);
    if (validationError) return { ok: false, error: validationError };

    // Bind the upload to the lead: the leadId (unguessable UUID) is the real secret,
    // the session match is defence-in-depth. Same check as the bank-statement session
    // door — see lib/bank-statements/store.ts.
    const { data: lead, error: leadError } = await this.client
      .from("leads")
      .select("id, session_id")
      .eq("id", input.leadId)
      .maybeSingle();
    if (leadError) {
      console.error("[cis] lead lookup failed", leadError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }
    if (!lead || lead.session_id !== input.sessionId) {
      return {
        ok: false,
        error:
          "We couldn't match this upload to your session. Please start again.",
      };
    }

    // The row to fill: the most recent live link for this lead. Nothing dedupes
    // unspent tokens, so "most recent unexpired and unrevoked" is the rule — a
    // web-captured lead has exactly one, minted by provisionCapturedLead.
    const nowIso = new Date().toISOString();
    const { data: rows, error: rowError } = await this.client
      .from("cis_documents")
      .select("upload_token, files, statements_received_at, consent_at")
      .eq("lead_id", input.leadId)
      .is("revoked_at", null)
      .gt("token_expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1);
    if (rowError) {
      console.error("[cis] statements row lookup failed", rowError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }

    let token = rows?.[0]?.upload_token as string | undefined;
    let existingFiles = (rows?.[0]?.files ?? []) as ReturnType<
      typeof cisFileMetadata
    >[];
    let alreadyReceivedAt = rows?.[0]?.statements_received_at as string | null;
    let alreadyConsentAt = rows?.[0]?.consent_at as string | null;

    // No live link — mint one rather than refusing. The subbie is mid-journey and the
    // row is only ever a container here; nothing is emailed and no session is granted.
    if (!token) {
      const minted = await this.createUploadLink(input.leadId);
      if (!minted.ok || !minted.token) {
        return {
          ok: false,
          error: "Could not process your upload. Please try again.",
        };
      }
      token = minted.token;
      existingFiles = [];
      alreadyReceivedAt = null;
      alreadyConsentAt = null;
    }

    // Upload sequentially to bound Worker memory (128MB). upsert:true keeps a retry
    // idempotent per filename, which is why the metadata below dedupes by path.
    const stored = [...existingFiles];
    for (const file of input.files) {
      const path = `${input.leadId}/${token}/${sanitiseFilename(file.name)}`;
      const { error: uploadError } = await this.client.storage
        .from(BUCKET)
        .upload(path, file.bytes, { contentType: file.type, upsert: true });
      if (uploadError) {
        // Message only — never a path, never the token.
        console.error("[cis] statement upload failed", uploadError.message);
        return {
          ok: false,
          error: "Couldn't upload one of your files. Please try again.",
        };
      }
      const meta = cisFileMetadata(file, path);
      // APPEND, deduped by path. The identity-bearing submit replaces this array
      // wholesale because it owns the whole batch; this step can run twice (skip,
      // then come back), and replacing would drop the first batch's metadata while
      // its objects stay in the bucket.
      if (!stored.some((f) => f.path === meta.path)) stored.push(meta);
    }

    // `statements_received_at` answers "when did documents FIRST arrive", so it is
    // stamped once. `submitted_at` is deliberately untouched: stamping it would claim
    // the token and shut the subbie's own link.
    const { error: updateError } = await this.client
      .from("cis_documents")
      .update({
        files: stored,
        statements_received_at: alreadyReceivedAt ?? input.consentAt,
        consent_at: alreadyConsentAt ?? input.consentAt,
      })
      .eq("upload_token", token);
    if (updateError) {
      console.error("[cis] statements not recorded", updateError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }

    return { ok: true };
  }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/cis-documents/store.test.ts`
Expected: PASS, including the "DOES NOT claim the token" case.

- [ ] **Step 7: Run the full suite, typecheck and lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add lib/cis-documents/store.ts lib/cis-documents/store.test.ts
git commit -m "feat(cis): record a files-only statement batch without claiming the token"
```

---

### Task 3: `POST /api/cis-documents/statements`

**Files:**
- Create: `app/api/cis-documents/statements/route.ts`
- Test: `app/api/cis-documents/statements/route.test.ts`

**Interfaces:**
- Consumes: `getCisDocumentStore().recordStatements(...)` from Task 2. `notifyOpsDocumentsReceived(leadId, "cis")` from `@/lib/ops/notify`.
- Produces: the endpoint `POST /api/cis-documents/statements`, accepting multipart fields `leadId`, `sessionId`, `consent`, and repeated `files`. Responds `201` on success, `400` otherwise, body `{ ok, error? }`.

- [ ] **Step 1: Write the failing tests**

Create `app/api/cis-documents/statements/route.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = {
  recordStatements: vi.fn(),
  notify: vi.fn(),
};

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ recordStatements: h.recordStatements }),
}));

vi.mock("@/lib/ops/notify", () => ({
  notifyOpsDocumentsReceived: (leadId: string, kind: string) =>
    h.notify(leadId, kind),
}));

const { POST } = await import("./route");

/** A multipart request with the given fields; `files` may repeat. */
function req(fields: Record<string, string>, files: File[] = []): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  for (const f of files) body.append("files", f);
  return new Request("http://localhost/api/cis-documents/statements", {
    method: "POST",
    body,
  });
}

const pdf = () =>
  new File([new Uint8Array([1, 2, 3])], "cis-april.pdf", {
    type: "application/pdf",
  });

const valid = { leadId: "lead-1", sessionId: "sid-1", consent: "true" };

beforeEach(() => {
  h.recordStatements.mockReset().mockResolvedValue({ ok: true });
  h.notify.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/cis-documents/statements", () => {
  it("stores a batch and returns 201", async () => {
    const res = await POST(req(valid, [pdf()]));
    expect(res.status).toBe(201);
    expect(h.recordStatements).toHaveBeenCalledTimes(1);
  });

  it("refuses a missing session id without reaching the store", async () => {
    const res = await POST(
      req({ leadId: "lead-1", sessionId: "", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(400);
    expect(h.recordStatements).not.toHaveBeenCalled();
  });

  it("refuses an empty file set without reaching the store", async () => {
    const res = await POST(req(valid, []));
    expect(res.status).toBe(400);
    expect(h.recordStatements).not.toHaveBeenCalled();
  });

  it("server-stamps consentAt rather than reading it from the client", async () => {
    await POST(
      req({ ...valid, consentAt: "1999-01-01T00:00:00.000Z" }, [pdf()]),
    );
    const arg = h.recordStatements.mock.calls[0][0];
    expect(arg.consentAt).not.toBe("1999-01-01T00:00:00.000Z");
    expect(Number.isNaN(Date.parse(arg.consentAt))).toBe(false);
  });

  it("passes NO identity field to the store, even when the client sends one", async () => {
    // The client cannot opt this step into collecting PII.
    await POST(req({ ...valid, utr: "1234567890", ni: "QQ123456C" }, [pdf()]));
    const arg = h.recordStatements.mock.calls[0][0];
    expect("utr" in arg).toBe(false);
    expect("ni" in arg).toBe(false);
  });

  it("tells ops the CIS documents arrived", async () => {
    await POST(req(valid, [pdf()]));
    expect(h.notify).toHaveBeenCalledWith("lead-1", "cis");
  });

  it("does not tell ops anything when the store refused", async () => {
    h.recordStatements.mockResolvedValue({ ok: false, error: "nope" });
    const res = await POST(req(valid, [pdf()]));
    expect(res.status).toBe(400);
    expect(h.notify).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run app/api/cis-documents/statements/route.test.ts`
Expected: FAIL — cannot resolve `./route`.

- [ ] **Step 3: Write the route**

Create `app/api/cis-documents/statements/route.ts`:

```ts
/**
 * POST /api/cis-documents/statements — accept a FILES-ONLY CIS statement batch.
 *
 * The in-calculator step after lead capture (Rich's page 4): the subbie's CIS payment
 * and deduction statements for 6 Apr 2025 - 5 Apr 2026. Receives multipart form-data
 * (leadId + sessionId + consent + files) and re-validates server-side, never trusting
 * the client guard.
 *
 * DELIBERATELY NOT the same thing as POST /api/cis-documents/submit, which is the
 * identity-bearing submission behind the tokenised link. This route:
 *   * collects NO UTR, NI, name, date of birth, address, postcode or phone;
 *   * does NOT claim the upload token, so the emailed link keeps working;
 *   * stamps `statements_received_at`, never `submitted_at`.
 * There is no by-token variant on purpose: the tokenised page already has its own CIS
 * door, so a second one would add a door without adding a journey.
 *
 * IMPORTANT: never log file contents, storage paths, or the upload token.
 */

import { NextResponse } from "next/server";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { notifyOpsDocumentsReceived } from "@/lib/ops/notify";
import { type UploadFile, validateStatementFiles } from "@/lib/uploads/files";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const asString = (v: FormDataEntryValue | null): string =>
  typeof v === "string" ? v : "";

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  const leadId = asString(form.get("leadId")).trim();
  const sessionId = asString(form.get("sessionId")).trim();
  if (leadId.length === 0 || sessionId.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "We couldn't match this upload to your session. Please start again.",
      },
      { status: 400 },
    );
  }

  const consent = asString(form.get("consent")) === "true";

  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check before reading bytes into memory (the store re-validates; this
  // avoids buffering an oversized payload needlessly).
  const fileError = validateStatementFiles(
    fileEntries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    MAX_STATEMENT_FILES,
  );
  if (fileError) {
    return NextResponse.json({ ok: false, error: fileError }, { status: 400 });
  }

  // Read each file sequentially to bound Worker memory (128MB), releasing as we go.
  const files: UploadFile[] = [];
  for (const file of fileEntries) {
    files.push({
      name: file.name,
      type: file.type,
      size: file.size,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  }

  // Only these five fields are built into the store input. A client that posts `utr`
  // or `ni` is ignored rather than stored — data minimisation means the server must
  // decline to accept the field, not merely stop asking for it.
  const result = await getCisDocumentStore().recordStatements({
    leadId,
    sessionId,
    consent,
    // Server-stamped, never client-supplied (mirrors /api/leads and /api/contact).
    consentAt: new Date().toISOString(),
    files,
  });

  // Ops alert only on success, and only after the files are actually stored — a
  // "documents received" text for a failed upload sends someone looking for nothing.
  if (result.ok) await notifyOpsDocumentsReceived(leadId, "cis");

  // Most non-ok results are client-correctable (bad files, session mismatch), so 400.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run app/api/cis-documents/statements/route.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Run the full suite, typecheck and lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add app/api/cis-documents/statements/route.ts app/api/cis-documents/statements/route.test.ts
git commit -m "feat(cis): add the files-only CIS statements endpoint"
```

---

### Task 4: The `CisStatementUploadForm` component

**Files:**
- Create: `components/cis-documents/CisStatementUploadForm.tsx`
- Test: `components/cis-documents/CisStatementUploadForm.test.tsx`

**Interfaces:**
- Consumes: `POST /api/cis-documents/statements` from Task 3. `useSelectedFiles(maxFiles)` from `@/lib/uploads/use-selected-files`, exposing `.files`, `.add(FileList | null)`, `.remove(index)`, `.clear()`, `.validate()`, `.error`, `.atLimit`. `SelectedFiles` from `@/components/upload/SelectedFiles` with props `{ files, maxFiles, onRemove, onClear }`.
- Produces:

```ts
export function CisStatementUploadForm({
  leadId,
  sessionId,
  onDone,
  onSkip,
}: {
  leadId: string;
  sessionId: string;
  onDone: () => void;
  onSkip: () => void;
}): JSX.Element;
```

Note this takes `leadId` + `sessionId` directly rather than the bank form's discriminated `ownership` union. There is exactly one door here, so a union would model a choice that does not exist; if a second door is ever added, convert it to a union then, as the bank form did.

⚠️ **`components/cis-documents` is inside `test/customer-flow-size-scale.test.ts`'s SCOPE**, which scans `className="…"` literals and fails a hand-patched control height or a hand-rolled CTA pill (`rounded-full` + `py-*` + `font-bold`). The classes below are copied from the bank form precisely so this passes: full-width actions use `className="w-full"` at the stock size, never a bespoke height. The `h-11 w-11` on the success panel's `tb-mark` span is explicitly exempt in that test as a decorative brand chip — do not "fix" it to something else.

- [ ] **Step 1: Write the failing tests**

Create `components/cis-documents/CisStatementUploadForm.test.tsx`:

⚠️ Two jsdom facts this test file must respect, both learned the hard way by the two existing upload-form tests:

- **`fireEvent.change(input, { target: { files: [...] } })` does not work** — `input.files` is read-only in jsdom. Use `pick()` from `test/stubs/file-picker.ts`, which defines the property directly. `pdf(name)` from the same stub also gives the file a controllable `size`/`lastModified`, both of which are part of the selection hook's dedupe key.
- **`getByLabelText(/statements/i)` finds several nodes** — "statements" also appears in the submit button and the hint copy. Get the input with `fileInputIn(container)` instead.

```tsx
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fileInputIn,
  pdf,
  pick,
} from "../../test/stubs/file-picker";
import { CisStatementUploadForm } from "./CisStatementUploadForm";

const onDone = vi.fn();
const onSkip = vi.fn();

afterEach(cleanup);

/** Render and return the one file input, as both upload-form tests do. */
function renderForm() {
  const { container } = render(
    <CisStatementUploadForm
      leadId="lead-1"
      sessionId="sid-1"
      onDone={onDone}
      onSkip={onSkip}
    />,
  );
  return fileInputIn(container);
}

beforeEach(() => {
  onDone.mockReset();
  onSkip.mockReset();
  vi.restoreAllMocks();
});

describe("CisStatementUploadForm", () => {
  it("names the tax year Rich specified", () => {
    renderForm();
    expect(screen.getByText(/6 April 2025/)).toBeTruthy();
    expect(screen.getByText(/5 April 2026/)).toBeTruthy();
  });

  it("explains what a CIS statement is", () => {
    // A subbie who has never filed does not recognise the term.
    renderForm();
    expect(screen.getByText(/deduction/i)).toBeTruthy();
  });

  it("offers a way to skip", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: /later/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("asks for NO identity field — no UTR, NI, date of birth or address", () => {
    // Asserted as an absence: re-adding these would look like a correctness win and
    // would silently move return-quality PII collection before the refund figure.
    renderForm();
    expect(screen.queryByLabelText(/utr/i)).toBe(null);
    expect(screen.queryByLabelText(/national insurance/i)).toBe(null);
    expect(screen.queryByLabelText(/date of birth/i)).toBe(null);
    expect(screen.queryByLabelText(/address/i)).toBe(null);
    expect(screen.queryByLabelText(/postcode/i)).toBe(null);
  });

  it("shows no declaration statements — the gate belongs to the return", () => {
    renderForm();
    expect(screen.queryByText(/to the best of my knowledge/i)).toBe(null);
  });

  it("posts to the files-only endpoint and continues on success", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /send my statements/i }));

    await screen.findByText(/statements received/i);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/cis-documents/statements");
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("sends the lead and session as the ownership proof", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /send my statements/i }));

    await screen.findByText(/statements received/i);
    const body = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].body as FormData;
    expect(body.get("leadId")).toBe("lead-1");
    expect(body.get("sessionId")).toBe("sid-1");
  });

  it("surfaces the server's refusal and does not continue", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "Files too big." }), {
        status: 400,
      }),
    );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /send my statements/i }));

    await screen.findByText(/files too big/i);
    expect(onDone).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/cis-documents/CisStatementUploadForm.test.tsx`
Expected: FAIL — cannot resolve `./CisStatementUploadForm`.

- [ ] **Step 3: Write the component**

Create `components/cis-documents/CisStatementUploadForm.tsx`:

```tsx
"use client";

/**
 * CIS statement upload (client island) — the calculator's step after lead capture,
 * Rich's page 4: "they need load CIS statements for April 25 to April 26".
 *
 * FILES ONLY. Mirrors components/bank-statements/StatementUploadForm.tsx but is
 * deliberately the simpler thing: no account label, no period pickers (the year is
 * fixed and stated), and — the part that matters — none of the UTR / NI / date of
 * birth / address fields that components/cis-documents/CisUploadForm.tsx collects.
 * That form is the identity-bearing submission behind the tokenised link and stays
 * exactly as it is; this one collects documents from a subbie who is mid-journey and
 * has not yet seen their refund figure.
 *
 * It also mounts NO DeclarationGate. The four declaration statements are about the
 * return being prepared, not about handing over a statement, and they are already
 * recorded in two flows.
 *
 * The client guards are a courtesy; the route and store re-validate and are
 * authoritative — including the session↔lead binding, which is never checked here.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldContent, FieldError } from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

// Consent is the only text-ish field, so the schema is one required boolean. The
// server re-validates and is authoritative.
const uploadSchema = z.object({
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your statements.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function CisStatementUploadForm({
  leadId,
  sessionId,
  onDone,
  onSkip,
}: {
  leadId: string;
  sessionId: string;
  /** Continue to the next step (the bank-statement upload). */
  onDone: () => void;
  /** Skip path — the link stays live, so this is not a dead end. */
  onSkip: () => void;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move focus
    // to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: { consent: false },
  });
  // Shared with the bank form and the tokenised CIS form, so "add in batches",
  // "remove one", "remove all" and the cap cannot drift between them.
  const selected = useSelectedFiles(MAX_STATEMENT_FILES);
  const files = selected.files;
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const consentGiven = form.watch("consent");

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    // The one place an empty selection IS an error — see the hook's `validate`.
    if (selected.validate()) return;

    const body = new FormData();
    body.set("leadId", leadId);
    body.set("sessionId", sessionId);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch("/api/cis-documents/statements", {
        method: "POST",
        body,
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    if (!result.ok) {
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div className="p-2 text-center">
        {/* Decorative brandmark — aria-hidden, since the heading follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Next we&apos;ll ask for the bank
          statements that show what you spent on work.
        </p>
        <div className="mt-5">
          <Button type="button" onClick={onDone} className="w-auto">
            Continue →
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="p-1">
        <FormErrorSummary className="mb-4" />

        <h2 className="text-2xl font-bold">Send us your CIS statements</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          These are the monthly payment and deduction statements your contractor
          gives you — they show what you were paid and how much CIS came off. We
          need the ones covering 6 April 2025 to 5 April 2026.
        </p>

        <FormItem className="mt-4">
          <FormLabel>
            Statements{" "}
            <span className="text-muted-foreground font-normal">
              (PDF or photo — up to {MAX_STATEMENT_FILES} files,{" "}
              {MAX_STATEMENT_FILE_MB}MB each)
            </span>
          </FormLabel>
          <p
            id="cis-statement-upload-hint"
            className="text-muted-foreground -mt-1 text-xs leading-relaxed"
          >
            Usually one a month, so twelve for the year — but send whatever you
            have. You can add them in batches; they build up in the list below.
          </p>
          <FormControl>
            <Input
              type="file"
              multiple
              accept={ACCEPT}
              // See the note in StatementUploadForm: the stock Input is h-8 with
              // py-1, leaving a content box shorter than the 24px file button, so
              // the vertical padding is dropped and the button centred instead.
              className="cursor-pointer py-0 file:align-middle"
              disabled={selected.atLimit}
              aria-describedby="cis-statement-upload-hint"
              onChange={(e) => {
                selected.add(e.target.files);
                // Clear the native value so the SAME file can be picked again after
                // being removed; otherwise the change event never fires.
                e.target.value = "";
              }}
            />
          </FormControl>
          {selected.atLimit && (
            <p className="text-muted-foreground mt-1 text-xs">
              That&apos;s the maximum of {MAX_STATEMENT_FILES}. Remove one to
              swap it for another.
            </p>
          )}
          {selected.error && (
            <FieldError className="mt-1 font-medium">
              {selected.error}
            </FieldError>
          )}

          <SelectedFiles
            files={files}
            maxFiles={MAX_STATEMENT_FILES}
            onRemove={selected.remove}
            onClear={selected.clear}
          />
        </FormItem>

        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-5">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  I agree to Quibo securely storing these statements to check my
                  refund.
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <Button
            type="submit"
            disabled={form.formState.isSubmitting || !consentGiven}
            className="w-full"
          >
            {form.formState.isSubmitting ? (
              <>
                <Spinner />
                Sending…
              </>
            ) : (
              "Send my statements"
            )}
          </Button>
          <Button
            type="button"
            variant="subtle-link"
            className="w-full"
            onClick={onSkip}
          >
            I&apos;ll do this later
          </Button>
        </div>
      </form>
    </Form>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run components/cis-documents/CisStatementUploadForm.test.tsx`
Expected: PASS (8 tests).

- [ ] **Step 5: Run the full suite, typecheck and lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add components/cis-documents/CisStatementUploadForm.tsx components/cis-documents/CisStatementUploadForm.test.tsx
git commit -m "feat(cis): add the in-flow CIS statement upload form"
```

---

### Task 5: Wire `"cis"` into the calculator flow

**Files:**
- Modify: `lib/calculator/steps.ts` (the `CALC_STEPS` array and the comment block above it)
- Modify: `lib/calculator/resume.ts:347` (the `clampStep` arm)
- Modify: `components/Calculator.tsx:591` (`onCaptured`) and the step render block after line 601
- Test: `lib/calculator/steps.test.ts`, `lib/calculator/clamp-step.test.ts`, `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: `CisStatementUploadForm` from Task 4. `getOrCreateFunctionalSessionId()` from `@/lib/session`.
- Produces: the step token `"cis"` in the `Step` union, live between `"capture"` and `"upload"`.

- [ ] **Step 1: Write the failing tests**

In `lib/calculator/steps.test.ts`:

```ts
it("parses the CIS statement step", () => {
  expect(parseStep("cis")).toBe("cis");
});
```

In `lib/calculator/clamp-step.test.ts`, add to the existing describe (`CAPTURED` and `CAPTURED_NO_ID` are existing fixtures in that file):

```ts
it("clamps a cold-load ?step=cis exactly as ?step=upload", () => {
  // Same reasoning as "upload": the step needs a lead behind it, and a shared or
  // hand-edited URL has none.
  expect(clampStep("cis", CAPTURED)).toBe("cis");
  expect(clampStep("cis", CAPTURED_NO_ID)).toBe("done");
});

it("still resolves a restored ?step=upload to the BANK step, not back to cis", () => {
  // The regression this guards: folding "upload" in with "capture" would bounce a
  // subbie who reloaded on the bank-statement step into re-skipping the CIS one.
  expect(clampStep("upload", CAPTURED)).toBe("upload");
});

it("resolves a restored ?step=capture to the CIS step", () => {
  // "capture" means "wherever the live flow goes next", and onCaptured now pushes cis.
  expect(clampStep("capture", CAPTURED)).toBe("cis");
});
```

In `components/Calculator.test.tsx`, add to the sign-in-link describe. ⚠️ `captureThenSkipToDone` (line 579) is the real helper — there is no `captureALead` — and it currently clicks "I'll do this later" **once** to reach `done`. With a step inserted, one click lands on the bank step, so **the helper itself needs a second click** (Step 6 below). Add this test alongside:

```ts
it("sends a captured lead to the CIS step, not straight to the bank upload", async () => {
  // Rich's order: CIS statements (page 4) come before bank statements (page 5).
  // Uses the capture half of captureThenSkipToDone and stops before the skips.
  await captureThenCisStep();
  expect(screen.getByText(/send us your CIS statements/i)).toBeTruthy();
});
```

To make that possible without duplicating the capture drive, split `captureThenSkipToDone` into `captureThenCisStep()` (everything up to and including the capture submit at line 630) and a `captureThenSkipToDone()` that awaits it and then performs the two skip clicks. Every existing caller of `captureThenSkipToDone` keeps working unchanged.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/calculator/steps.test.ts lib/calculator/clamp-step.test.ts components/Calculator.test.tsx`
Expected: FAIL — `parseStep("cis")` returns null and the CIS heading is absent.

- [ ] **Step 3: Add the step to the vocabulary**

In `lib/calculator/steps.ts`, add `"cis",` between `"capture",` and `"upload",` in `CALC_STEPS`, and add this to the comment block above it:

```
// "cis" is the CIS statement upload, reached FROM "capture": the monthly payment and
// deduction statements for the tax year (Rich's page 4). Files only — no UTR/NI/DOB,
// which components/cis-documents/CisUploadForm.tsx collects on the tokenised link
// instead — and skippable, like "upload". Note "upload" is the BANK-statement step
// (Rich's page 5) and keeps that name; renaming it would churn clampStep, resume and
// every live ?step=upload URL for no behavioural gain.
```

- [ ] **Step 4: Clamp it**

In `lib/calculator/resume.ts`, the arm at line 347 currently reads:

```ts
  if (requested === "upload" || requested === "capture") {
    return ctx.hasLeadId ? "upload" : "done";
  }
```

Split it, so each step resolves to ITSELF and only `"capture"` retargets:

```ts
  // "capture" resolves to wherever the live flow goes NEXT, which is the CIS step
  // since onCaptured pushes it — that equivalence is the whole point of this arm.
  if (requested === "capture") {
    return ctx.hasLeadId ? "cis" : "done";
  }
  // The two upload steps each resolve to THEMSELVES. Deliberately not folded in with
  // "capture" above: sending a restored ?step=upload back to "cis" would bounce a
  // subbie who reloaded on the bank-statement step into re-skipping the CIS one, and
  // both steps need the same thing (a lead to bind the upload to) and nothing more.
  if (requested === "cis" || requested === "upload") {
    return ctx.hasLeadId ? requested : "done";
  }
```

- [ ] **Step 5: Wire the step in the calculator**

In `components/Calculator.tsx`, change line 591 from `if (id) setStep("upload");` to `if (id) setStep("cis");` and update its comment:

```ts
            // Continue into the CIS statement upload (Rich's page 4), which continues
            // to the bank-statement step; if we somehow got no lead id back, skip
            // straight to done (neither upload can be bound).
            if (id) setStep("cis");
```

Then add the render block immediately before the `{step === "upload" && ...}` block:

```tsx
      {step === "cis" && leadId && (
        <CisStatementUploadForm
          leadId={leadId}
          // Read from the cookie, not from state: this step is reachable by a RESTORE
          // after a reload, and resume persists `leadId` but not the session id, so
          // state would be empty on that path. Capture already minted it.
          sessionId={getOrCreateFunctionalSessionId()}
          // Rich's order — CIS statements, then bank statements.
          onDone={() => setStep("upload")}
          onSkip={() => setStep("upload")}
        />
      )}
```

Import `CisStatementUploadForm` from `@/components/cis-documents/CisStatementUploadForm`.

- [ ] **Step 6: Update the two test helpers the new step sits inside**

`components/Calculator.test.tsx` has two helpers that walk past the upload step, and exactly one of them breaks:

- **`captureThenSkipToDone` (line 579) — needs a second skip click.** It does a real capture, which now lands on `"cis"`, so one "I'll do this later" reaches the bank step rather than `done`. Add a second identical `act`-wrapped click after the first. The new CIS form's skip button carries the same "I'll do this later" text as the bank form's, so the same query works for both, in order.
- **`skipUploadToDone` (line 658) — needs NO change.** It mounts at `?step=upload` with a lead, and Step 4 deliberately keeps that resolving to `"upload"`, so its single click still reaches `done`. If this helper needs editing, Step 4 was implemented wrongly — check it before touching this.

Also add `"cis"` to the `CAPTURED` arrays in the reachable-steps tables around `clamp-step.test.ts` lines 308–321. That is the table correctly noticing a new reachable step, not a regression.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run lib/calculator/steps.test.ts lib/calculator/clamp-step.test.ts components/Calculator.test.tsx`
Expected: PASS.

- [ ] **Step 8: Run the full suite, typecheck, lint and build**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: all pass. The build matters here — it is the only thing that reproduces the Turbopack JSX-entity whitespace fault described in `.claude/rules/design-system.md`.

- [ ] **Step 9: Commit**

```bash
git add lib/calculator/steps.ts lib/calculator/resume.ts components/Calculator.tsx lib/calculator/steps.test.ts lib/calculator/clamp-step.test.ts components/Calculator.test.tsx
git commit -m "feat(calculator): put the CIS statement upload in the flow after capture"
```

---

### Task 6: Documentation of record

**Files:**
- Modify: `CLAUDE.md` (Document Intake section)
- Modify: `.claude/rules/document-intake.md` (the CIS-document-upload bullet)
- Modify: `lib/privacy/erasure-map.ts` (only if `cis_documents` needs a note about the new column)

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces: no code interface.

- [ ] **Step 1: Update `.claude/rules/document-intake.md`**

The CIS-document-upload bullet currently describes exactly one door, "a **standalone tokenised page**". Add a sub-bullet, and state the split explicitly:

```markdown
  - **In-calculator door (files only)** — the `"cis"` step in
    [components/Calculator.tsx](../../components/Calculator.tsx), after lead capture and
    before the bank-statement step. Rich's page 4, for the tax year 6 Apr 2025 –
    5 Apr 2026. POSTs (leadId, sessionId, consent, files) to
    [app/api/cis-documents/statements/route.ts](../../app/api/cis-documents/statements/route.ts),
    which validates the lead+session binding exactly as the bank-statement session door
    does. ⚠️ **It collects NO identity and does NOT claim the token** — it stamps
    `statements_received_at`, so `resolveToken` still reports `valid` and the subbie's
    emailed link keeps opening both the CIS submission and the repeatable
    bank-statement door. It mounts no `DeclarationGate`.
  - ⚠️ **"Have we got their CIS documents?" now has TWO markers.** `submitted_at`
    means the identity-bearing submission was claimed; `statements_received_at` means
    files-only statements arrived. A reader that checks only the first reports a subbie
    who uploaded twelve statements through the calculator as having sent nothing —
    which is what `lib/case-status/store.ts` (the subbie's OWN status) and
    `lib/admin/overview.ts` were both fixed to stop doing.
```

- [ ] **Step 2: Update `CLAUDE.md`**

In the Document Intake section, the opening sentence says "Three upload doors". CIS now has two of its own, so change the count and add the marker warning:

```markdown
⚠️ **CIS documents now arrive through TWO doors and are marked by TWO columns.** The
in-flow `"cis"` calculator step (files only, no identity, token NOT claimed) stamps
`cis_documents.statements_received_at`; the tokenised identity-bearing submission stamps
`submitted_at` and spends the token. Any "did they send documents?" check must consider
both — checking `submitted_at` alone told a subbie who had just uploaded twelve
statements that we were still awaiting them.
```

Recount the upload doors in that paragraph against the code before editing the number: `grep -rn "cis-documents/statements\|cis-documents/submit\|bank-statements/submit" app/api` is the check, and CLAUDE.md's own corrections list warns against repeating a door count from memory.

- [ ] **Step 3: Check the erasure map**

Run: `rtk proxy grep -n "cis_documents" lib/privacy/erasure-map.ts`

`cis_documents` is already mapped and cascade-deletes with the lead, so a new column on it needs no new entry. Add one only if the grep shows the map enumerates columns rather than tables; if it does not, make no change and say so in the task report.

- [ ] **Step 4: Run the full suite, typecheck and lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass. These are documentation edits, so nothing should move — run the suite anyway, because `test/` holds repo-level gates (migration version uniqueness, JSX-entity whitespace, the subprocessor gate) that no other command exercises.

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md .claude/rules/document-intake.md
git commit -m "docs(cis): record the in-flow CIS door and its two arrival markers"
```

---

## Self-Review

**1. Spec coverage.** Every spec section maps to a task: §4.1 the step → Task 5; §4.2 ownership → Tasks 2 (binding) and 5 (cookie read); §4.3 row selection → Task 2 Step 5; §4.4 the route → Task 3; §4.5 the `submitted_at` split → Task 1; §4.6 consent → Tasks 2–4; §4.7 the component → Task 4; §5 the deliberate omissions → asserted as absences in Tasks 3 and 4; §6 error handling → Task 2 Step 5 and Task 3; §7 testing → distributed across all tasks; §8 risks → Task 6's warnings. No gap.

**2. Placeholders.** None. Every code step carries the code; every test step carries the assertions; every run step names the command and the expected result.

**3. Type consistency.** `RecordStatementsInput` / `RecordStatementsResult` / `recordStatements` are named identically in Tasks 2 and 3. `CisStatementUploadForm`'s props (`leadId`, `sessionId`, `onDone`, `onSkip`) match its use in Task 5. The route's field names (`leadId`, `sessionId`, `consent`, `files`) match between Task 3's route, Task 3's tests and Task 4's `FormData`. `statements_received_at` (SQL) and `statementsReceivedAt` (TS) are used consistently in Tasks 1 and 2.

## Two things the executor should not "tidy"

- **`"upload"` still means the bank-statement step.** It is Rich's page 5 and keeps its
  name. Renaming it to `"bank"` for symmetry with `"cis"` would churn `clampStep`,
  `resume.ts`, their tests and every live `?step=upload` URL, for no behavioural gain.
- **`CisStatementUploadForm` takes two props, not an `ownership` union.** The bank form's
  union exists because it has three doors; this has one, and a union would model a
  choice that does not exist. Convert it if and when a second door appears.
