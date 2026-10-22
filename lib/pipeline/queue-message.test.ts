import { expect, it } from "vitest";
import { parseStatementQueueMessage } from "./queue-message";

const id = "11111111-1111-4111-8111-111111111111";

it("accepts the two versioned opaque queue envelopes", () => {
  expect(
    parseStatementQueueMessage({
      version: 1,
      kind: "bank_card_batch",
      batchId: id,
      hop: 0,
    }),
  ).toEqual({ version: 1, kind: "bank_card_batch", batchId: id, hop: 0 });
  expect(
    parseStatementQueueMessage({
      version: 1,
      kind: "cis_document",
      documentId: id,
      hop: 4,
    }),
  ).toEqual({ version: 1, kind: "cis_document", documentId: id, hop: 4 });
});

it("rejects malformed or privacy-bearing messages", () => {
  for (const value of [
    null,
    {},
    { version: 2, kind: "bank_card_batch", batchId: id, hop: 0 },
    { version: 1, kind: "cis_document", documentId: "no", hop: 0 },
    { version: 1, kind: "cis_document", documentId: id, hop: -1 },
    {
      version: 1,
      kind: "cis_document",
      documentId: id,
      hop: 0,
      filename: "private.pdf",
    },
  ]) {
    expect(parseStatementQueueMessage(value)).toBeNull();
  }
});
