import { describe, expect, it, vi } from "vitest";
import {
  type MessageCreator,
  PARSE_MODEL,
  sendStatementForParse,
} from "@/lib/anthropic/parse-statement";

const bytes = new Uint8Array([1, 2, 3, 4]);

/** A stub standing in for the SDK's `messages.stream(...).finalMessage()`. */
function stubClient(final: Record<string, unknown>): {
  create: MessageCreator;
  calls: Record<string, unknown>[];
} {
  const calls: Record<string, unknown>[] = [];
  const create: MessageCreator = async (params) => {
    calls.push(params as Record<string, unknown>);
    return final as never;
  };
  return { create, calls };
}

const okMessage = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"transactions":[],"unreadable":[]}' }],
  usage: { input_tokens: 100, output_tokens: 20 },
};

describe("sendStatementForParse", () => {
  it("sends no sampling parameter of any kind", async () => {
    // temperature/top_p/top_k are REMOVED on Opus 5 and return 400. The library
    // already had PARSE_TEMPERATURE = 0 exported and it would have failed every
    // request at runtime, in a Worker, against real statements (PR #200). This is
    // the request-side half of that guard.
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const body = JSON.stringify(calls[0]);
    expect(body).not.toMatch(/temperature/);
    expect(body).not.toMatch(/top_p/);
    expect(body).not.toMatch(/top_k/);
  });

  it("targets the pinned model", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(calls[0].model).toBe(PARSE_MODEL);
    expect(PARSE_MODEL).toBe("claude-opus-5");
  });

  it("puts the document block before the text block", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const messages = calls[0].messages as {
      content: { type: string }[];
    }[];
    expect(messages[0].content[0].type).toBe("document");
    expect(messages[0].content[1].type).toBe("text");
  });

  it("asks for the derived JSON schema", async () => {
    const { create, calls } = stubClient(okMessage);
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    const outputConfig = calls[0].output_config as {
      format?: { type?: string };
    };
    expect(outputConfig.format?.type).toBe("json_schema");
  });

  it("returns the response text and token usage on success", async () => {
    const { create } = stubClient(okMessage);
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe('{"transactions":[],"unreadable":[]}');
    expect(result.usage.inputTokens).toBe(100);
    expect(result.usage.outputTokens).toBe(20);
  });

  it("treats a refusal as a hard failure BEFORE reading content", async () => {
    // On a refusal the content array is empty or partial, so code that indexes
    // content[0] unconditionally throws. A bank statement is plausibly the kind of
    // financial document a classifier declines.
    const { create } = stubClient({
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: "cyber" },
      content: [],
      usage: { input_tokens: 10, output_tokens: 0 },
    });
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/refus/i);
  });

  it("fails when the response was truncated by the token ceiling", async () => {
    // A truncated JSON body would otherwise reach the validator as a parse error
    // with a confusing message. Name the real cause.
    const { create } = stubClient({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: '{"transactions":[' }],
      usage: { input_tokens: 100, output_tokens: 64000 },
    });
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/too long|max_tokens|truncat/i);
  });

  it("refuses an oversize file without calling the API at all", async () => {
    const create = vi.fn();
    const result = await sendStatementForParse({
      bytes: new Uint8Array(16 * 1024 * 1024),
      mime: "application/pdf",
      apiKey: "k",
      client: create as unknown as MessageCreator,
    });
    expect(result.ok).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("never puts file bytes in an error message", async () => {
    const result = await sendStatementForParse({
      bytes,
      mime: "text/html",
      apiKey: "k",
      client: stubClient(okMessage).create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain("AQIDBA==");
  });
});
