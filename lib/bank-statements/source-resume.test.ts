import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(),
  rows: vi.fn(),
  statuses: vi.fn(),
  snapshot: vi.fn(),
  rpc: vi.fn(),
  kick: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: () => true,
}));
vi.mock("@/config/auto-pipeline", () => ({
  isAutoPipelineEnabled: () => true,
}));
vi.mock("./store", () => ({
  getBankStatementStore: () => ({ readBatch: h.read }),
}));
vi.mock("./parsed-store", () => ({ getParsedStatementsForBatch: h.rows }));
vi.mock("./parsed-status", () => ({ summarizeParsedFiles: h.statuses }));
vi.mock("./source-validation-store", () => ({
  getBankValidationSnapshot: h.snapshot,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc: h.rpc }),
}));
vi.mock("./pipeline-kickoff", () => ({ kickOffStatementPipeline: h.kick }));

import { resumeBankSourceValidation } from "./source-resume";

beforeEach(() => {
  vi.clearAllMocks();
  h.read.mockResolvedValue({
    kind: "found",
    batch: { files: [{ id: "doc", path: "file.pdf" }] },
  });
  h.rows.mockResolvedValue([]);
  h.statuses.mockReturnValue([{ kind: "source_verification_pending" }]);
  h.snapshot.mockResolvedValue({ documentId: "doc" });
  h.rpc.mockResolvedValue({ data: { kind: "queued" }, error: null });
});
it("enrolls exact saved snapshots before dispatching ordinary automatic work", async () => {
  expect(
    await resumeBankSourceValidation({ batchId: "batch", actorId: "admin" }),
  ).toEqual({ kind: "queued" });
  expect(h.rpc).toHaveBeenCalledWith("resume_bank_source_validation", {
    p_batch_id: "batch",
    p_snapshots: [{ documentId: "doc" }],
    p_actor_id: "admin",
  });
  expect(h.kick).toHaveBeenCalledWith("batch");
});
it.each([
  "unparsed",
  "failed",
  "source_verification_failed",
  "running_balances_verified",
])("does not turn %s into another source attempt", async (kind) => {
  h.statuses.mockReturnValue([{ kind }]);
  expect(
    await resumeBankSourceValidation({ batchId: "batch", actorId: "admin" }),
  ).toMatchObject({ kind: "refused" });
  expect(h.rpc).not.toHaveBeenCalled();
  expect(h.kick).not.toHaveBeenCalled();
});
it("refuses a mixed batch that would retransmit an unread sibling", async () => {
  h.statuses.mockReturnValue([
    { kind: "source_verification_pending" },
    { kind: "unparsed" },
  ]);
  expect(
    await resumeBankSourceValidation({ batchId: "batch", actorId: "admin" }),
  ).toMatchObject({ kind: "refused" });
  expect(h.kick).not.toHaveBeenCalled();
});
it("does not dispatch after an atomic refusal", async () => {
  h.rpc.mockResolvedValue({ data: { kind: "refused" }, error: null });
  expect(
    await resumeBankSourceValidation({ batchId: "batch", actorId: "admin" }),
  ).toMatchObject({ kind: "refused" });
  expect(h.kick).not.toHaveBeenCalled();
});
