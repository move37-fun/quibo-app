import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  bank: vi.fn(),
  cis: vi.fn(),
  resume: vi.fn(),
  enqueue: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc: h.rpc }),
}));
vi.mock("@/lib/bank-statements/pipeline-lease", () => ({
  listStalledPipelineBatches: h.bank,
}));
vi.mock("@/lib/cis-documents/pipeline-lease", () => ({
  listStalledCisPipelineDocuments: h.cis,
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({
  resumeBatch: h.resume,
}));
vi.mock("./queue-dispatch", () => ({ enqueueStatementWork: h.enqueue }));

import { recoverExpiredStatementWork } from "./recovery";

it("holds historical uncertain requests before queuing recoverable work", async () => {
  h.rpc.mockResolvedValue({ data: 1, error: null });
  h.bank.mockResolvedValue(["11111111-1111-4111-8111-111111111111"]);
  h.cis.mockResolvedValue([
    { documentId: "22222222-2222-4222-8222-222222222222", hop: 2 },
  ]);
  h.resume.mockResolvedValue({ kind: "dispatched", hop: 2 });
  h.enqueue.mockResolvedValue(true);
  await expect(recoverExpiredStatementWork()).resolves.toEqual({
    held: 1,
    enqueued: 2,
  });
  expect(h.rpc).toHaveBeenCalledWith(
    "reconcile_uncertain_statement_requests",
    expect.any(Object),
  );
  expect(h.enqueue).toHaveBeenCalledWith({
    version: 1,
    kind: "cis_document",
    documentId: "22222222-2222-4222-8222-222222222222",
    hop: 2,
  });
});

it("the rollout scan excludes test runs, removed/superseded files and live requests", () => {
  const sql = readFileSync(
    "supabase/migrations/20261022120000_reconcile_statement_recovery.sql",
    "utf8",
  );
  for (const guard of [
    "test_run_id is null",
    "removed_at is null",
    "superseded_at is null",
    "interval '14 minutes'",
    "a.parsed is not null",
  ])
    expect(sql).toContain(guard);
});
