import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("./runs", () => ({
  TestRunError: class extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
  requireAdminActor: () => {},
  loadTestRun: mocks.run,
}));

import { loadRunResults } from "./results";

function database() {
  const filters: unknown[][] = [];
  const from = vi.fn((table: string) => {
    let orders = 0;
    const rows =
      table === "document_parse_attempts"
        ? [
            {
              id: "a1",
              document_id: "doc-1",
              outcome: "reconciled",
              parsed: { openingBalancePence: 100 },
              prompt_sha256: "hash-1",
              schema_sha256: "schema",
              recon_code: null,
            },
          ]
        : [
            {
              id: "p1",
              batch_id: "batch-1",
              merchant_key: "screwfix",
              outcome: "never_allowable",
              category: null,
              confidence: null,
              reason: null,
              matched: "fine",
              model_category: "tools_and_equipment",
              model_confidence: "high",
              model_reason: "Trade tool merchant.",
              model_personal_reason: null,
              code_override: "never_allowable",
              proposed_by: null,
            },
          ];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (...args: unknown[]) => {
        filters.push(args);
        return chain;
      },
      in: (...args: unknown[]) => {
        filters.push(args);
        return chain;
      },
      order: () =>
        ++orders === 1 ? chain : Promise.resolve({ data: rows, error: null }),
    };
    return chain;
  });
  return { client: { from } as unknown as SupabaseClient, filters };
}

it("projects only this run's files and keeps the model reason separate from code override", async () => {
  mocks.run.mockResolvedValue({
    id: "run-2",
    testLeadId: "case-1",
    manifest: [
      { documentId: "doc-1", batchId: "batch-1", fileIndex: 0 },
      { documentId: "doc-2", batchId: "batch-2", fileIndex: 0 },
    ],
    stepResults: [
      {
        kind: "parse",
        documentId: "doc-2",
        outcome: "failed",
        code: "invalid_response",
      },
    ],
    requestSnapshots: [
      {
        promptVersionId: "old-published",
        blocks: [{ type: "text", text: "The instruction used at the time" }],
      },
    ],
    errors: [],
  });
  const { client, filters } = database();
  const results = await loadRunResults(client, "run-2", {
    role: "admin",
  } as never);
  expect(filters.filter((filter) => filter[0] === "test_run_id")).toEqual([
    ["test_run_id", "run-2"],
    ["test_run_id", "run-2"],
  ]);
  expect(results.files[0]).toMatchObject({
    outcome: "reconciled",
    attempts: 1,
    parsed: { openingBalancePence: 100 },
  });
  expect(results.files[1]).toMatchObject({
    outcome: "failed",
    code: "invalid_response",
    attempts: 0,
  });
  expect(results.proposals[0]).toMatchObject({
    modelCategory: "tools_and_equipment",
    modelReason: "Trade tool merchant.",
    outcome: "never_allowable",
    codeOverride: "never_allowable",
  });
  expect(results.run.requestSnapshots[0]).toMatchObject({
    promptVersionId: "old-published",
    blocks: [{ text: "The instruction used at the time" }],
  });
});
