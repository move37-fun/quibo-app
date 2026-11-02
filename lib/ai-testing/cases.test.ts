import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { Profile } from "@/lib/admin/session";

const mocks = vi.hoisted(() => ({ prepareUniqueFiles: vi.fn() }));
vi.mock("@/lib/uploads/duplicates", () => ({
  prepareUniqueFiles: mocks.prepareUniqueFiles,
}));

import {
  createTestCase,
  listTestCases,
  loadTestCase,
  TestCaseError,
  uploadTestDocuments,
} from "./cases";

const admin = {
  id: "actor",
  role: "admin",
  email: "admin@example.invalid",
} as Profile;
const customer = { ...admin, role: "user" } as Profile;
const pdf = (documentType: "bank" | "credit_card" | "cis", name: string) => ({
  name,
  type: "application/pdf",
  size: 8,
  bytes: new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]),
  documentType,
});

beforeEach(() => mocks.prepareUniqueFiles.mockReset());

it.each(["2025/26", "2026/27"])(
  "creates an isolated %s test lead and refuses a non-admin",
  async (taxYear) => {
    const inserted: Record<string, unknown>[] = [];
    const client = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserted.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: { ...row, created_at: "now" },
                error: null,
              }),
            }),
          };
        },
      }),
    } as unknown as SupabaseClient;
    await expect(
      createTestCase(client, {
        name: "Case",
        taxYear,
        actor: customer,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await createTestCase(client, {
      name: " Case ",
      taxYear,
      actor: admin,
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      name: "Case",
      is_test: true,
      consent: false,
      consent_method: "admin_test",
      source: "admin_test",
    });
    expect(inserted[0].email).toMatch(/@example\.invalid$/);
    expect(inserted[0].mobile).toMatch(/^test-/);
    expect(inserted[0]).not.toHaveProperty("session_id");
  },
);

it("filters and pages test cases in the database", async () => {
  const calls: unknown[][] = [];
  const query = {
    select: (...args: unknown[]) => {
      calls.push(["select", ...args]);
      return query;
    },
    eq: (...args: unknown[]) => {
      calls.push(["eq", ...args]);
      return query;
    },
    in: (...args: unknown[]) => {
      calls.push(["in", ...args]);
      return query;
    },
    is: (...args: unknown[]) => {
      calls.push(["is", ...args]);
      return query;
    },
    order: (...args: unknown[]) => {
      calls.push(["order", ...args]);
      return query;
    },
    range: async (...args: unknown[]) => {
      calls.push(["range", ...args]);
      return {
        data: [
          { id: "case", name: "Case", tax_year: "2025/26", created_at: "now" },
        ],
        count: 101,
        error: null,
      };
    },
    // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally thenable.
    then: (resolve: (value: unknown) => void) =>
      resolve({
        data: [
          {
            lead_id: "case",
            test_lead_id: "case",
            status: "completed",
            prompt_version_ids: { bank_parse: "prompt" },
          },
        ],
        error: null,
      }),
  };
  const client = { from: () => query } as unknown as SupabaseClient;
  expect(
    await listTestCases(client, admin, { offset: 50, limit: 50 }),
  ).toMatchObject({
    total: 101,
    cases: [{ id: "case", documentCount: 1, latestRunStatus: "completed" }],
  });
  expect(calls).toContainEqual(["eq", "is_test", true]);
  expect(calls).toContainEqual(["range", 50, 99]);
  calls.length = 0;
  await listTestCases(client, admin);
  expect(calls).toContainEqual(["range", 0, 9]);
  expect(calls).toContainEqual(["order", "created_at", { ascending: false }]);
  calls.length = 0;
  await listTestCases(client, admin, {
    offset: 0,
    limit: 50,
    sort: "name:asc",
  });
  expect(calls).toContainEqual(["order", "name", { ascending: true }]);
  expect(calls.findIndex((call) => call[0] === "order")).toBeLessThan(
    calls.findIndex((call) => call[0] === "range"),
  );
});

it("loads only a flagged case's canonical files and saved runs", async () => {
  const calls: { table: string; filters: unknown[][] }[] = [];
  const client = {
    from: (table: string) => {
      const filters: unknown[][] = [];
      calls.push({ table, filters });
      const query = {
        select: () => query,
        eq: (...args: unknown[]) => {
          filters.push(["eq", ...args]);
          return query;
        },
        is: (...args: unknown[]) => {
          filters.push(["is", ...args]);
          return query;
        },
        order: () => query,
        limit: async () => ({
          data: [
            {
              id: "run",
              status: "completed",
              manifest: [{ documentId: "file" }],
              prompt_version_ids: {},
              created_at: "now",
              finished_at: "now",
              note: null,
            },
          ],
          error: null,
        }),
        maybeSingle: async () => ({
          data: { id: "case", is_test: true },
          error: null,
        }),
        single: async () => ({
          data: {
            id: "case",
            name: "Fixture",
            tax_year: "2025/26",
            created_at: "now",
          },
          error: null,
        }),
        // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally thenable.
        then: (resolve: (value: unknown) => void) =>
          resolve({
            data: [
              {
                id: "file",
                batch_id: "batch",
                document_type: "bank",
                file_index: 0,
                name: "Bank.pdf",
                sha256: "a".repeat(64),
                size_bytes: 10,
                uploaded_at: "now",
              },
            ],
            error: null,
          }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  expect(await loadTestCase(client, "case", admin)).toMatchObject({
    documents: [{ id: "file" }],
    runs: [{ id: "run", documentIds: ["file"] }],
  });
  expect(
    calls.find((call) => call.table === "documents")?.filters,
  ).toContainEqual(["eq", "lead_id", "case"]);
  expect(
    calls.find((call) => call.table === "documents")?.filters,
  ).toContainEqual(["is", "removed_at", null]);
  expect(
    calls.find((call) => call.table === "ai_test_runs")?.filters,
  ).toContainEqual(["eq", "test_lead_id", "case"]);
});

function uploadClient(
  options: { isTest?: boolean; rpcError?: boolean; removeError?: boolean } = {},
) {
  const uploaded: { bucket: string; path: string }[] = [];
  const removed: string[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const client = {
    from: (table: string) => {
      if (table === "leads") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({
            data: { id: "case-id", is_test: options.isTest ?? true },
            error: null,
          }),
        };
        return query;
      }
      if (table === "documents") {
        const query = {
          select: () => query,
          eq: () => query,
          // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally thenable.
          then: (resolve: (value: unknown) => void) => {
            const committed = rpcCalls
              .filter(
                (call) =>
                  call.name === "commit_leased_admin_test_document_upload",
              )
              .at(-1)?.args.p_files as
              | { path: string; sha256: string }[]
              | undefined;
            resolve({
              data:
                committed?.map((file, index) => ({
                  id: `document-${index}`,
                  storage_path: file.path,
                  sha256: file.sha256,
                })) ?? [],
              error: null,
            });
          },
        };
        return query;
      }
      throw new Error(`unexpected ${table}`);
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          uploaded.push({ bucket, path });
          return { error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return {
            error: options.removeError
              ? { message: "cleanup unavailable" }
              : null,
          };
        },
      }),
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      if (
        name === "claim_admin_ai_test_upload" ||
        name === "release_admin_ai_test_upload"
      )
        return { data: true, error: null };
      return options.rpcError
        ? { data: null, error: { message: "unavailable" } }
        : {
            data: {
              acceptedCount: 1,
              acceptedPaths: (args.p_files as { path: string }[]).map(
                (file) => file.path,
              ),
            },
            error: null,
          };
    },
  } as unknown as SupabaseClient;
  return { client, uploaded, removed, rpcCalls };
}

it("refuses ordinary case IDs and invalid PDF bytes before staging", async () => {
  const ordinary = uploadClient({ isTest: false });
  await expect(
    uploadTestDocuments(ordinary.client, {
      caseId: "case-id",
      files: [pdf("bank", "bank.pdf")],
      actor: admin,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(ordinary.uploaded).toHaveLength(0);
  const valid = uploadClient();
  await expect(
    uploadTestDocuments(valid.client, {
      caseId: "case-id",
      files: [{ ...pdf("bank", "bank.pdf"), bytes: new Uint8Array(8) }],
      actor: admin,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(valid.uploaded).toHaveLength(0);
});

it("uploads bank and CIS as separate private copies without kickoff or customer link", async () => {
  const files = [pdf("bank", "Bank.pdf"), pdf("cis", "CIS.pdf")];
  mocks.prepareUniqueFiles.mockResolvedValue({
    ok: true,
    files: files.map((file, index) => ({
      ...file,
      sha256: String(index).repeat(64),
    })),
    duplicates: [],
  });
  const h = uploadClient();
  const result = await uploadTestDocuments(h.client, {
    caseId: "case-id",
    files,
    actor: admin,
  });
  expect(result.batches).toHaveLength(2);
  expect(result.batches[0]?.documents).toEqual([
    expect.objectContaining({ sha256: "0".repeat(64) }),
  ]);
  expect(h.uploaded.map((item) => item.bucket)).toEqual([
    "bank-statements",
    "cis-statements",
  ]);
  expect(
    h.uploaded.every((item) => item.path.startsWith("test/case-id/")),
  ).toBe(true);
  const commits = h.rpcCalls.filter((item) => item.name.startsWith("commit_"));
  expect(
    commits.every(
      (item) => item.name === "commit_leased_admin_test_document_upload",
    ),
  ).toBe(true);
  expect(commits[0].args.p_files).toEqual([
    expect.objectContaining({ sourceType: "bank" }),
  ]);
  expect(commits[1].args.p_files).toEqual([
    expect.not.objectContaining({ sourceType: expect.anything() }),
  ]);
});

it("cleans staged objects after a failed commit and reports failure", async () => {
  const file = pdf("bank", "Bank.pdf");
  mocks.prepareUniqueFiles.mockResolvedValue({
    ok: true,
    files: [{ ...file, sha256: "a".repeat(64) }],
    duplicates: [],
  });
  const h = uploadClient({ rpcError: true });
  await expect(
    uploadTestDocuments(h.client, {
      caseId: "case-id",
      files: [file],
      actor: admin,
    }),
  ).rejects.toBeInstanceOf(TestCaseError);
  expect(h.removed).toEqual(h.uploaded.map((item) => item.path));
});

it("reports retry-required partial state when failed-commit cleanup also fails", async () => {
  const file = pdf("bank", "Bank.pdf");
  mocks.prepareUniqueFiles.mockResolvedValue({
    ok: true,
    files: [{ ...file, sha256: "a".repeat(64) }],
    duplicates: [],
  });
  const h = uploadClient({ rpcError: true, removeError: true });
  await expect(
    uploadTestDocuments(h.client, {
      caseId: "case-id",
      files: [file],
      actor: admin,
    }),
  ).rejects.toMatchObject({ code: "partial" });
});
