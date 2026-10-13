import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
  documents: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));
vi.mock("@/lib/documents/parse-store", () => ({
  listParseDocumentsForBatch: state.documents,
}));

import { readCustomerProcessing } from "./customer-processing";

beforeEach(() => {
  state.client = null;
  state.documents.mockReset();
  state.documents.mockResolvedValue([{ id: "file-1", fileIndex: 1 }]);
});

it("reads canonical retry, claim, and queue state for an indexed file", async () => {
  const tables: string[] = [];
  state.client = {
    from: (table: string) => {
      tables.push(table);
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = () => query;
      query.in = () =>
        Promise.resolve({
          data: [
            {
              step: "bank_parse",
              file_index: 1,
              outcome: "claimed",
              lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
            },
          ],
          error: null,
        });
      query.maybeSingle = async () => ({
        data: {
          state: "pending",
          give_up_at: new Date(Date.now() + 60_000).toISOString(),
        },
        error: null,
      });
      if (table === "document_parse_retries")
        query.eq = () =>
          Promise.resolve({
            data: [{ document_id: "file-1", claimed_at: null }],
            error: null,
          });
      return query;
    },
  };
  expect(await readCustomerProcessing("batch-1")).toMatchObject({
    attemptCount: 1,
    live: true,
    readingIndices: [1],
    retries: [{ file_index: 1, claimed_at: null }],
    queueState: "pending",
  });
  expect(tables).toEqual([
    "document_parse_retries",
    "document_pipeline_steps",
    "document_pipeline_queue",
  ]);
});

it("fails closed when the canonical file manifest is unreadable", async () => {
  state.client = {
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = () => query;
      query.in = async () => ({ data: [], error: null });
      query.maybeSingle = async () => ({ data: null, error: null });
      if (table === "document_parse_retries")
        query.eq = async () => ({ data: [], error: null });
      return query;
    },
  };
  state.documents.mockRejectedValue(new Error("offline"));
  expect(await readCustomerProcessing("batch-1")).toBeNull();
});
