import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  enqueue: vi.fn(),
  fetch: vi.fn(),
  queueEnabled: true,
  cisEnabled: false,
  prepare: vi.fn(),
}));
vi.mock("@/config/auto-pipeline", () => ({
  AUTO_PIPELINE_ENABLED: true,
  CIS_PIPELINE_STEP_PATH: "/api/internal/cis-statement-pipeline/step",
  isDurableStatementQueueEnabled: () => h.queueEnabled,
  isCisAiAdmissionEnabled: () => h.cisEnabled,
}));
vi.mock("./pipeline-queue", () => ({
  prepareCisPipelineDispatch: h.prepare,
}));
vi.mock("@/lib/env", () => ({ readEnv: () => undefined }));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: h.enqueue,
}));
vi.mock("@/lib/pipeline/base-url", () => ({
  getPipelineBaseUrl: async () => "https://staging.example",
}));

import { kickOffCisStatementPipeline } from "./pipeline-kickoff";

it("starts CIS on Queue without requiring the legacy HTTP bearer", async () => {
  h.cisEnabled = false;
  h.enqueue.mockResolvedValue(true);
  h.fetch.mockReset();
  vi.stubGlobal("fetch", h.fetch);
  await kickOffCisStatementPipeline("11111111-1111-4111-8111-111111111111");
  expect(h.enqueue).toHaveBeenCalledWith({
    version: 1,
    kind: "cis_document",
    documentId: "11111111-1111-4111-8111-111111111111",
    hop: 0,
  });
  expect(h.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("keeps controlled CIS kickoff durable when its first dispatch is delayed", async () => {
  h.cisEnabled = true;
  h.prepare.mockResolvedValueOnce({ kind: "waiting" });
  h.enqueue.mockClear();
  await kickOffCisStatementPipeline("11111111-1111-4111-8111-111111111111");
  expect(h.prepare).toHaveBeenCalledWith(
    "11111111-1111-4111-8111-111111111111",
    0,
  );
  expect(h.enqueue).not.toHaveBeenCalled();
  h.prepare.mockResolvedValueOnce({ kind: "ready", hop: 0 });
  await kickOffCisStatementPipeline("11111111-1111-4111-8111-111111111111");
  expect(h.enqueue).toHaveBeenCalledTimes(1);
  h.cisEnabled = false;
});
