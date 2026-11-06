import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_TOTAL_MB,
} from "@/config/uploads";
import type { UploadFile } from "@/lib/uploads/files";

const adAccess = vi.hoisted(() => vi.fn(async () => "allowed"));
vi.mock("@/lib/billing/ad-access", () => ({ requireAdPurchase: adAccess }));

// Both side effects `writeBatch` fires are mocked here so the door-coverage tests
// below can assert on them directly, rather than on the real ops SMS / pipeline
// dispatch (which are already covered by lib/ops/notify.test.ts and
// lib/bank-statements/pipeline-kickoff.test.ts). Plain vi.mock is enough — unlike
// AUTO_PIPELINE_ENABLED, these are functions, not module-level consts evaluated
// once at import.
vi.mock("./pipeline-kickoff", () => ({
  kickOffStatementPipeline: vi.fn(async () => undefined),
}));
vi.mock("@/lib/uploads/duplicates", () => ({
  prepareUniqueFiles: async (
    _client: unknown,
    _leadId: string,
    files: UploadFile[],
  ) => ({
    ok: true,
    files: files.map((file) => ({ ...file, sha256: "fixture-sha256" })),
    duplicates: [],
  }),
  removeRejectedFiles: async () => undefined,
}));

import { kickOffStatementPipeline } from "./pipeline-kickoff";
import {
  memoryBankStatementStore,
  type SubmitStatementsInput,
  SupabaseBankStatementStore,
} from "./store";

const commitResult = (args: { p_batch_id: string; p_files: unknown[] }) => ({
  data: {
    id: args.p_batch_id,
    acceptedCount: args.p_files.length,
    acceptedPaths: args.p_files.map((file) => (file as { path: string }).path),
    duplicates: [],
  },
  error: null,
});

const pdf = (over: Partial<UploadFile> = {}): UploadFile => ({
  name: "statement.pdf",
  type: "application/pdf",
  size: 1024,
  bytes: new Uint8Array([1, 2, 3]),
  ...over,
});

const input = (
  over: Partial<SubmitStatementsInput> = {},
): SubmitStatementsInput => ({
  leadId: "lead-123",
  sessionId: "sess-abc",
  consent: true,
  consentAt: "2026-07-01T00:00:00.000Z",
  files: [pdf()],
  ...over,
});

describe("memoryBankStatementStore.submitStatements (validation)", () => {
  it("accepts a valid batch and returns an id", async () => {
    const res = await memoryBankStatementStore.submitStatements(input());
    expect(res.ok).toBe(true);
    expect(res.id).toBeTruthy();
  });

  it("rejects a missing consent", async () => {
    const res = await memoryBankStatementStore.submitStatements(
      input({ consent: false }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/tick the box/i);
  });

  it("rejects a missing lead id or session id", async () => {
    expect(
      (await memoryBankStatementStore.submitStatements(input({ leadId: "" })))
        .ok,
    ).toBe(false);
    expect(
      (
        await memoryBankStatementStore.submitStatements(
          input({ sessionId: "" }),
        )
      ).ok,
    ).toBe(false);
  });

  it("requires at least one file", async () => {
    const res = await memoryBankStatementStore.submitStatements(
      input({ files: [] }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/at least one/i);
  });

  it("rejects a disallowed file type", async () => {
    const res = await memoryBankStatementStore.submitStatements(
      input({ files: [pdf({ type: "application/zip" })] }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/must be a PDF/i);
  });

  it("accepts a full tax year (MAX_BANK_STATEMENT_FILES statements)", async () => {
    const year = Array.from({ length: MAX_BANK_STATEMENT_FILES }, () => pdf());
    const res = await memoryBankStatementStore.submitStatements(
      input({ files: year }),
    );
    expect(res.ok).toBe(true);
    expect(res.id).toBeTruthy();
  });

  it("rejects too many files (one over the bank cap)", async () => {
    const many = Array.from({ length: MAX_BANK_STATEMENT_FILES + 1 }, () =>
      pdf(),
    );
    const res = await memoryBankStatementStore.submitStatements(
      input({ files: many }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no more than/i);
  });
});

// Minimal fake SupabaseClient covering exactly the two .from() shapes and the storage
// upload the store uses — enough to exercise the lead/session binding and happy path.
function fakeClient(opts: {
  lead: { id: string; session_id: string | null } | null;
  uploadError?: boolean;
  insertError?: boolean;
  removedPaths?: string[][];
  /** Captures the inserted row so a test can assert what was actually written. */
  captured?: { row?: Record<string, unknown>; rpc?: string };
}): SupabaseClient {
  return {
    from(table: string) {
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.lead, error: null }),
            }),
          }),
        };
      }
      // bank_statement_uploads insert
      return {
        insert: (row: Record<string, unknown>) => {
          if (opts.captured) opts.captured.row = row;
          return {
            select: () => ({
              single: async () =>
                opts.insertError
                  ? { data: null, error: { message: "insert failed" } }
                  : { data: { id: row.id }, error: null },
            }),
          };
        },
      };
    },
    storage: {
      from: () => ({
        upload: async () =>
          opts.uploadError
            ? { error: { message: "upload failed" } }
            : { error: null },
        remove: async (paths: string[]) => {
          opts.removedPaths?.push(paths);
          return { error: null };
        },
      }),
    },
    rpc: async (
      functionName: string,
      args: {
        p_batch_id: string;
        p_files: unknown[];
        p_metadata: Record<string, unknown>;
      },
    ) => {
      if (opts.captured) {
        opts.captured.rpc = functionName;
        opts.captured.row = { ...args.p_metadata, files: args.p_files };
      }
      return opts.insertError
        ? { data: null, error: { message: "insert failed" } }
        : commitResult(args);
    },
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore.submitStatements (binding + storage)", () => {
  it("does not write bank statements for an unpaid upfront case", async () => {
    const captured: { row?: Record<string, unknown>; rpc?: string } = {};
    adAccess.mockResolvedValueOnce("payment_required");
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        captured,
      }),
    );
    const result = await store.submitStatements(input());
    expect(result.ok).toBe(false);
    expect(captured.rpc).toBeUndefined();
  });

  it("commits the proven session flow to canonical inventory", async () => {
    const captured: { row?: Record<string, unknown>; rpc?: string } = {};
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        captured,
      }),
    );
    expect((await store.submitStatements(input())).ok).toBe(true);
    expect(captured.rpc).toBe("commit_canonical_document_upload");
    expect(captured.row).toMatchObject({
      files: [expect.objectContaining({ sourceType: "bank" })],
    });
  });

  it("removes staged objects when the canonical transaction refuses a paid case", async () => {
    const removedPaths: string[][] = [];
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        insertError: true,
        removedPaths,
      }),
    );
    expect((await store.submitStatements(input())).ok).toBe(false);
    expect(removedPaths).toHaveLength(1);
    expect(removedPaths[0]).toHaveLength(1);
    expect(removedPaths[0][0]).toMatch(/^lead-123\//);
  });
  it("stores the batch when the lead exists and the session matches", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    const res = await store.submitStatements(input());
    expect(res.ok).toBe(true);
    expect(res.id).toBeTruthy();
  });

  it("rejects when the session id does not match the lead", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "someone-else" } }),
    );
    const res = await store.submitStatements(input());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/couldn't match/i);
  });

  it("rejects when the lead does not exist", async () => {
    const store = new SupabaseBankStatementStore(fakeClient({ lead: null }));
    const res = await store.submitStatements(input());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/couldn't match/i);
  });

  it("surfaces a file-upload failure without inserting a batch row", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        uploadError: true,
      }),
    );
    const res = await store.submitStatements(input());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/couldn't upload/i);
  });
});

/**
 * The PER-FILE sourceType marker (page 5, "also/instead" — Rich, 2026-09-04). A batch can
 * now hold bank AND credit-card statements together, so the marker is what a later parse
 * task will use to pick a prompt — persisted here, not consumed (this store never reads
 * it back).
 */
describe("SupabaseBankStatementStore — per-file sourceType marker", () => {
  it("persists the sourceType tagged on each file", async () => {
    const captured: { row?: Record<string, unknown> } = {};
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        captured,
      }),
    );
    await store.submitStatements(
      input({
        files: [
          pdf({ name: "jan.pdf", sourceType: "bank" }),
          pdf({ name: "visa.pdf", sourceType: "credit_card" }),
        ],
      }),
    );

    const files = captured.row?.files as { name: string; sourceType: string }[];
    expect(files.find((f) => f.name === "jan.pdf")?.sourceType).toBe("bank");
    expect(files.find((f) => f.name === "visa.pdf")?.sourceType).toBe(
      "credit_card",
    );
  });

  it("defaults an untagged file to bank — the token/dashboard doors never set sourceType", async () => {
    const captured: { row?: Record<string, unknown> } = {};
    const store = new SupabaseBankStatementStore(
      fakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        captured,
      }),
    );
    await store.submitStatements(input({ files: [pdf()] }));

    const files = captured.row?.files as { sourceType: string }[];
    expect(files[0].sourceType).toBe("bank");
  });

  it("accepts a card-only batch — Rich's 'also/instead': no bank statement required", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    const res = await store.submitStatements(
      input({ files: [pdf({ sourceType: "credit_card" })] }),
    );
    expect(res.ok).toBe(true);
  });

  it("still rejects an empty batch when BOTH families are empty", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    const res = await store.submitStatements(input({ files: [] }));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/at least one/i);
  });

  it("validates EACH sourceType against its OWN cap, not the combined count", async () => {
    // A full year of each is well over MAX_BANK_STATEMENT_FILES if the two were checked
    // together — but neither sourceType alone exceeds its own cap.
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    const bank = Array.from({ length: MAX_BANK_STATEMENT_FILES }, (_, i) =>
      pdf({ name: `bank-${i}.pdf`, sourceType: "bank" }),
    );
    const card = Array.from({ length: MAX_CARD_STATEMENT_FILES }, (_, i) =>
      pdf({ name: `card-${i}.pdf`, sourceType: "credit_card" }),
    );
    const res = await store.submitStatements(
      input({ files: [...bank, ...card] }),
    );
    expect(res.ok).toBe(true);
  });

  it("rejects too many card files against the CARD cap, even with zero bank files", async () => {
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    const tooManyCards = Array.from(
      { length: MAX_CARD_STATEMENT_FILES + 1 },
      () => pdf({ sourceType: "credit_card" }),
    );
    const res = await store.submitStatements(input({ files: tooManyCards }));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no more than/i);
  });

  it("rejects a batch whose COMBINED bytes exceed the ceiling, even though EACH family sits under it alone", async () => {
    // The defect this pins: validatePayload used to call validateStatementFiles once
    // per family, and each call sums only the array it was handed — so a bank set
    // sitting comfortably under the 90MB ceiling, plus a card set ALSO comfortably
    // under it, passed both calls while their COMBINED total blew past the ~100MB
    // Cloudflare Workers request-body cap MAX_STATEMENT_TOTAL_MB exists to stay
    // under. Every file here stays under the per-file cap (15MB) and the per-family
    // count caps (6 < 12 for each), so only a COMBINED total check can catch this.
    const store = new SupabaseBankStatementStore(
      fakeClient({ lead: { id: "lead-123", session_id: "sess-abc" } }),
    );
    // Two-thirds of the ceiling per family (60MB each here) — each comfortably under
    // MAX_STATEMENT_TOTAL_MB (90MB) alone, but their sum (120MB) is well over it.
    // Spread across 6 files per family keeps every individual file under the 15MB
    // per-file cap (10MB each).
    const perFamilyBytes = Math.floor(
      ((MAX_STATEMENT_TOTAL_MB * 2) / 3) * 1024 * 1024,
    );
    const perFileBytes = Math.floor(perFamilyBytes / 6);
    const bank = Array.from({ length: 6 }, (_, i) =>
      pdf({ name: `bank-${i}.pdf`, sourceType: "bank", size: perFileBytes }),
    );
    const card = Array.from({ length: 6 }, (_, i) =>
      pdf({
        name: `card-${i}.pdf`,
        sourceType: "credit_card",
        size: perFileBytes,
      }),
    );
    // Sanity-check the fixture proves what the test claims: each family alone is
    // under the ceiling, but the two combined are over it.
    const bankTotalMb = bank.reduce((acc, f) => acc + f.size, 0) / 1024 / 1024;
    const combinedTotalMb =
      [...bank, ...card].reduce((acc, f) => acc + f.size, 0) / 1024 / 1024;
    expect(bankTotalMb).toBeLessThan(MAX_STATEMENT_TOTAL_MB);
    expect(combinedTotalMb).toBeGreaterThan(MAX_STATEMENT_TOTAL_MB);

    const res = await store.submitStatements(
      input({ files: [...bank, ...card] }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/add up to too much/i);
  });
});

/**
 * Fake client that captures EVERY `storage.upload` call (path + bytes), not just the
 * inserted row — needed to prove the two files actually landed at distinct objects,
 * not merely that the row claims two distinct paths.
 */
function uploadCapturingFakeClient(opts: {
  lead: { id: string; session_id: string | null };
  uploads: { path: string; bytes: Uint8Array }[];
  captured?: { row?: Record<string, unknown> };
}): SupabaseClient {
  return {
    rpc: async (
      _name: string,
      args: {
        p_lead_id: string;
        p_batch_id: string;
        p_files: unknown[];
        p_metadata: Record<string, unknown>;
      },
    ) => {
      if (opts.captured)
        opts.captured.row = {
          lead_id: args.p_lead_id,
          ...args.p_metadata,
          files: args.p_files,
        };
      return commitResult(args);
    },
    from(table: string) {
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.lead, error: null }),
            }),
          }),
        };
      }
      return {
        insert: (row: Record<string, unknown>) => {
          if (opts.captured) opts.captured.row = row;
          return {
            select: () => ({
              single: async () => ({ data: { id: row.id }, error: null }),
            }),
          };
        },
      };
    },
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array) => {
          opts.uploads.push({ path, bytes });
          return { error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore — duplicate filename across the two upload zones", () => {
  // THE CRITICAL fix this pins: page 5 runs two independent drop zones (bank + card),
  // each deduping client-side WITHIN its own zone only, so nothing stops a bank
  // "statement.pdf" and a card "statement.pdf" arriving in the SAME submission. The
  // storage path used to be derived from the filename alone under `upsert: true`, so
  // the second upload silently overwrote the first one's bytes and BOTH `files`
  // entries then pointed at the survivor — index 0 (bank) and index 1 (credit_card)
  // resolved to identical bytes, so `createSignedUrl` handed the CARD statement to the
  // bank pipeline under the bank sourceType. The fix keys the stored path on the
  // file's own index, so a same-name collision can no longer overwrite anything.
  it("stores two distinct objects — one per index — for two same-named files in different families", async () => {
    const bankBytes = new Uint8Array([1, 1, 1]);
    const cardBytes = new Uint8Array([9, 9, 9]);
    const uploads: { path: string; bytes: Uint8Array }[] = [];
    const captured: { row?: Record<string, unknown> } = {};
    const store = new SupabaseBankStatementStore(
      uploadCapturingFakeClient({
        lead: { id: "lead-123", session_id: "sess-abc" },
        uploads,
        captured,
      }),
    );

    const res = await store.submitStatements(
      input({
        files: [
          pdf({ name: "statement.pdf", sourceType: "bank", bytes: bankBytes }),
          pdf({
            name: "statement.pdf",
            sourceType: "credit_card",
            bytes: cardBytes,
          }),
        ],
      }),
    );

    expect(res.ok).toBe(true);
    // Two uploads actually happened, at two DIFFERENT paths — no overwrite.
    expect(uploads).toHaveLength(2);
    expect(uploads[0].path).not.toBe(uploads[1].path);
    // Each object holds its OWN bytes — the collision this pins previously let the
    // second upload's bytes answer for both entries.
    expect(uploads[0].bytes).toBe(bankBytes);
    expect(uploads[1].bytes).toBe(cardBytes);

    // The recorded batch row is index-aligned with what was actually stored, and
    // each index still carries its own sourceType.
    const files = captured.row?.files as {
      path: string;
      sourceType: string;
    }[];
    expect(files[0].path).toBe(uploads[0].path);
    expect(files[1].path).toBe(uploads[1].path);
    expect(files[0].sourceType).toBe("bank");
    expect(files[1].sourceType).toBe("credit_card");

    // And a signed URL minted per index resolves to that index's own object, never
    // the other family's — the downstream consequence the whole bug produced.
    const signedClient = signedUrlsFakeClient({
      paths: [files[0].path, files[1].path],
    });
    const signedStore = new SupabaseBankStatementStore(signedClient);
    const bankUrl = await signedStore.createSignedUrl("batch-1", 0);
    const cardUrl = await signedStore.createSignedUrl("batch-1", 1);
    expect(bankUrl).not.toBe(cardUrl);
  });
});

it("reads and signs a canonical-only mixed bank/card batch in file-index order", async () => {
  const tables: string[] = [];
  const signedPaths: string[] = [];
  const batch = {
    id: "batch-1",
    lead_id: "lead-1",
    uploaded_at: "2026-10-13T10:00:00Z",
    account_label: "Current",
    bankAccount: null,
    cardAccount: null,
  };
  const files = [
    {
      id: "card-1",
      file_index: 1,
      document_type: "credit_card",
      storage_bucket: "bank-statements",
      storage_path: "lead/card.pdf",
      name: "statement.pdf",
      mime_type: "application/pdf",
      size_bytes: 20,
    },
    {
      id: "bank-1",
      file_index: 0,
      document_type: "bank",
      storage_bucket: "bank-statements",
      storage_path: "lead/bank.pdf",
      name: "statement.pdf",
      mime_type: "application/pdf",
      size_bytes: 10,
    },
  ];
  const client = {
    from: (table: string) => {
      tables.push(table);
      if (table === "document_batches") {
        const query: Record<string, unknown> = {};
        query.eq = () => query;
        query.is = () => query;
        query.maybeSingle = async () => ({ data: batch, error: null });
        return { select: () => query };
      }
      if (table === "documents")
        return {
          select: () => ({
            eq: () => ({
              is: () => ({ order: async () => ({ data: files, error: null }) }),
            }),
          }),
        };
      throw new Error(`Unexpected table ${table}`);
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => {
          signedPaths.push(path);
          return { data: { signedUrl: `signed:${path}` }, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  const store = new SupabaseBankStatementStore(client);
  expect(await store.readBatch("batch-1")).toMatchObject({
    kind: "found",
    batch: {
      files: [
        { name: "statement.pdf", path: "lead/bank.pdf", sourceType: "bank" },
        {
          name: "statement.pdf",
          path: "lead/card.pdf",
          sourceType: "credit_card",
        },
      ],
    },
  });
  expect(await store.createSignedUrl("batch-1", 1)).toBe(
    "signed:lead/card.pdf",
  );
  expect(signedPaths).toEqual(["lead/card.pdf"]);
  expect(tables).not.toContain("bank_statement_uploads");
});

/**
 * Fake client for the TOKEN door: an `upload_links` lookup instead of a `leads` one,
 * plus capture of the inserted row so the tests can assert what was actually written.
 */
function tokenFakeClient(opts: {
  cis: {
    lead_id: string | null;
    token_expires_at: string;
    submitted_at?: string | null;
  } | null;
  captured?: { row?: Record<string, unknown> };
}): SupabaseClient {
  return {
    rpc: async (
      _name: string,
      args: {
        p_lead_id: string;
        p_batch_id: string;
        p_files: unknown[];
        p_metadata: Record<string, unknown>;
      },
    ) => {
      if (opts.captured)
        opts.captured.row = {
          lead_id: args.p_lead_id,
          ...args.p_metadata,
          files: args.p_files,
        };
      return commitResult(args);
    },
    from(table: string) {
      if (table === "upload_links") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.cis, error: null }),
            }),
          }),
        };
      }
      return {
        insert: (row: Record<string, unknown>) => {
          if (opts.captured) opts.captured.row = row;
          return {
            select: () => ({
              single: async () => ({ data: { id: row.id }, error: null }),
            }),
          };
        },
      };
    },
    storage: {
      from: () => ({ upload: async () => ({ error: null }) }),
    },
  } as unknown as SupabaseClient;
}

const FUTURE = "2099-01-01T00:00:00.000Z";
const PAST = "2020-01-01T00:00:00.000Z";

const tokenInput = (over: Record<string, unknown> = {}) => ({
  token: "tok-123",
  consent: true,
  consentAt: "2026-08-12T00:00:00.000Z",
  files: [pdf()],
  ...over,
});

describe("SupabaseBankStatementStore.submitStatementsByToken", () => {
  it("resolves the lead from the token and never from the caller", async () => {
    const captured: { row?: Record<string, unknown> } = {};
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({
        cis: { lead_id: "lead-from-token", token_expires_at: FUTURE },
        captured,
      }),
    );
    const res = await store.submitStatementsByToken(tokenInput());
    expect(res.ok).toBe(true);
    // The lead came from the upload_links row, not from anything the caller passed.
    expect(captured.row?.lead_id).toBe("lead-from-token");
  });

  it("records session_id as NULL, marking which door the batch came through", async () => {
    const captured: { row?: Record<string, unknown> } = {};
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({
        cis: { lead_id: "lead-1", token_expires_at: FUTURE },
        captured,
      }),
    );
    await store.submitStatementsByToken(tokenInput());
    expect(captured.row?.session_id).toBeNull();
  });

  it("ACCEPTS a token whose CIS half has already been submitted", async () => {
    // The property this door exists to hold. Single-use belongs to the CIS
    // submission, not to the link: burning the token on the CIS half would shut a
    // repeatable door the subbie was told they could come back through, and they
    // would have no way to know a fresh link was needed.
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({
        cis: {
          lead_id: "lead-1",
          token_expires_at: FUTURE,
          submitted_at: "2026-08-01T00:00:00.000Z",
        },
      }),
    );
    const res = await store.submitStatementsByToken(tokenInput());
    expect(res.ok).toBe(true);
  });

  it("refuses an expired token", async () => {
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({ cis: { lead_id: "lead-1", token_expires_at: PAST } }),
    );
    const res = await store.submitStatementsByToken(tokenInput());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/expired/i);
  });

  it("refuses an unknown token, with the same message as an expired one", async () => {
    // Identical copy on purpose: a prober must not be able to tell a real token from
    // a bogus one by reading the error.
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({ cis: null }),
    );
    const res = await store.submitStatementsByToken(tokenInput());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/expired/i);
  });

  it("still enforces consent and the file limits on this door", async () => {
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({ cis: { lead_id: "lead-1", token_expires_at: FUTURE } }),
    );
    const noConsent = await store.submitStatementsByToken(
      tokenInput({ consent: false }),
    );
    expect(noConsent.ok).toBe(false);
    expect(noConsent.error).toMatch(/tick the box/i);

    const tooMany = await store.submitStatementsByToken(
      tokenInput({
        files: Array.from({ length: MAX_BANK_STATEMENT_FILES + 1 }, () =>
          pdf(),
        ),
      }),
    );
    expect(tooMany.ok).toBe(false);
  });

  it("rejects an empty token before touching the database", async () => {
    const store = new SupabaseBankStatementStore(
      tokenFakeClient({ cis: null }),
    );
    const res = await store.submitStatementsByToken(tokenInput({ token: "" }));
    expect(res.ok).toBe(false);
  });
});

// Fake client covering exactly the `createSignedUrls` read (files select + storage
// mint) — separate from `fakeClient` above, which shapes the submit-path queries.
function signedUrlsFakeClient(opts: {
  paths: string[];
  /** Paths whose mint should fail (data: null, error set) rather than succeed. */
  failPaths?: string[];
}): SupabaseClient {
  const failPaths = new Set(opts.failPaths ?? []);
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      query.eq = () => query;
      query.is = () => query;
      query.maybeSingle = async () => ({
        data: {
          id: "batch-1",
          lead_id: "lead-1",
          uploaded_at: "2026-10-13T10:00:00Z",
        },
        error: null,
      });
      query.order = async () => ({
        data: opts.paths.map((path, index) => ({
          id: `file-${index}`,
          file_index: index,
          document_type: "bank",
          storage_bucket: "bank-statements",
          storage_path: path,
          name: `file-${index}.pdf`,
          mime_type: "application/pdf",
          size_bytes: 10,
        })),
        error: null,
      });
      if (!["document_batches", "documents"].includes(table))
        throw new Error(`Unexpected table ${table}`);
      return { select: () => query };
    },
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) =>
          failPaths.has(path)
            ? { data: null, error: { message: "object not found" } }
            : { data: { signedUrl: `https://signed.example/${path}` } },
      }),
    },
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore.createSignedUrls (index alignment)", () => {
  it("keeps a failed mint's slot null instead of compacting the array", async () => {
    // The bug this pins: `.filter(u => u !== null)` used to drop a failed mint,
    // shifting every later URL down by one so file i got file i+1's URL — the
    // parse route would then transmit the wrong document under the right file's
    // audit trail and storage path. The result must stay index-aligned with the
    // batch's `files`, with a null exactly where the mint failed.
    const paths = [
      "lead-1/batch-1/a.pdf",
      "lead-1/batch-1/b.pdf",
      "lead-1/batch-1/c.pdf",
    ];
    const store = new SupabaseBankStatementStore(
      signedUrlsFakeClient({ paths, failPaths: [paths[1]] }),
    );

    const urls = await store.createSignedUrls("batch-1");

    expect(urls).toEqual([
      `https://signed.example/${paths[0]}`,
      null,
      `https://signed.example/${paths[2]}`,
    ]);
  });

  it("returns every URL when every mint succeeds", async () => {
    const paths = ["lead-1/batch-1/a.pdf", "lead-1/batch-1/b.pdf"];
    const store = new SupabaseBankStatementStore(
      signedUrlsFakeClient({ paths }),
    );

    const urls = await store.createSignedUrls("batch-1");

    expect(urls).toEqual(paths.map((path) => `https://signed.example/${path}`));
  });
});

describe("createSignedUrl (per index)", () => {
  /** Minimal fake of the two Supabase surfaces the store touches. */
  function fakeClient(files: { path: string }[]) {
    return {
      from: (table: string) => {
        const query: Record<string, unknown> = {};
        query.eq = () => query;
        query.is = () => query;
        query.maybeSingle = async () => ({
          data: { id: "b1", uploaded_at: "2026-10-13T10:00:00Z" },
          error: null,
        });
        query.order = async () => ({
          data: files.map((file, index) => ({
            id: `file-${index}`,
            file_index: index,
            document_type: "bank",
            storage_bucket: "bank-statements",
            storage_path: file.path,
            name: `file-${index}.pdf`,
            mime_type: "application/pdf",
            size_bytes: 10,
          })),
          error: null,
        });
        if (!["document_batches", "documents"].includes(table))
          throw new Error(`Unexpected table ${table}`);
        return { select: () => query };
      },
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

// Fake client for `listBatchIdsForLead` — covers exactly the `.select().eq().order()`
// shape the method issues, either returning rows in whatever order the fake was given
// (asserting the CALLER passed `ascending: false` rather than trusting Supabase to sort
// for us) or an error, to exercise the null-on-failure path.
function listBatchIdsFakeClient(opts: {
  rows: { id: string }[] | null;
  error?: { message: string } | null;
}): SupabaseClient {
  return {
    from: () => ({
      select: () => {
        const query: Record<string, unknown> = {};
        query.eq = () => query;
        query.is = (column: string, value: null) => ({
          order: (_column: string, orderOpts: { ascending: boolean }) => {
            expect([column, value]).toEqual(["superseded_at", null]);
            if (opts.error) return { data: null, error: opts.error };
            // The fake holds rows oldest first; the method must request descending.
            const sorted = [...(opts.rows ?? [])];
            if (!orderOpts.ascending) sorted.reverse();
            return { data: sorted, error: null };
          },
        });
        return query;
      },
    }),
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore.listBatchIdsForLead", () => {
  it("lists a lead's batch ids, newest first", async () => {
    // Newest first because a re-upload supersedes an earlier attempt, and the
    // questions page shows the current picture, not the first one.
    // The fake holds rows OLDEST first (insertion order); the method must reverse
    // that itself via `ascending: false`, not rely on storage order.
    const store = new SupabaseBankStatementStore(
      listBatchIdsFakeClient({
        rows: [{ id: "batch-1" }, { id: "batch-2" }, { id: "batch-3" }],
      }),
    );

    const ids = await store.listBatchIdsForLead("lead-123");

    expect(ids).toEqual(["batch-3", "batch-2", "batch-1"]);
  });

  it("returns null when the read fails, never an empty array", async () => {
    // An empty array means "this lead has uploaded nothing", which is a state the
    // questions page renders differently from "we could not look".
    const store = new SupabaseBankStatementStore(
      listBatchIdsFakeClient({ rows: null, error: { message: "boom" } }),
    );

    const ids = await store.listBatchIdsForLead("lead-123");

    expect(ids).toBeNull();
  });
});

describe("SupabaseBankStatementStore.getBatch (never throws)", () => {
  it("returns null, rather than letting a client-level rejection propagate, when the query throws", async () => {
    // Unlike an `{ data, error }`-shaped Supabase failure, a REJECTED PROMISE
    // (a network-level throw, not a query error) has no `try/catch` to land
    // in without one being added here. Before this fix, getBatch had none —
    // unlike its three siblings — so this would have propagated straight
    // through loadCaseProposals (lib/live-questions/case-proposals.ts), which
    // is now a CUSTOMER-facing caller, past its `unavailable` contract and
    // onto Next's generic error boundary instead of a retry state.
    const throwingClient = canonicalBatchReadFakeClient(
      new Error("network unreachable"),
    );
    const store = new SupabaseBankStatementStore(throwingClient);

    await expect(store.getBatch("batch-1")).resolves.toBeNull();
  });

  it("returns null (never a row) when the query errors normally", async () => {
    const erroringClient = canonicalBatchReadFakeClient({
      data: null,
      error: { message: "boom" },
    });
    const store = new SupabaseBankStatementStore(erroringClient);

    expect(await store.getBatch("batch-1")).toBeNull();
  });

  it("returns the batch's server-stamped upload time", async () => {
    // `resumeBatch` needs a reference time for "how long has nothing happened",
    // and a batch with no claim rows — the kickoff-never-ran case — has no
    // activity to measure from. This is the only other date the row carries.
    const client = canonicalBatchReadFakeClient({
      data: {
        id: "batch-1",
        lead_id: "lead-1",
        uploaded_at: "2026-09-09T10:00:00.000Z",
      },
      error: null,
    });
    const store = new SupabaseBankStatementStore(client);

    await expect(store.getBatch("batch-1")).resolves.toMatchObject({
      id: "batch-1",
      leadId: "lead-1",
      uploadedAt: "2026-09-09T10:00:00.000Z",
    });
  });
});

function canonicalBatchReadFakeClient(
  result: { data: unknown; error: { message: string } | null } | Error,
): SupabaseClient {
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      query.eq = () => query;
      query.is = () => query;
      query.maybeSingle = async () => {
        if (result instanceof Error) throw result;
        return result;
      };
      query.order = async () => ({ data: [], error: null });
      if (!["document_batches", "documents"].includes(table))
        throw new Error(`Unexpected table ${table}`);
      return { select: () => query };
    },
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore.readBatch (absent is NOT unreadable)", () => {
  // `getBatch` collapses "no such batch" and "the read failed" into one null, and
  // `advancePipeline` renders that as `batch_missing` — which is how five staging
  // batches reported a row that was present and readable the whole time as missing.
  // `readBatch` is the same query with the two outcomes kept apart; `getBatch` stays
  // as it is for the ten callers that genuinely do not care which it was.
  const clientReturning = (result: {
    data: unknown;
    error: { message: string } | null;
  }) => canonicalBatchReadFakeClient(result);

  it("reports a query error as unreadable, carrying the message", async () => {
    const store = new SupabaseBankStatementStore(
      clientReturning({ data: null, error: { message: "boom" } }),
    );

    await expect(store.readBatch("batch-1")).resolves.toEqual({
      kind: "unreadable",
      error: "boom",
    });
  });

  it("reports a rejected promise as unreadable, carrying the thrown message", async () => {
    // The network-level throw — the shape the hop-14 failure is suspected to take,
    // and the one that must not be reported as a missing batch.
    const store = new SupabaseBankStatementStore(
      canonicalBatchReadFakeClient(new Error("network unreachable")),
    );

    await expect(store.readBatch("batch-1")).resolves.toEqual({
      kind: "unreadable",
      error: "network unreachable",
    });
  });

  it("reports a genuinely missing row as absent", async () => {
    const store = new SupabaseBankStatementStore(
      clientReturning({ data: null, error: null }),
    );

    await expect(store.readBatch("batch-1")).resolves.toEqual({
      kind: "absent",
    });
  });

  it("returns the row as found", async () => {
    const store = new SupabaseBankStatementStore(
      clientReturning({
        data: {
          id: "batch-1",
          lead_id: "lead-1",
          uploaded_at: "2026-09-09T10:00:00.000Z",
          files: [{ name: "march.pdf", path: "batch-1/march.pdf" }],
        },
        error: null,
      }),
    );

    const read = await store.readBatch("batch-1");
    expect(read.kind).toBe("found");
    expect(read).toMatchObject({
      batch: { id: "batch-1", leadId: "lead-1" },
    });
  });
});

/**
 * Fake client serving all THREE doors at once: a `leads` lookup for the session
 * door, a `cis_documents` lookup for the token door, and no lookup at all for the
 * case door (its proof is the caller's already-verified session) — plus the shared
 * `bank_statement_uploads` insert every door writes to.
 */
function doorFakeClient(
  calls?: { name: string; args: Record<string, unknown> }[],
): SupabaseClient {
  return {
    rpc: async (
      name: string,
      args: {
        p_batch_id: string;
        p_files: unknown[];
        p_account_id?: string;
        p_new_account_id?: string;
      },
    ) => {
      calls?.push({ name, args });
      if (name === "resolve_statement_account")
        return {
          data: [
            { id: args.p_account_id ?? args.p_new_account_id, label: "Bank 1" },
          ],
          error: null,
        };
      return commitResult(args);
    },
    from(table: string) {
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "lead-123", session_id: "sess-abc" },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "upload_links") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { lead_id: "lead-1", token_expires_at: FUTURE },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        insert: (row: { id: string }) => ({
          select: () => ({
            single: async () => ({ data: { id: row.id }, error: null }),
          }),
        }),
      };
    },
    storage: {
      from: () => ({ upload: async () => ({ error: null }) }),
    },
  } as unknown as SupabaseClient;
}

describe("writeBatch — the pipeline trigger fires from every door", () => {
  const kickoff = vi.mocked(kickOffStatementPipeline);

  beforeEach(() => {
    kickoff.mockReset().mockResolvedValue(undefined);
  });

  const callSessionDoor = (
    calls?: { name: string; args: Record<string, unknown> }[],
  ) =>
    new SupabaseBankStatementStore(doorFakeClient(calls)).submitStatements(
      input(),
    );

  const callTokenDoor = (
    calls?: { name: string; args: Record<string, unknown> }[],
  ) =>
    new SupabaseBankStatementStore(
      doorFakeClient(calls),
    ).submitStatementsByToken(tokenInput());

  const callCaseDoor = (
    calls?: { name: string; args: Record<string, unknown> }[],
  ) =>
    new SupabaseBankStatementStore(
      doorFakeClient(calls),
    ).submitStatementsForVerifiedCase({
      leadId: "lead-123",
      consent: true,
      consentAt: "2026-08-12T00:00:00.000Z",
      files: [pdf()],
    });

  it.each([
    ["submitStatements", callSessionDoor],
    ["submitStatementsByToken", callTokenDoor],
    ["submitStatementsForVerifiedCase", callCaseDoor],
  ])("triggers the pipeline from the %s door", async (_l, call) => {
    // notifyOpsDocumentsReceived was called from only TWO of the three doors, so
    // the shipped alert was silent for a signed-in customer uploading from their
    // own dashboard — the main self-serve path. Hooking writeBatch is what stops
    // that recurring, and this test is what proves the hook is where the doors
    // converge.
    const res = await call();

    expect(res.ok).toBe(true);
    expect(kickoff).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["session", callSessionDoor, "customer_session", null],
    ["token", callTokenDoor, "customer_token", "tok-123"],
    ["verified case", callCaseDoor, "customer_verified", null],
  ] as const)(
    "commits %s through the verified canonical flow",
    async (_label, call, flow, token) => {
      const calls: { name: string; args: Record<string, unknown> }[] = [];
      expect((await call(calls)).ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        name: "commit_canonical_document_upload",
        args: {
          p_flow: flow,
          p_upload_token: token,
          p_bucket: "bank-statements",
        },
      });
    },
  );

  it("still reports a successful upload when the trigger throws", async () => {
    kickoff.mockRejectedValue(new Error("boom"));

    await expect(callTokenDoor()).resolves.toMatchObject({ ok: true });
  });
});

it.each(["accountId", "newAccountId"] as const)(
  "persists the verified account's %s through the canonical document commit",
  async (field) => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const id = "11111111-1111-4111-8111-111111111111";
    const result = await new SupabaseBankStatementStore(
      doorFakeClient(calls),
    ).submitStatementsForVerifiedCase({
      leadId: "lead-123",
      [field]: id,
      consent: true,
      consentAt: "2026-10-15T12:00:00.000Z",
      files: [pdf()],
    });
    expect(result.ok).toBe(true);
    expect(calls[0]).toMatchObject({
      name: "resolve_statement_account",
      args: {
        p_lead_id: "lead-123",
        p_family: "bank",
        [field === "accountId" ? "p_account_id" : "p_new_account_id"]: id,
      },
    });
    expect(calls[1]).toMatchObject({
      name: "commit_canonical_document_upload",
      args: { p_metadata: { bank_account_id: id, account_label: "Bank 1" } },
    });
  },
);
