import { afterEach, expect, it, vi } from "vitest";

const assess = vi.hoisted(() => vi.fn());
vi.mock("./ai-transmission-guard", () => ({
  assessStatementTransmission: assess,
}));

import {
  AI_STEP_DEADLINE_MS,
  PIPELINE_LEASE_TTL_MS,
} from "@/config/auto-pipeline";
import { runStatementAiStep } from "./ai-step-deadline";

const identity = {
  documentId: "11111111-1111-4111-8111-111111111111",
  leadId: "22222222-2222-4222-8222-222222222222",
  family: "bank" as const,
  sha256: "a".repeat(64),
  claimId: "33333333-3333-4333-8333-333333333333",
};
afterEach(() => {
  vi.useRealTimers();
  assess.mockReset();
});

it("aborts a slow AI step at 12 minutes and holds an uncertain request before the 14-minute lease", async () => {
  vi.useFakeTimers();
  assess.mockResolvedValue("needs_review");
  let signal: AbortSignal | undefined;
  const pending = runStatementAiStep({
    ...identity,
    hasSavedResult: async () => false,
    work: async (s) => {
      signal = s;
      return new Promise<never>((_resolve, reject) =>
        s.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    },
  });
  await vi.advanceTimersByTimeAsync(AI_STEP_DEADLINE_MS);
  await expect(pending).resolves.toEqual({ kind: "needs_review" });
  expect(signal?.aborted).toBe(true);
  expect(AI_STEP_DEADLINE_MS).toBeLessThan(PIPELINE_LEASE_TTL_MS);
});

it("holds a completed model response when result persistence failed", async () => {
  assess.mockResolvedValue("needs_review");
  await expect(
    runStatementAiStep({
      ...identity,
      hasSavedResult: async () => false,
      work: async () => "model result",
    }),
  ).resolves.toEqual({ kind: "needs_review" });
});

it("keeps a safely persisted parse even if claim release later fails", async () => {
  assess.mockResolvedValue("already_done");
  await expect(
    runStatementAiStep({
      ...identity,
      hasSavedResult: async () => true,
      work: async () => "saved",
    }),
  ).resolves.toEqual({ kind: "completed", value: "saved" });
});

it("propagates a proven pre-transmission failure for bounded retry", async () => {
  assess.mockResolvedValue("safe_to_send");
  await expect(
    runStatementAiStep({
      ...identity,
      hasSavedResult: async () => false,
      work: async () => {
        throw new Error("preflight");
      },
    }),
  ).rejects.toThrow("preflight");
});
