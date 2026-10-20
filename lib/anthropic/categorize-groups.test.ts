import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  renderPromptTemplate,
  seedPromptTemplate,
} from "@/lib/ai-testing/prompt-template";
import type { ResolvedPromptVersion } from "@/lib/ai-testing/prompts";
import { CATEGORIZE_LEAK_MARKERS } from "@/lib/expense-categorize/protocol";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import {
  CATEGORIZE_MODEL,
  sendGroupsForCategorize as sendRaw,
} from "./categorize-groups";

const template = seedPromptTemplate("merchant_category");
const promptVersion: ResolvedPromptVersion = {
  id: "merchant-category",
  kind: "merchant_category",
  version: 1,
  status: "published",
  template,
  text: renderPromptTemplate("merchant_category", template),
  contentSha256: "fixture",
};
const sendGroupsForCategorize = (input: Parameters<typeof sendRaw>[0]) =>
  sendRaw({ promptVersion, ...input });

const groups: readonly MerchantGroup[] = [
  {
    merchantKey: "screwfix",
    exampleDescription: "SCREWFIX DIRECT 1234",
    lines: [
      {
        date: "2025-06-02",
        description: "SCREWFIX DIRECT 1234",
        moneyOutPence: 4599,
      },
    ],
    totalPence: 4599,
  },
];

/** Capture the request the transport would send, and reply with `reply`. */
function spy(reply: unknown) {
  const calls: Anthropic.MessageStreamParams[] = [];
  const client = async (params: Anthropic.MessageStreamParams) => {
    calls.push(params);
    return reply;
  };
  return { calls, client };
}

const okReply = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"assignments":[]}' }],
  usage: { input_tokens: 11, output_tokens: 22 },
};

describe("sendGroupsForCategorize", () => {
  it("saves the exact two text blocks before sending and refuses on snapshot error", async () => {
    const { calls, client } = spy(okReply);
    const snapshots: { blocks: { text: string }[] }[] = [];
    await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
      onRequestPrepared: async (value) => {
        snapshots.push(value as { blocks: { text: string }[] });
        return true;
      },
    });
    const sent = calls[0].messages[0].content as { text: string }[];
    expect(snapshots[0].blocks.map((block) => block.text)).toEqual(
      sent.map((block) => block.text),
    );
    const refused = await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
      onRequestPrepared: async () => false,
    });
    expect(refused).toEqual({
      ok: false,
      error: "Request snapshot unavailable",
    });
    expect(calls).toHaveLength(1);
  });
  it("sends NO sampling parameter — any of the three is a 400 on Opus 5", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorize({ groups, apiKey: "k", client });
    const body = calls[0] as unknown as Record<string, unknown>;
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.top_k).toBeUndefined();
  });

  it("puts the instruction in a CACHEABLE prefix block and the groups after it", async () => {
    // The two-function split in protocol.ts exists so the unchanging taxonomy is
    // the cache prefix and the varying merchant batch sits after the breakpoint.
    // Collapsing them loses the cache on every request and nothing looks wrong.
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorize({ groups, apiKey: "k", client });
    const content = calls[0].messages[0].content as {
      type: string;
      text: string;
      cache_control?: { type: string };
    }[];
    expect(content).toHaveLength(2);
    expect(content[0].cache_control).toEqual({ type: "ephemeral" });
    expect(content[0].text).toContain(
      "sorting a sole trader's business bank transactions",
    );
    expect(content[1].cache_control).toBeUndefined();
    expect(content[1].text).toContain("screwfix");
  });

  it("never leaks what the downstream checks are", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorize({ groups, apiKey: "k", client });
    const sent = (calls[0].messages[0].content as { text: string }[])
      .map((b) => b.text)
      .join("\n")
      .toLowerCase();
    for (const marker of CATEGORIZE_LEAK_MARKERS) {
      expect(sent).not.toContain(marker);
    }
  });

  it("sends NO amount for any merchant — data minimisation", async () => {
    const { calls, client } = spy(okReply);
    await sendGroupsForCategorize({ groups, apiKey: "k", client });
    const sent = (calls[0].messages[0].content as { text: string }[])
      .map((b) => b.text)
      .join("\n");
    expect(sent).not.toContain("4599");
    expect(sent).not.toContain("45.99");
  });

  it("pins the model and returns text plus usage", async () => {
    const { calls, client } = spy(okReply);
    const result = await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
    });
    expect(calls[0].model).toBe(CATEGORIZE_MODEL);
    expect(result).toEqual({
      ok: true,
      text: '{"assignments":[]}',
      usage: { inputTokens: 11, outputTokens: 22 },
    });
  });

  it("reports a refusal without touching content", async () => {
    const { client } = spy({
      stop_reason: "refusal",
      stop_details: { category: "other" },
    });
    const result = await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("refused");
  });

  it("names a truncation rather than passing partial JSON on", async () => {
    const { client } = spy({ stop_reason: "max_tokens", content: [] });
    const result = await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("max_tokens");
  });

  it("returns an error, never throws, when the SDK rejects", async () => {
    const client = async () => {
      throw new Error("boom");
    };
    const result = await sendGroupsForCategorize({
      groups,
      apiKey: "k",
      client,
    });
    expect(result).toEqual({
      ok: false,
      error: "Categorise request failed: boom",
    });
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
it("tracks one categorisation request with lead and batch attribution", async () => {
  const costContext = {
    leadId: "10000000-0000-4000-8000-000000000001",
    batchId: "20000000-0000-4000-8000-000000000001",
  };
  costSend.mockResolvedValue(okReply);
  expect(
    (await sendGroupsForCategorize({ groups, apiKey: "fixture", costContext }))
      .ok,
  ).toBe(true);
  expect(costSend).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      context: costContext,
      stage: "merchant_category",
    }),
  );
});
