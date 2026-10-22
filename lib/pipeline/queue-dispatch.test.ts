import { expect, it, vi } from "vitest";
import { withQueueEnv } from "./queue-context";
import { enqueueStatementWork } from "./queue-dispatch";

const message = {
  version: 1 as const,
  kind: "bank_card_batch" as const,
  batchId: "11111111-1111-4111-8111-111111111111",
  hop: 0,
};

it("uses the bound producer and reports a failed send", async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  await expect(
    withQueueEnv({ STATEMENT_QUEUE: { send } }, () =>
      enqueueStatementWork(message),
    ),
  ).resolves.toBe(true);
  expect(send).toHaveBeenCalledWith(message);
  send.mockRejectedValue(new Error("queue unavailable"));
  await expect(
    withQueueEnv({ STATEMENT_QUEUE: { send } }, () =>
      enqueueStatementWork(message),
    ),
  ).resolves.toBe(false);
});
