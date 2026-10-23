import type Anthropic from "@anthropic-ai/sdk";
import { beforeEach, expect, it, vi } from "vitest";
import type { AiRequestLedger } from "@/lib/ai-costs/store";
import { anthropicSse } from "@/test/helpers/anthropic-sse";

const state = vi.hoisted(() => ({
  prepare: vi.fn(),
  begin: vi.fn(),
  guardedBegin: vi.fn(),
  cancel: vi.fn(),
  cisEnabled: false,
}));
vi.mock("@/config/auto-pipeline", () => ({
  isBankCardAiAdmissionEnabled: () => true,
  isCisAiAdmissionEnabled: () => state.cisEnabled,
  AI_STEP_DEADLINE_MS: 720_000,
}));
vi.mock("@/lib/pipeline/ai-transmission-guard", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("@/lib/pipeline/ai-transmission-guard")
    >();
  return {
    ...original,
    prepareAiAdmission: state.prepare,
    beginControlledAiRequest: state.begin,
    beginGuardedStatementRequest: state.guardedBegin,
    cancelUnusedAiAdmission: state.cancel,
  };
});

import { AiAdmissionError } from "@/lib/pipeline/ai-transmission-guard";
import { createTrackedMessage } from "./tracked-message";

const context = {
  leadId: "10000000-0000-4000-8000-000000000001",
  batchId: "20000000-0000-4000-8000-000000000001",
  documentId: "30000000-0000-4000-8000-000000000001",
};
const params = {
  model: "claude-opus-5",
  max_tokens: 64000,
  messages: [{ role: "user", content: "synthetic" }],
} satisfies Anthropic.MessageStreamParams;
const ledger: AiRequestLedger = {
  begin: vi.fn(async () => "unused"),
  observe: vi.fn(async () => true),
  finish: vi.fn(async () => true),
};

beforeEach(() => {
  state.cisEnabled = false;
  state.prepare.mockReset().mockResolvedValue(undefined);
  state.begin.mockReset().mockResolvedValue(undefined);
  state.guardedBegin.mockReset().mockResolvedValue("begun");
  state.cancel.mockReset().mockResolvedValue(undefined);
  vi.mocked(ledger.begin).mockClear();
});

it("withholds the physical request when all permits are busy", async () => {
  state.prepare.mockRejectedValue(new AiAdmissionError("waiting_capacity"));
  const fetch = vi.fn();
  await expect(
    createTrackedMessage(
      {
        apiKey: "synthetic",
        context,
        stage: "bank_parse",
        params,
        parseSha256: "a".repeat(64),
      },
      { ledger, fetch },
    ),
  ).rejects.toMatchObject({ outcome: "waiting_capacity" });
  expect(fetch).not.toHaveBeenCalled();
  expect(state.begin).not.toHaveBeenCalled();
  expect(state.cancel).toHaveBeenCalledTimes(1);
});

it("releases a prepared request if the guarded ledger begin refuses it", async () => {
  state.begin.mockRejectedValue(new AiAdmissionError("needs_review"));
  const fetch = vi.fn();
  await expect(
    createTrackedMessage(
      {
        apiKey: "synthetic",
        context,
        stage: "bank_parse",
        params,
        parseSha256: "a".repeat(64),
      },
      { ledger, fetch },
    ),
  ).rejects.toMatchObject({ outcome: "needs_review" });
  expect(fetch).not.toHaveBeenCalled();
  expect(state.cancel).toHaveBeenCalledTimes(1);
});

it("uses the claim's prepared permit and sends once after guarded begin", async () => {
  const fetch = vi.fn(async () => anthropicSse());
  const admissionId = "40000000-0000-4000-8000-000000000001";
  await createTrackedMessage(
    {
      apiKey: "synthetic",
      context: { ...context, admissionId },
      stage: "bank_parse",
      params,
      parseSha256: "a".repeat(64),
    },
    { ledger, fetch },
  );
  expect(state.prepare).not.toHaveBeenCalled();
  expect(state.begin).toHaveBeenCalledWith(
    expect.objectContaining({ id: admissionId }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(ledger.begin).not.toHaveBeenCalled();
});

it("does not retry a controlled category request after a provider error", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        '{"type":"error","error":{"type":"api_error","message":"synthetic"}}',
        { status: 500, headers: { "retry-after": "0" } },
      ),
  );
  await expect(
    createTrackedMessage(
      {
        apiKey: "synthetic",
        context: { leadId: context.leadId, batchId: context.batchId },
        stage: "merchant_category",
        params: { ...params, max_tokens: 16000 },
      },
      { ledger, fetch },
    ),
  ).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("leaves CIS on its existing guarded send path while bank/card admission is enabled", async () => {
  const fetch = vi.fn(async () => anthropicSse());
  await createTrackedMessage(
    {
      apiKey: "synthetic",
      context,
      stage: "cis_parse",
      params,
      parseSha256: "b".repeat(64),
      maxRetries: 0,
    },
    { ledger, fetch },
  );
  expect(state.prepare).not.toHaveBeenCalled();
  expect(state.begin).not.toHaveBeenCalled();
  expect(state.guardedBegin).toHaveBeenCalledWith(
    expect.objectContaining({ stage: "cis_parse", sha256: "b".repeat(64) }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("gives CIS one controlled physical send only after its own gate is enabled", async () => {
  state.cisEnabled = true;
  const fetch = vi.fn(async () => anthropicSse());
  await createTrackedMessage(
    {
      apiKey: "synthetic",
      context,
      stage: "cis_parse",
      params,
      parseSha256: "c".repeat(64),
    },
    { ledger, fetch },
  );
  expect(state.prepare).toHaveBeenCalledTimes(1);
  expect(state.prepare).toHaveBeenCalledWith(
    expect.objectContaining({ stage: "cis_parse", maxTokens: 64000 }),
  );
  expect(state.begin).toHaveBeenCalledWith(
    expect.objectContaining({ stage: "cis_parse", sha256: "c".repeat(64) }),
  );
  expect(state.guardedBegin).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
