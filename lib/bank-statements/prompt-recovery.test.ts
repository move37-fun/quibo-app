import { beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc }),
}));

import {
  beginBankParseExecution,
  finishBankParseExecution,
  recoverBankPrompt,
  reviewBankPromptRecovery,
} from "./prompt-recovery";

beforeEach(() => {
  rpc.mockReset();
});
it("refuses missing canonical identity without querying", async () => {
  expect(await beginBankParseExecution({ batchId: "batch" })).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});
it("never calls an unfinished invocation complete", async () => {
  rpc.mockResolvedValue({ data: { kind: "unfinished" }, error: null });
  expect(await finishBankParseExecution("execution")).toBe(false);
});
it("fails closed when recovery evidence or persistence is unavailable", async () => {
  rpc.mockRejectedValue(new Error("offline"));
  expect(await reviewBankPromptRecovery("batch")).toBeNull();
  expect(
    await recoverBankPrompt({
      batchId: "batch",
      oldPromptId: "old",
      newPromptId: "new",
      manifest: [],
      actorId: "admin",
      reason: "reviewed evidence",
    }),
  ).toBeNull();
});
it("never passes malformed SQL eligibility to a client", async () => {
  rpc.mockResolvedValue({
    data: { kind: "eligible", manifest: [] },
    error: null,
  });
  expect(await reviewBankPromptRecovery("batch")).toBeNull();
});
