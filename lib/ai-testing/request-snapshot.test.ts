import { expect, it } from "vitest";
import { CATEGORIZE_RESPONSE_SCHEMA } from "@/lib/expense-categorize/protocol";
import { BANK_RESPONSE_JSON_SCHEMA } from "@/lib/statement-parse/response-schema";
import { assembleRequest } from "./request-snapshot";

it("matches parser SDK text order while omitting document bytes from its snapshot", async () => {
  const request = await assembleRequest({
    kind: "bank_parse",
    promptVersionId: "version",
    promptText: "Exact instruction",
    documentBlock: {
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: "SECRET_BASE64",
      },
    },
    document: {
      id: "doc",
      name: "Bank.pdf",
      mime: "application/pdf",
      sizeBytes: 10,
      sha256: "a".repeat(64),
    },
    schema: BANK_RESPONSE_JSON_SCHEMA,
    model: "claude-opus-5",
    maxTokens: 64000,
    effort: "high",
  });
  expect(request.sdkBlocks.map((block) => block.type)).toEqual([
    "document",
    "text",
  ]);
  expect(request.snapshot.blocks[1]).toMatchObject({
    type: "text",
    text: "Exact instruction",
  });
  expect(JSON.stringify(request.snapshot)).not.toContain("SECRET_BASE64");
  expect(request.schemaHash).toMatch(/^[0-9a-f]{64}$/);
});

it("keeps the category instruction cacheable and dynamic groups in a second block", async () => {
  const request = await assembleRequest({
    kind: "merchant_category",
    promptVersionId: "version",
    promptText: "Instruction",
    groups: [
      {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX 123",
        lines: [],
        totalPence: 4599,
      },
    ],
    schema: CATEGORIZE_RESPONSE_SCHEMA,
    model: "claude-opus-5",
    maxTokens: 16000,
    effort: "medium",
  });
  expect(request.sdkBlocks).toHaveLength(2);
  expect(request.sdkBlocks[0]).toMatchObject({
    text: "Instruction",
    cache_control: { type: "ephemeral" },
  });
  expect(request.sdkBlocks[1]).toMatchObject({
    text: expect.stringContaining("screwfix"),
  });
  expect(
    request.snapshot.blocks.map((block) =>
      "text" in block ? block.text : null,
    ),
  ).toEqual(
    request.sdkBlocks.map((block) => ("text" in block ? block.text : null)),
  );
  expect(JSON.stringify(request.snapshot)).not.toContain("4599");
});
