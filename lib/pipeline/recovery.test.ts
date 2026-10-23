import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  bank: vi.fn(),
  cis: vi.fn(),
  resume: vi.fn(),
  enqueue: vi.fn(),
  prepareCis: vi.fn(),
  cisControlled: false,
}));
vi.mock("@/config/auto-pipeline", () => ({
  isCisAiAdmissionEnabled: () => h.cisControlled,
}));
vi.mock("@/lib/cis-documents/pipeline-queue", () => ({
  prepareCisPipelineDispatch: h.prepareCis,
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

beforeEach(() => {
  h.cisControlled = false;
  vi.clearAllMocks();
});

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

it("does not enqueue a saturated CIS due row until its atomic dispatch reservation is ready", async () => {
  h.cisControlled = true;
  h.rpc.mockResolvedValue({ data: 0, error: null });
  h.bank.mockResolvedValue([]);
  h.cis.mockResolvedValue([
    { documentId: "22222222-2222-4222-8222-222222222222", hop: 4 },
  ]);
  h.prepareCis.mockResolvedValueOnce({ kind: "waiting" });
  await expect(recoverExpiredStatementWork()).resolves.toEqual({
    held: 0,
    enqueued: 0,
  });
  expect(h.enqueue).not.toHaveBeenCalled();
  h.prepareCis.mockResolvedValueOnce({ kind: "ready", hop: 4 });
  h.enqueue.mockResolvedValue(true);
  await expect(recoverExpiredStatementWork()).resolves.toEqual({
    held: 0,
    enqueued: 1,
  });
  expect(h.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "cis_document", hop: 4 }),
  );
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
