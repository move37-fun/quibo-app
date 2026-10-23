import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  fetch: vi.fn(),
  record: vi.fn(),
  finish: vi.fn(),
  runStatementAiStep: vi.fn(),
  enqueue: vi.fn(),
  cancelAdmission: vi.fn(),
  claim: vi.fn(),
  retireDue: vi.fn(),
  blockDue: vi.fn(),
  cisEnabled: false,
  dailyGlobal: 9,
  dailyLead: 9,
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));

vi.mock("@/config/ai-parse", () => ({ AI_PARSE_ENABLED: true }));
vi.mock("@/config/auto-pipeline", () => ({
  AUTO_PIPELINE_ENABLED: true,
  CIS_PIPELINE_STEP_PATH: "/api/internal/cis-statement-pipeline/step",
  isCisAiAdmissionEnabled: () => mocks.cisEnabled,
}));
vi.mock("@/lib/pipeline/ai-transmission-guard", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/pipeline/ai-transmission-guard")
  >()),
  cancelUnusedAiAdmission: mocks.cancelAdmission,
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    const env: Record<string, string> = {
      BASE_URL: "http://localhost:3000",
      PIPELINE_TOKEN: "synthetic-pipeline-token",
      ANTHROPIC_API_KEY: "synthetic-api-key",
    };
    return env[key];
  },
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: async () => true }));
vi.mock("@/lib/ai-testing/prompts", () => ({
  resolveLivePromptVersion: async (kind: string) => ({
    id: kind,
    kind,
    text: "synthetic prompt",
  }),
}));
vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: async () => "https://storage.example/synthetic.pdf",
}));
vi.mock("./parse-target", () => ({
  getCisParseTarget: async () => ({
    ok: true,
    target: {
      documentId: "synthetic-document",
      leadId: "synthetic-lead",
      files: [
        {
          name: "synthetic.pdf",
          id: "11111111-1111-4111-8111-111111111111",
          sha256: "a".repeat(64),
          batchId: "synthetic-batch",
          path: "synthetic.pdf",
          type: "application/pdf",
        },
      ],
    },
  }),
}));
vi.mock("@/lib/pipeline/ai-step-deadline", () => ({
  runStatementAiStep: (input: unknown) => mocks.runStatementAiStep(input),
}));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: (message: unknown) => mocks.enqueue(message),
}));
vi.mock("./pipeline-queue", () => ({
  retireCisPipelineWork: (id: string) => mocks.retireDue(id),
  blockCisPipelineWork: (id: string) => mocks.blockDue(id),
  markCisPipelineNext: vi.fn(),
}));
vi.mock("./parsed-store", () => ({
  getParsedCisStatementsForDocument: async () => [],
  recordParsedCisStatement: mocks.record,
}));
vi.mock("./pipeline-lease", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pipeline-lease")>()),
  readCisPipelineActivity: async () => ({ rowCount: 9, liveClaim: null }),
  readCisPipelineDailyCounts: async () => ({
    lead: mocks.dailyLead,
    global: mocks.dailyGlobal,
  }),
  claimCisPipelineFile: (input: unknown) => mocks.claim(input),
  finishCisPipelineStep: mocks.finish,
}));
vi.mock("@/lib/anthropic/parse-statement", () => ({
  PARSE_MODEL: "synthetic-model",
  sendCisStatementForParse: vi.fn(async () => ({
    ok: true,
    text: JSON.stringify({
      contractorName: "Synthetic Contractor",
      employerRef: null,
      periodEnd: "2025-04-30",
      grossAmountPaid: "1000.00",
      costOfMaterials: "0.00",
      amountLiableToDeduction: "1000.00",
      deductionRate: "20",
      amountDeducted: "200.00",
      unreadable: [],
    }),
    usage: { inputTokens: 1, outputTokens: 1 },
  })),
}));

import { advanceCisPipeline, advanceCisQueueStep } from "./pipeline-runner";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cisEnabled = false;
  mocks.dailyGlobal = 9;
  mocks.dailyLead = 9;
  mocks.claim.mockResolvedValue({ kind: "claimed", claim: { id: "claim" } });
  mocks.cancelAdmission.mockResolvedValue(undefined);
  mocks.retireDue.mockResolvedValue(undefined);
  mocks.blockDue.mockResolvedValue(undefined);
  mocks.headers.mockRejectedValue(new Error("No request"));
  mocks.record.mockResolvedValue(true);
  mocks.enqueue.mockResolvedValue(true);
  mocks.runStatementAiStep.mockImplementation(
    async (input: { work: (signal: AbortSignal) => Promise<unknown> }) => ({
      kind: "completed",
      value: await input.work(new AbortController().signal),
    }),
  );
  mocks.fetch.mockImplementation(async (url: string) =>
    url.startsWith("https://storage.example")
      ? new Response("synthetic-pdf", {
          headers: { "content-type": "application/pdf" },
        })
      : Response.json({ scheduled: true }),
  );
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("CIS pipeline chain continuation", () => {
  it("ignores only the global CIS step stop under its gate and passes the reserved permit to the send", async () => {
    mocks.cisEnabled = true;
    mocks.dailyGlobal = 600;
    await expect(
      advanceCisQueueStep({ documentId: "synthetic-document", hop: 0 }),
    ).resolves.toBe("next");
    expect(
      vi.mocked(
        (await import("@/lib/anthropic/parse-statement"))
          .sendCisStatementForParse,
      ),
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        costContext: expect.objectContaining({ admissionId: "claim" }),
      }),
    );
    expect(mocks.cancelAdmission).toHaveBeenCalledWith("claim");
  });
  it("lets the atomic claim record a durable pause at the lead cap", async () => {
    mocks.cisEnabled = true;
    mocks.dailyLead = 90;
    mocks.claim.mockResolvedValue({
      kind: "paused",
      retryAt: "2026-10-23T00:00:00.000Z",
    });
    await expect(
      advanceCisQueueStep({ documentId: "synthetic-document", hop: 0 }),
    ).resolves.toBe("done");
    expect(mocks.claim).toHaveBeenCalledOnce();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("queues the next CIS step without an HTTP self-hop", async () => {
    await expect(
      advanceCisQueueStep({ documentId: "synthetic-document", hop: 2 }),
    ).resolves.toBe("next");
    expect(mocks.enqueue).toHaveBeenCalledWith({
      version: 1,
      kind: "cis_document",
      documentId: "synthetic-document",
      hop: 3,
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("holds an uncertain model outcome without dispatching a successor", async () => {
    mocks.cisEnabled = true;
    mocks.runStatementAiStep.mockResolvedValue({ kind: "needs_review" });
    await advanceCisPipeline({ documentId: "synthetic-document", hop: 0 });
    expect(mocks.finish).toHaveBeenCalledWith("claim", "held", "uncertain_ai");
    expect(mocks.blockDue).toHaveBeenCalledWith("synthetic-document");
    expect(mocks.retireDue).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("dispatches the next local file with reset depth and incremented hop after persisting the result", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await advanceCisPipeline({
      documentId: "synthetic-document",
      hop: 9,
      chainDepth: 9,
    });

    expect(
      vi.mocked(
        (await import("@/lib/anthropic/parse-statement"))
          .sendCisStatementForParse,
      ),
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        costContext: expect.objectContaining({
          leadId: "synthetic-lead",
          batchId: "synthetic-batch",
        }),
      }),
    );
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "reconciled" }),
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    const [url, options] = mocks.fetch.mock.calls[1];
    expect(url).toBe(
      "http://localhost:3000/api/internal/cis-statement-pipeline/step",
    );
    expect(JSON.parse(options.body)).toEqual({
      documentId: "synthetic-document",
      hop: 10,
      chainDepth: 0,
    });
    expect(mocks.record.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.fetch.mock.invocationCallOrder[1],
    );
  });

  it("persists the production result and leaves the next file to its sweep", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await advanceCisPipeline({
      documentId: "synthetic-document",
      hop: 9,
      chainDepth: 9,
    });

    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "reconciled" }),
    );
    expect(mocks.finish).toHaveBeenCalledWith(
      "claim",
      "succeeded",
      "reconciled",
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the submission cap in local development before reading or transmitting a file", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await advanceCisPipeline({
      documentId: "synthetic-document",
      hop: 30,
      chainDepth: 0,
    });

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });
});

it("keeps CIS background hops on the originating dev port", async () => {
  vi.stubEnv("NODE_ENV", "development");
  mocks.headers.mockResolvedValue(new Headers({ host: "localhost:4128" }));
  mocks.record.mockImplementationOnce(async () => {
    mocks.headers.mockRejectedValue(new Error("Request ended"));
    return true;
  });
  await advanceCisPipeline({
    documentId: "synthetic-document",
    hop: 9,
    chainDepth: 9,
  });
  expect(mocks.headers).toHaveBeenCalledOnce();
  expect(mocks.fetch.mock.calls[1][0]).toBe(
    "http://localhost:4128/api/internal/cis-statement-pipeline/step",
  );
});
