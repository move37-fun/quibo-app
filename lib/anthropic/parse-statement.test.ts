import { describe, expect, it, vi } from "vitest";
import {
  renderPromptTemplate,
  seedPromptTemplate,
} from "@/lib/ai-testing/prompt-template";
import type { ResolvedPromptVersion } from "@/lib/ai-testing/prompts";
import {
  type MessageCreator,
  PARSE_MODEL,
  sendStatementForParse as sendBankRaw,
  sendCardStatementForParse as sendCardRaw,
  sendCisStatementForParse as sendCisRaw,
} from "@/lib/anthropic/parse-statement";

function version(
  kind: "bank_parse" | "card_parse" | "cis_parse",
): ResolvedPromptVersion {
  const template = seedPromptTemplate(kind);
  return {
    id: kind,
    kind,
    version: 1,
    status: "published",
    template,
    text: renderPromptTemplate(kind, template),
    contentSha256: "fixture",
  };
}
const sendStatementForParse = (input: Parameters<typeof sendBankRaw>[0]) =>
  sendBankRaw({ promptVersion: version("bank_parse"), ...input });
const sendCardStatementForParse = (input: Parameters<typeof sendCardRaw>[0]) =>
  sendCardRaw({ promptVersion: version("card_parse"), ...input });
const sendCisStatementForParse = (input: Parameters<typeof sendCisRaw>[0]) =>
  sendCisRaw({ promptVersion: version("cis_parse"), ...input });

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
  it("persists the text snapshot before sending the same instruction", async () => {
    const { create, calls } = stubClient(okMessage);
    const snapshots: unknown[] = [];
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
      onRequestPrepared: async (snapshot) => {
        snapshots.push(snapshot);
        return true;
      },
    });
    expect(result.ok).toBe(true);
    const snapshot = snapshots[0] as { blocks: { text?: string }[] };
    const sent = (calls[0].messages as { content: { text?: string }[] }[])[0]
      .content;
    expect(snapshot.blocks[1].text).toBe(sent[1].text);
    expect(snapshots).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it("withholds transmission if snapshot persistence fails", async () => {
    const { create, calls } = stubClient(okMessage);
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
      onRequestPrepared: async () => {
        throw new Error("private persistence failure");
      },
    });
    expect(result).toEqual({
      ok: false,
      error: "Request snapshot unavailable",
    });
    expect(calls).toHaveLength(0);
  });
  it("sends no sampling parameter of any kind", async () => {
    // temperature/top_p/top_k are REMOVED on Opus 5 and return 400. The library
    // already had PARSE_TEMPERATURE = 0 exported and it would have failed every
    // request at runtime, in a Worker, against real statements (PR #200). This is
    // the request-side half of that guard. It proves the request LITERAL this
    // module builds carries none of the three — it cannot see a parameter added
    // inside defaultClient, which is why that path is typed against the SDK's own
    // Anthropic.MessageStreamParams (via MessageCreator) instead of a
    // Record<string, unknown>, so tsc catches a rename or a dropped field there.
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

  it("reserves the bank output budget for transcription instead of thinking", async () => {
    const { create, calls } = stubClient(okMessage);
    const snapshots: { settings: { thinking?: string; maxTokens: number } }[] =
      [];
    await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
      onRequestPrepared: async (snapshot) => {
        snapshots.push(
          snapshot as { settings: { thinking?: string; maxTokens: number } },
        );
        return true;
      },
    });
    expect(calls[0].thinking).toEqual({ type: "disabled" });
    expect(calls[0].max_tokens).toBe(64000);
    expect(snapshots[0].settings).toMatchObject({
      thinking: "disabled",
      maxTokens: 64000,
    });
    const card = stubClient(okMessage);
    await sendCardStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: card.create,
    });
    expect(card.calls[0].thinking).toBeUndefined();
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

  it("treats any other non-success stop_reason as a failure, naming it", async () => {
    // stop_reason has more values than refusal/max_tokens — e.g.
    // model_context_window_exceeded. Falling through on those would return ok:true
    // with partial text, which then reaches the validator as an opaque parse error
    // instead of naming the real cause.
    const { create } = stubClient({
      stop_reason: "model_context_window_exceeded",
      content: [{ type: "text", text: '{"transactions":[' }],
      usage: { input_tokens: 100, output_tokens: 50 },
    });
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/model_context_window_exceeded/);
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

  it("never puts file bytes in an error message from an unsupported MIME type", async () => {
    // This exercises buildStatementBlock's rejection path (Task 2), not the transport's
    // own error handling — the client is never invoked. Kept alongside the catch-branch
    // case below, which is the path that actually interpolates foreign text.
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

  it("forwards only the error's message, never other properties on the error object", async () => {
    // The branch that actually interpolates foreign text into a returned string is
    // the catch. The guarantee that matters is: this module forwards error.message
    // and nothing else — it never spreads or serialises the error object, so request
    // context living on the object's OTHER properties (headers, request body, etc.)
    // cannot reach the caller. A benign message plus sensitive-looking extra
    // properties pins exactly that: the message passes through, the extras don't.
    const sensitiveRequestBody = "documentBytesBase64=AQIDBA==&other=stuff";
    const sensitiveHeader = "sk-secret-key-value";
    const create: MessageCreator = async () => {
      const err = new Error("upstream 500") as Error & {
        requestBody?: string;
        headers?: Record<string, string>;
      };
      err.requestBody = sensitiveRequestBody;
      err.headers = { "x-api-key": sensitiveHeader };
      throw err;
    };
    const result = await sendStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "k",
      client: create,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("upstream 500");
    expect(result.error).not.toContain(sensitiveRequestBody);
    expect(result.error).not.toContain(sensitiveHeader);
  });
});

describe("sendCisStatementForParse", () => {
  const bytes = new Uint8Array([1, 2, 3]);

  /** Capture the request the transport would send, and return a usable final message. */
  function capturingClient() {
    const seen: Record<string, unknown>[] = [];
    const client = async (params: unknown) => {
      seen.push(params as Record<string, unknown>);
      return {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "{}" }],
        usage: { input_tokens: 1, output_tokens: 2 },
      };
    };
    return { seen, client };
  }

  it("sends the CIS prompt and the CIS schema, not the bank ones", async () => {
    const { seen, client } = capturingClient();
    const result = await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result.ok).toBe(true);

    const body = JSON.stringify(seen[0]);
    // The CIS prompt's own words — a bank prompt carries none of these.
    expect(body).toContain("CIS payment and deduction statement");
    expect(body).toContain("costOfMaterials");
    // And never a transaction list, which only the bank shape asks for.
    expect(body).not.toContain("transactions");
  });

  it("forbids transcribing the subcontractor's identity", async () => {
    // The one instruction whose regression is a materially larger disclosure than a
    // wrong figure — and unlike a wrong figure, nothing downstream would notice. We
    // already hold UTR and NI as pgcrypto ciphertext, so re-deriving them buys nothing
    // (UK GDPR Art. 5(1)(c)).
    const { seen, client } = capturingClient();
    await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    const body = JSON.stringify(seen[0]);
    expect(body).toContain(
      "DO NOT transcribe the subcontractor's Unique Taxpayer Reference",
    );
  });

  it("sends no sampling parameter", async () => {
    const { seen, client } = capturingClient();
    await sendCisStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(seen[0]).not.toHaveProperty("temperature");
    expect(seen[0]).not.toHaveProperty("top_p");
    expect(seen[0]).not.toHaveProperty("top_k");
  });

  it("refuses an unsupported file type without calling the model", async () => {
    const { seen, client } = capturingClient();
    const result = await sendCisStatementForParse({
      bytes,
      mime: "text/csv",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result).toEqual({
      ok: false,
      error: "Unsupported file type: text/csv",
    });
    expect(seen).toHaveLength(0);
  });
});

describe("sendCardStatementForParse", () => {
  const bytes = new Uint8Array([1, 2, 3]);

  /** Capture the request the transport would send, and return a usable final message. */
  function capturingClient() {
    const seen: Record<string, unknown>[] = [];
    const client = async (params: unknown) => {
      seen.push(params as Record<string, unknown>);
      return {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "{}" }],
        usage: { input_tokens: 1, output_tokens: 2 },
      };
    };
    return { seen, client };
  }

  it("sends the CARD prompt and the CARD schema, not the bank ones", async () => {
    // The load-bearing assertion for this whole task: a test that only checked the
    // outcome would pass even if this door silently sent the bank prompt.
    const { seen, client } = capturingClient();
    const result = await sendCardStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result.ok).toBe(true);

    const body = JSON.stringify(seen[0]);
    // The card prompt's own words — the bank prompt carries none of these field names.
    expect(body).toContain("CREDIT CARD statement");
    expect(body).toContain("paymentOrCredit");
    expect(body).toContain("previousBalance");
    // And never the bank shape's field names, which would mean this door silently
    // sent the bank prompt/schema instead.
    expect(body).not.toContain("openingBalance");
    expect(body).not.toContain("moneyOut");
  });

  it("sends no sampling parameter", async () => {
    const { seen, client } = capturingClient();
    await sendCardStatementForParse({
      bytes,
      mime: "application/pdf",
      apiKey: "sk-ant-test",
      client,
    });
    expect(seen[0]).not.toHaveProperty("temperature");
    expect(seen[0]).not.toHaveProperty("top_p");
    expect(seen[0]).not.toHaveProperty("top_k");
  });

  it("refuses an unsupported file type without calling the model", async () => {
    const { seen, client } = capturingClient();
    const result = await sendCardStatementForParse({
      bytes,
      mime: "text/csv",
      apiKey: "sk-ant-test",
      client,
    });
    expect(result).toEqual({
      ok: false,
      error: "Unsupported file type: text/csv",
    });
    expect(seen).toHaveLength(0);
  });
});

const costSend = vi.hoisted(() => vi.fn());
vi.mock("./tracked-message", () => ({ createTrackedMessage: costSend }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      stream: () => {
        throw new Error("Untracked request");
      },
    };
  },
}));
it("tracks each production parse door with its canonical billing context", async () => {
  const costContext = {
    leadId: "10000000-0000-4000-8000-000000000001",
    documentId: "20000000-0000-4000-8000-000000000001",
  };
  costSend.mockResolvedValue(okMessage);
  for (const [send, kind] of [
    [sendBankRaw, "bank_parse"],
    [sendCardRaw, "card_parse"],
    [sendCisRaw, "cis_parse"],
  ] as const) {
    expect(
      (
        await send({
          bytes,
          mime: "application/pdf",
          apiKey: "fixture",
          promptVersion: version(kind),
          costContext,
        })
      ).ok,
    ).toBe(true);
    expect(costSend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        context: costContext,
        stage: kind,
        parseSha256: null,
        maxRetries: 0,
      }),
    );
  }
  expect(costSend).toHaveBeenCalledTimes(3);
});
