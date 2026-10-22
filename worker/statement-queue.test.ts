import { expect, it, vi } from "vitest";
import { processStatementQueueBatch } from "./statement-queue";

const id = "11111111-1111-4111-8111-111111111111";

it("rejects an invalid envelope without entering a parser", async () => {
  const ack = vi.fn();
  const retry = vi.fn();
  await processStatementQueueBatch(
    {
      messages: [
        {
          body: {
            version: 1,
            kind: "cis_document",
            documentId: id,
            hop: 0,
            filename: "private.pdf",
          },
          ack,
          retry,
        },
      ],
    },
    { DURABLE_STATEMENT_QUEUE_ENABLED: "true" },
  );
  expect(ack).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
});

it("retains valid work for a future delivery while the runtime gate is off", async () => {
  const ack = vi.fn();
  const retry = vi.fn();
  await processStatementQueueBatch(
    {
      messages: [
        {
          body: { version: 1, kind: "cis_document", documentId: id, hop: 0 },
          ack,
          retry,
        },
      ],
    },
    {},
  );
  expect(retry).toHaveBeenCalledOnce();
  expect(ack).not.toHaveBeenCalled();
});
