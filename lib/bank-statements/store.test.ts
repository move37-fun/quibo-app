import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { MAX_BANK_STATEMENT_FILES } from "@/config/uploads";
import type { UploadFile } from "@/lib/uploads/files";
import {
  memoryBankStatementStore,
  type SubmitStatementsInput,
  SupabaseBankStatementStore,
} from "./store";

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
    expect(res.error).toMatch(/PDF, JPG or PNG/i);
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
        insert: (row: { id: string }) => ({
          select: () => ({
            single: async () =>
              opts.insertError
                ? { data: null, error: { message: "insert failed" } }
                : { data: { id: row.id }, error: null },
          }),
        }),
      };
    },
    storage: {
      from: () => ({
        upload: async () =>
          opts.uploadError
            ? { error: { message: "upload failed" } }
            : { error: null },
      }),
    },
  } as unknown as SupabaseClient;
}

describe("SupabaseBankStatementStore.submitStatements (binding + storage)", () => {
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
