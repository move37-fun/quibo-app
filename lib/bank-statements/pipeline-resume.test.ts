vi.mock("./customer-processing", () => ({
  readCustomerProcessing: async () => ({
    retries: [],
    readingIndices: [],
    live: false,
    attemptCount: 0,
    sortingActive: false,
    queueState: null,
  }),
  statusesWithRequestedRetries: (statuses: unknown) => statuses,
}));
vi.mock("./pipeline-queue", () => ({
  preparePipelineDispatch: async () => ({ kind: "ready" }),
  retirePipelineBatch: async () => {},
}));

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STALL_AFTER_MS,
} from "@/config/auto-pipeline";
import type { ParsedStatementRecord } from "./parsed-store";

vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  AUTO_PIPELINE_ENABLED: true,
}));
vi.mock("./pipeline-lease", () => ({ readBatchClaimActivity: vi.fn() }));
vi.mock("./pipeline-runner", () => ({ dispatchNextHop: vi.fn() }));
vi.mock("./parsed-store", () => ({ getParsedStatementsForBatch: vi.fn() }));
vi.mock("./proposal-store", () => ({ getProposalsForBatch: vi.fn() }));
vi.mock("./store", () => ({ getBankStatementStore: vi.fn() }));
vi.mock("@/lib/env", () => ({ readEnv: vi.fn() }));
const queue = vi.hoisted(() => ({ enqueue: vi.fn(), assess: vi.fn() }));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: queue.enqueue,
}));
vi.mock("@/lib/pipeline/ai-transmission-guard", () => ({
  assessStatementTransmission: queue.assess,
}));

import { readEnv } from "@/lib/env";
import { getParsedStatementsForBatch } from "./parsed-store";
import { readBatchClaimActivity } from "./pipeline-lease";
import { resumeBatch } from "./pipeline-resume";
import { dispatchNextHop } from "./pipeline-runner";
import { getProposalsForBatch } from "./proposal-store";
import { getBankStatementStore } from "./store";

const BATCH = "44444444-4444-4444-4444-444444444444";
const LEAD = "55555555-5555-5555-5555-555555555555";

const mockActivity = vi.mocked(readBatchClaimActivity);
const mockDispatch = vi.mocked(dispatchNextHop);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockProposals = vi.mocked(getProposalsForBatch);
const mockStore = vi.mocked(getBankStatementStore);
const mockEnv = vi.mocked(readEnv);

/** Long enough ago that the batch counts as quiet. */
const quiet = () =>
  new Date(Date.now() - PIPELINE_STALL_AFTER_MS - 1_000).toISOString();

/** `files` for a batch of `n` files, each with a path so it can be summarised. */
const batchWith = (n = 2) => ({
  id: BATCH,
  leadId: LEAD,
  uploadedAt: quiet(),
  files: Array.from({ length: n }, (_, i) => ({
    id: `11111111-1111-4111-8111-11111111111${i}`,
    sha256: "a".repeat(64),
    sourceType: "bank",
    name: `statement-${i}.pdf`,
    type: "application/pdf",
    size: 1,
    path: `${BATCH}/statement-${i}.pdf`,
  })),
});

const withBatchRead = (read: unknown) =>
  mockStore.mockReturnValue({
    readBatch: vi.fn().mockResolvedValue(read),
  } as unknown as ReturnType<typeof getBankStatementStore>);

/** `null` keeps its old meaning at the call sites: no such batch. */
const withBatch = (batch: unknown) =>
  withBatchRead(batch === null ? { kind: "absent" } : { kind: "found", batch });

/**
 * A row for file `index` that FAILED to reconcile.
 *
 * Deliberately the terminal state used throughout this file rather than a
 * hand-written "reconciling" statement: `summarizeParsedFiles` and the real
 * reconcilers are NOT mocked here, so a payload invented to look reconciling could
 * silently fail its gate and make a "nothing to do" assertion pass for the wrong
 * reason. `parsed: null` cannot reconcile under any gate, so `failed` is
 * unambiguous — and `nextStep` treats it as terminal, which is exactly what these
 * cases need to exercise.
 */
const failedRow = (index: number): ParsedStatementRecord =>
  ({
    batchId: BATCH,
    leadId: LEAD,
    filePath: `${BATCH}/statement-${index}.pdf`,
    outcome: "failed",
    reconCode: "closing_mismatch",
    sourceType: "bank",
    detail: "closing 918342 vs 918000",
    parsed: null,
    model: "m",
    usage: null,
    parsedAt: quiet(),
  }) as unknown as ParsedStatementRecord;

beforeEach(() => {
  vi.clearAllMocks();
  queue.enqueue.mockResolvedValue(true);
  queue.assess.mockResolvedValue("safe_to_send");
  // Configured by default; the "not configured" cases override this.
  mockEnv.mockImplementation((key) =>
    key === "BASE_URL"
      ? "https://staging.quibo.co.uk"
      : key === "PIPELINE_TOKEN"
        ? "tok"
        : undefined,
  );
  withBatch(batchWith());
  mockActivity.mockResolvedValue({
    rowCount: 1,
    liveClaim: false,
    lastActivityAt: quiet(),
  });
  mockParsed.mockResolvedValue([]);
  mockProposals.mockResolvedValue([]);
});

describe("resumeBatch", () => {
  it("checks uncertain evidence and enqueues a stalled batch without a legacy HTTP hop", async () => {
    mockEnv.mockImplementation((key) =>
      key === "DURABLE_STATEMENT_QUEUE_ENABLED" ? "true" : undefined,
    );
    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 1,
    });
    expect(queue.assess).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "11111111-1111-4111-8111-111111111110",
      }),
    );
    expect(queue.enqueue).toHaveBeenCalledWith({
      version: 1,
      kind: "bank_card_batch",
      batchId: BATCH,
      hop: 1,
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });
  it("dispatches the next hop when work is outstanding and nothing is live", async () => {
    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 1,
    });
    expect(mockDispatch).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 1,
      chainDepth: 0,
      leadId: LEAD,
      origin: "https://staging.quibo.co.uk",
    });
  });

  it("takes the hop from the claim row count, so the ceiling still bounds it", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 14,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 14,
    });
  });

  it("does nothing while a claim is live", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 3,
      liveClaim: true,
      lastActivityAt: new Date().toISOString(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "in_flight",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("dispatches when the lease has expired", async () => {
    // A crashed runner leaves outcome='claimed' past the TTL, which
    // readBatchClaimActivity reports as NOT live. advancePipeline expires it before
    // its own claim, and the retried insert is still protected by the unique index.
    mockActivity.mockResolvedValue({
      rowCount: 5,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({
      kind: "dispatched",
    });
  });

  it("does nothing while the last activity is still recent", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 2,
      liveClaim: false,
      lastActivityAt: new Date().toISOString(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "too_soon",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("dates a batch with no claim rows by its upload time", async () => {
    // The kickoff-never-ran case. Nothing has happened, so there is no activity to
    // measure from — and this is the case a watching customer needs most.
    mockActivity.mockResolvedValue({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "dispatched",
      hop: 0,
    });
  });

  it("will not resume a batch uploaded moments ago with no claim rows yet", async () => {
    mockActivity.mockResolvedValue({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });
    withBatch({ ...batchWith(), uploadedAt: new Date().toISOString() });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "too_soon",
    });
  });

  it("stops at the hop ceiling, without dispatching", async () => {
    mockActivity.mockResolvedValue({
      rowCount: MAX_PIPELINE_STEPS_PER_BATCH,
      liveClaim: false,
      lastActivityAt: quiet(),
    });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "hop_ceiling",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("is a no-op, not an error, when nextStep has nothing to run", async () => {
    // Every file terminal. A failed file is NEVER re-run — that is nextStep's rule,
    // inherited rather than restated here.
    withBatch(batchWith(1));
    mockParsed.mockResolvedValue([failedRow(0)]);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "nothing_to_do",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("dispatches for an unparsed file even when an earlier one failed", async () => {
    // nextStep's existing rule: outstanding parses come first, IN ORDER, even when
    // an earlier file has already failed. The failed file is never re-run.
    mockParsed.mockResolvedValue([failedRow(0)]);

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({
      kind: "dispatched",
    });
    expect(mockDispatch).toHaveBeenCalledTimes(1);
  });

  it("claims no dispatch when PIPELINE_TOKEN is unset", async () => {
    // A FLAG-ON, TRANSPORT-UNCONFIGURED environment — production's own state
    // between #512 and #516, and still what local dev, a fresh environment and a
    // rotated-away secret look like. `dispatchNextHop` returns void either way, so
    // without this branch the sweep would count resumes that never left and a
    // watched list would tell a subbie we had picked their batch back up when we
    // had not.
    mockEnv.mockImplementation((key) =>
      key === "BASE_URL" ? "https://quibo.co.uk" : undefined,
    );

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "not_configured",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("claims no dispatch when BASE_URL is unset", async () => {
    mockEnv.mockImplementation((key) =>
      key === "PIPELINE_TOKEN" ? "tok" : undefined,
    );

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "not_configured",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("does nothing when the activity read fails", async () => {
    mockActivity.mockResolvedValue(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "activity_unreadable",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("does nothing when there is genuinely no such batch", async () => {
    withBatch(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "batch_missing",
    });
  });

  it("reports a failed READ as batch_unreadable, not as a missing batch", async () => {
    // The sweep counts these, so conflating them would attribute a database read
    // failure to rows that had been deleted — two very different investigations
    // behind one number.
    withBatchRead({ kind: "unreadable", error: "fetch failed" });

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "batch_unreadable",
    });
  });

  it("does nothing when the parse state cannot be read", async () => {
    mockParsed.mockResolvedValue(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "state_unreadable",
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("does nothing when the proposal state cannot be read", async () => {
    mockProposals.mockResolvedValue(null);

    await expect(resumeBatch(BATCH)).resolves.toEqual({
      kind: "blocked",
      reason: "state_unreadable",
    });
  });

  it("checks the live claim before reading the batch at all", async () => {
    // The cheapest possible no: a live claim ends it before a batch is fetched.
    const readBatch = vi
      .fn()
      .mockResolvedValue({ kind: "found", batch: batchWith() });
    mockStore.mockReturnValue({ readBatch } as unknown as ReturnType<
      typeof getBankStatementStore
    >);
    mockActivity.mockResolvedValue({
      rowCount: 1,
      liveClaim: true,
      lastActivityAt: new Date().toISOString(),
    });

    await resumeBatch(BATCH);

    expect(readBatch).not.toHaveBeenCalled();
  });

  it("never throws, whatever the store does", async () => {
    mockStore.mockReturnValue({
      readBatch: vi.fn().mockRejectedValue(new Error("boom")),
    } as unknown as ReturnType<typeof getBankStatementStore>);

    await expect(resumeBatch(BATCH)).resolves.toMatchObject({
      kind: "blocked",
    });
  });
});

describe("resumeBatch with automation off", () => {
  it("does nothing at all", async () => {
    vi.resetModules();
    vi.doMock("@/config/auto-pipeline", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
      AUTO_PIPELINE_ENABLED: false,
    }));
    const { resumeBatch: gated } = await import("./pipeline-resume");

    await expect(gated(BATCH)).resolves.toEqual({
      kind: "idle",
      reason: "disabled",
    });
  });
});
