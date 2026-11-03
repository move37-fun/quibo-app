import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  findParseDocumentByPath,
  listDocumentParseAttempts,
  listParseDocumentsForBatch,
  recordDocumentParseAttempt,
} from "./parse-store";

it("queries only the selected test run's attempts", async () => {
  const filters: unknown[][] = [];
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = (...args: unknown[]) => {
    filters.push(args);
    return query;
  };
  let orders = 0;
  query.order = () =>
    ++orders === 1 ? query : Promise.resolve({ data: [], error: null });
  const client = { from: () => query } as unknown as SupabaseClient;
  expect(
    await listDocumentParseAttempts(
      { documentId: "doc", testRunId: "run-2" },
      client,
    ),
  ).toEqual([]);
  expect(filters).toContainEqual(["document_id", "doc"]);
  expect(filters).toContainEqual(["test_run_id", "run-2"]);
});

it("resolves the exact storage object and preserves its index and path", async () => {
  const filters: unknown[][] = [];
  const document = {
    id: "d2",
    batch_id: "b1",
    lead_id: "l1",
    document_type: "credit_card",
    file_index: 1,
    storage_path: "l1/b1/card.pdf",
    name: "card.pdf",
    mime_type: "application/pdf",
  };
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = (...args: unknown[]) => {
    filters.push(args);
    return query;
  };
  query.is = (...args: unknown[]) => {
    filters.push(args);
    return query;
  };
  query.maybeSingle = async () => ({ data: document, error: null });
  query.order = vi.fn(async () => ({ data: [document], error: null }));
  const client = {
    from: (table: string) => {
      expect(table).toBe("documents");
      return query;
    },
  } as unknown as SupabaseClient;
  expect(
    await findParseDocumentByPath("bank-statements", "l1/b1/card.pdf", client),
  ).toMatchObject({
    id: "d2",
    documentType: "credit_card",
    fileIndex: 1,
    storagePath: "l1/b1/card.pdf",
  });
  expect(filters).toContainEqual(["storage_bucket", "bank-statements"]);
  expect(filters).toContainEqual(["storage_path", "l1/b1/card.pdf"]);
  expect(await listParseDocumentsForBatch("b1", client)).toMatchObject([
    { id: "d2", fileIndex: 1 },
  ]);
  expect(filters).toContainEqual(["batch_id", "b1"]);
  expect(filters).toContainEqual(["removed_at", null]);
});

it("appends typed parse evidence to the exact document and preserves retry order", async () => {
  const inserted: Record<string, unknown>[] = [];
  const attempts = [
    {
      id: "a1",
      document_id: "d1",
      document_type: "credit_card",
      lead_id: "l1",
      outcome: "failed",
      recon_code: "balance_mismatch",
      detail: "Mismatch",
      parsed: null,
      model: "m",
      usage: null,
      parsed_at: "2026-10-13T10:00:00Z",
      prompt_sha256: "p",
      schema_sha256: "s",
      rule_version: "r",
    },
    {
      id: "a2",
      document_id: "d1",
      document_type: "credit_card",
      lead_id: "l1",
      outcome: "reconciled",
      recon_code: null,
      detail: null,
      parsed: { transactions: [] },
      model: "m",
      usage: { inputTokens: 2, outputTokens: 3 },
      parsed_at: "2026-10-13T11:00:00Z",
      prompt_sha256: "p",
      schema_sha256: "s",
      rule_version: "r",
    },
  ];
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  let orderCount = 0;
  query.order = () =>
    ++orderCount === 1
      ? query
      : Promise.resolve({ data: attempts, error: null });
  const client = {
    from: (table: string) => {
      expect(table).toBe("document_parse_attempts");
      return {
        ...query,
        insert: (row: Record<string, unknown>) => {
          inserted.push(row);
          return {
            select: () => ({
              single: async () => ({ data: { id: "a3" }, error: null }),
            }),
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  expect(
    await recordDocumentParseAttempt(
      {
        documentId: "d1",
        documentType: "credit_card",
        leadId: "l1",
        outcome: "failed",
        reconCode: "balance_mismatch",
        detail: "Mismatch",
        parsed: null,
        model: "m",
        usage: null,
        promptSha256: "p",
        schemaSha256: "s",
        ruleVersion: "r",
      },
      client,
    ),
  ).toBe("a3");
  expect(inserted[0]).toMatchObject({
    document_id: "d1",
    document_type: "credit_card",
    outcome: "failed",
    prompt_sha256: "p",
  });
  expect(await listDocumentParseAttempts({ documentId: "d1" }, client)).toEqual(
    attempts.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      documentType: row.document_type,
      leadId: row.lead_id,
      outcome: row.outcome,
      reconCode: row.recon_code,
      detail: row.detail,
      parsed: row.parsed,
      model: row.model,
      usage: row.usage,
      parsedAt: row.parsed_at,
      promptSha256: row.prompt_sha256,
      schemaSha256: row.schema_sha256,
      ruleVersion: row.rule_version,
    })),
  );
});

it("throws on a failed read instead of treating it as no attempts", async () => {
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  let orderCount = 0;
  query.order = () =>
    ++orderCount === 1
      ? query
      : Promise.resolve({ data: null, error: { message: "offline" } });
  const client = { from: () => query } as unknown as SupabaseClient;
  await expect(
    listDocumentParseAttempts({ documentId: "d1" }, client),
  ).rejects.toThrow("Could not read document parse attempts");
});

it("binds durable bank parse evidence to the registered execution", async () => {
  const insert = vi.fn(() => ({
    select: () => ({
      single: async () => ({ data: { id: "attempt" }, error: null }),
    }),
  }));
  await recordDocumentParseAttempt(
    {
      documentId: "doc",
      documentType: "bank",
      leadId: "lead",
      outcome: "failed",
      reconCode: "missing_balances",
      detail: null,
      parsed: null,
      model: "model",
      usage: null,
      promptSha256: null,
      schemaSha256: null,
      ruleVersion: null,
      bankParseExecutionId: "execution",
    },
    { from: () => ({ insert }) } as unknown as SupabaseClient,
  );
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({ bank_parse_execution_id: "execution" }),
  );
});
