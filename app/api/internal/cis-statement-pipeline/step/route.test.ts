import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  queueEnabled: false,
  enqueue: vi.fn(),
  background: vi.fn(),
}));
vi.mock("@/config/auto-pipeline", () => ({
  AUTO_PIPELINE_ENABLED: true,
  isDurableStatementQueueEnabled: () => h.queueEnabled,
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => (key === "PIPELINE_TOKEN" ? "secret" : undefined),
}));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: h.enqueue,
}));
vi.mock("@/lib/bank-statements/pipeline-scheduler", () => ({
  scheduleBackground: h.background,
}));
vi.mock("@/lib/cis-documents/pipeline-runner", () => ({
  advanceCisPipeline: vi.fn(),
}));

import { POST } from "./route";

beforeEach(() => {
  h.queueEnabled = true;
  h.enqueue.mockReset().mockResolvedValue(true);
  h.background.mockReset();
});

it("moves an authenticated in-flight CIS hop onto the durable Queue", async () => {
  const documentId = "11111111-2222-3333-4444-555555555555";
  const response = await POST(
    new Request(
      "https://quibo.co.uk/api/internal/cis-statement-pipeline/step",
      {
        method: "POST",
        headers: {
          authorization: "Bearer secret",
          "content-type": "application/json",
        },
        body: JSON.stringify({ documentId, hop: 2 }),
      },
    ),
  );
  expect(response.status).toBe(202);
  expect(h.enqueue).toHaveBeenCalledWith({
    version: 1,
    kind: "cis_document",
    documentId,
    hop: 2,
  });
  expect(h.background).not.toHaveBeenCalled();
});
