import type Anthropic from "@anthropic-ai/sdk";
import { expect, it, vi } from "vitest";
import type { AiRequestLedger } from "@/lib/ai-costs/store";
import type {
  BeginAiRequest,
  FinishAiRequest,
  ObserveAiRequest,
} from "@/lib/ai-costs/types";
import { createTrackedMessage } from "./tracked-message";

function fixture() {
  const starts: BeginAiRequest[] = [],
    finishes: FinishAiRequest[] = [],
    observations: ObserveAiRequest[] = [];
  const ledger: AiRequestLedger = {
    begin: vi.fn(async (input) => {
      starts.push(input);
      return input.id;
    }),
    observe: vi.fn(async (input) => {
      observations.push(input);
      return true;
    }),
    finish: vi.fn(async (input) => {
      finishes.push(input);
      return true;
    }),
  };
  return { ledger, starts, finishes, observations };
}
const input = {
  apiKey: "synthetic-key",
  context: { leadId: "10000000-0000-4000-8000-000000000001" },
  stage: "bank_parse" as const,
  params: {
    model: "claude-opus-5",
    max_tokens: 64000,
    messages: [{ role: "user", content: "synthetic" }],
  } satisfies Anthropic.MessageStreamParams,
};

/** Real SDK events, never a mock of the client lifecycle under test. */
function sse(id = "req_ok", stop = "end_turn", interrupted = false) {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        model: "claude-opus-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 1000,
          output_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation: null,
          service_tier: "standard",
          inference_geo: "global",
          server_tool_use: null,
        },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "{}" },
    },
    { type: "content_block_stop", index: 0 },
    ...(interrupted
      ? []
      : [
          {
            type: "message_delta",
            delta: { stop_reason: stop, stop_sequence: null },
            usage: { output_tokens: 100 },
          },
          { type: "message_stop" },
        ]),
  ];
  return new Response(
    events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream", "request-id": id } },
  );
}
it.each(["end_turn", "refusal", "max_tokens"])(
  "captures final usage before interpreting %s",
  async (stop) => {
    const f = fixture();
    const fetch = vi.fn(async () => {
      expect(f.starts).toHaveLength(1);
      return sse("req_ok", stop);
    });
    const message = await createTrackedMessage(input, {
      ledger: f.ledger,
      fetch,
    });
    expect(message.stop_reason).toBe(stop);
    expect(f.finishes).toHaveLength(1);
    expect(f.finishes[0]).toMatchObject({
      state: "completed",
      quote: { status: "priced", costNanoUsd: "7500000" },
    });
    expect(f.observations[0].providerRequestId).toBe("req_ok");
  },
);
it("records a failed SDK retry separately without changing the payload", async () => {
  const f = fixture();
  let count = 0;
  const fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ ...input.params, stream: true });
    return count++ === 0
      ? new Response(
          '{"type":"error","error":{"type":"api_error","message":"fixture"}}',
          {
            status: 500,
            headers: { "retry-after": "0", "request-id": "req_retry" },
          },
        )
      : sse();
  }) as typeof globalThis.fetch;
  await createTrackedMessage(input, { ledger: f.ledger, fetch });
  expect(f.starts.map((x) => x.attemptNumber)).toEqual([0, 1]);
  expect(new Set(f.starts.map((x) => x.operationId)).size).toBe(1);
  expect(f.finishes.map((x) => x.quote.status)).toEqual([
    "unavailable",
    "priced",
  ]);
});
it("never dispatches when the pending ledger insert fails", async () => {
  const f = fixture();
  vi.mocked(f.ledger.begin).mockRejectedValue(
    new Error("AI cost tracking unavailable"),
  );
  const fetch = vi.fn();
  await expect(
    createTrackedMessage(input, { ledger: f.ledger, fetch }),
  ).rejects.toThrow("AI cost tracking unavailable");
  expect(fetch).not.toHaveBeenCalled();
  expect(f.ledger.begin).toHaveBeenCalledTimes(1);
});
it("preserves a completed response when finalisation throws", async () => {
  const f = fixture();
  vi.mocked(f.ledger.finish).mockRejectedValue(new Error("private failure"));
  const fetch = vi.fn(async () => sse());
  expect(
    (await createTrackedMessage(input, { ledger: f.ledger, fetch })).id,
  ).toBe("msg_fixture");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("keeps interrupted streams unknown and does not resend", async () => {
  const f = fixture();
  const fetch = vi.fn(async () => sse("req_cut", "end_turn", true));
  await expect(
    createTrackedMessage(input, { ledger: f.ledger, fetch }),
  ).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(f.finishes[0]).toMatchObject({
    state: "failed",
    usage: null,
    quote: { status: "unavailable" },
  });
});
it("retains default network retry count and unknown cost", async () => {
  const f = fixture();
  const fetch = vi.fn(async () => {
    throw new Error("network unavailable");
  });
  await expect(
    createTrackedMessage(input, { ledger: f.ledger, fetch }),
  ).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(f.finishes).toHaveLength(3);
  expect(f.finishes.every((x) => x.usage === null)).toBe(true);
}, 15000);
it("isolates attribution for interleaved operations", async () => {
  const f = fixture();
  let release: (value: Response) => void = () => {};
  const first = createTrackedMessage(input, {
    ledger: f.ledger,
    fetch: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  const other = {
    ...input,
    context: { leadId: "10000000-0000-4000-8000-000000000002" },
  };
  await createTrackedMessage(other, {
    ledger: f.ledger,
    fetch: async () => sse("req_second"),
  });
  release(sse("req_first"));
  await first;
  expect(f.finishes.map((x) => x.id)).toEqual([f.starts[1].id, f.starts[0].id]);
  expect(f.starts.map((x) => x.context.leadId)).toEqual([
    input.context.leadId,
    other.context.leadId,
  ]);
});
it("keeps a missing provider ID absent and malformed final usage unpriced", async () => {
  const f = fixture();
  const response = sse();
  const text = (await response.text()).replace(
    '"input_tokens":1000',
    '"input_tokens":-1',
  );
  await createTrackedMessage(input, {
    ledger: f.ledger,
    fetch: async () =>
      new Response(text, { headers: { "content-type": "text/event-stream" } }),
  });
  expect(f.observations[0].providerRequestId).toBeNull();
  expect(f.finishes[0]).toMatchObject({
    usage: null,
    quote: { status: "unavailable" },
  });
});
it("does not send a request with invalid lead attribution", async () => {
  const f = fixture();
  const fetch = vi.fn();
  await expect(
    createTrackedMessage(
      { ...input, context: { leadId: "invalid" } },
      { ledger: f.ledger, fetch },
    ),
  ).rejects.toThrow("AI cost attribution unavailable");
  expect(f.starts).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});
