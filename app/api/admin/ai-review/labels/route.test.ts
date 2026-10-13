import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  getServiceSupabase: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: mocks.requireAdminApi,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: mocks.getServiceSupabase,
}));
const { requireAdminApi, getServiceSupabase } = mocks;

import { POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const body = (value: Record<string, unknown>) =>
  new Request("http://localhost/api/admin/ai-review/labels", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  });

function fakeDb(source: Record<string, unknown>) {
  const insert = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn((table: string) =>
    table === "ai_review_labels"
      ? { insert }
      : {
          select: () => {
            const query = {
              eq: () => query,
              order: () => query,
              limit: () => query,
              maybeSingle: async () => ({ data: source, error: null }),
            };
            return query;
          },
        },
  );
  getServiceSupabase.mockReturnValue({ from });
  return { from, insert };
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAdminApi.mockResolvedValue({
    ok: true,
    session: { profile: { email: "reviewer@example.test" } },
  });
});

it("requires an admin before reading a parsed document", async () => {
  requireAdminApi.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });
  const response = await POST(body({}));
  expect(response.status).toBe(403);
  expect(getServiceSupabase).not.toHaveBeenCalled();
});

it("stores a reviewed value from an existing parsed field without changing the parse", async () => {
  const db = fakeDb({
    id: ID,
    lead_id: "lead-1",
    document_type: "bank",
    model: "document-model-v1",
    prompt_sha256: "prompt-hash",
    schema_sha256: "schema-hash",
    rule_version: "rules-v1",
    parsed: { transactions: [{ moneyOutPence: 1200 }] },
  });
  const response = await POST(
    body({
      sourceKind: "bank_parse",
      sourceRowId: ID,
      fieldPath: "transactions.0.moneyOutPence",
      correctValue: 1250,
      errorType: "transcription",
      reviewNote: "Statement row says £12.50",
      evidenceLocator: "Page 1 row 2",
    }),
  );
  expect(response.status).toBe(201);
  expect(db.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      original_value: 1200,
      correct_value: 1250,
      reviewed_by: "reviewer@example.test",
      source_row_id: ID,
      model: "document-model-v1",
      prompt_sha256: "prompt-hash",
      schema_sha256: "schema-hash",
      rule_version: "rules-v1",
    }),
  );
  expect(db.from).toHaveBeenCalledWith("document_parse_attempts");
  expect(db.from).not.toHaveBeenCalledWith("parsed_statements");
});

it("rejects an invented field path", async () => {
  const db = fakeDb({
    id: ID,
    lead_id: "lead-1",
    document_type: "bank",
    parsed: { transactions: [] },
  });
  const response = await POST(
    body({
      sourceKind: "bank_parse",
      sourceRowId: ID,
      fieldPath: "transactions.0.moneyOutPence",
      correctValue: 1250,
      errorType: "transcription",
      reviewNote: "I checked the statement",
    }),
  );
  expect(response.status).toBe(400);
  expect(db.insert).not.toHaveBeenCalled();
});

it("rejects merchant-category writes now that statement review is view-only", async () => {
  const db = fakeDb({
    id: ID,
    lead_id: "lead-1",
    batch_id: "batch-1",
    merchant_key: "merchant-1",
    proposed_by: null,
    category: "materials",
    outcome: "proposed",
  });
  const response = await POST(
    body({
      sourceKind: "merchant_category",
      sourceRowId: ID,
      fieldPath: "category",
      correctValue: "materials",
      errorType: "confirmed",
      reviewNote: "Merchant's invoice confirms materials",
    }),
  );
  expect(response.status).toBe(400);
  expect(db.from).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
});
