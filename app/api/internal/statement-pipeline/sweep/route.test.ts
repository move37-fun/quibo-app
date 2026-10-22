import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ readEnv: vi.fn() }));
vi.mock("@/lib/bank-statements/pipeline-lease", () => ({
  listStalledPipelineBatches: vi.fn(),
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({
  resumeBatch: vi.fn(),
}));
const queue = vi.hoisted(() => ({ enabled: false, recover: vi.fn() }));
vi.mock("@/lib/pipeline/recovery", () => ({
  recoverExpiredStatementWork: queue.recover,
}));
vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  AUTO_PIPELINE_ENABLED: true,
  isDurableStatementQueueEnabled: () => queue.enabled,
}));

import { MAX_PIPELINE_RESUMES_PER_SWEEP } from "@/config/auto-pipeline";
import { listStalledPipelineBatches } from "@/lib/bank-statements/pipeline-lease";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { readEnv } from "@/lib/env";
import { POST } from "./route";

const mockEnv = vi.mocked(readEnv);
const mockList = vi.mocked(listStalledPipelineBatches);
const mockResume = vi.mocked(resumeBatch);

const TOKEN = "s3cret-pipeline-token";

const post = (auth = `Bearer ${TOKEN}`) =>
  POST(
    new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
      method: "POST",
      headers: { authorization: auth },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  queue.enabled = false;
  queue.recover.mockResolvedValue({ held: 2, enqueued: 3 });
  mockEnv.mockImplementation((key) =>
    key === "PIPELINE_TOKEN" ? TOKEN : undefined,
  );
  mockList.mockResolvedValue([]);
  mockResume.mockResolvedValue({ kind: "dispatched", hop: 1 });
});

describe("POST /api/internal/statement-pipeline/sweep", () => {
  it("reconciles uncertain work and queues both document families", async () => {
    queue.enabled = true;
    const res = await post();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      held: 2,
      enqueued: 3,
    });
    expect(queue.recover).toHaveBeenCalledOnce();
    expect(mockList).not.toHaveBeenCalled();
  });
  it("refuses a request with no bearer token", async () => {
    const res = await post("");
    expect(res.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("refuses a wrong bearer token", async () => {
    const res = await post("Bearer nope");
    expect(res.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("is LOCKED, not open, when PIPELINE_TOKEN is unset", async () => {
    mockEnv.mockReturnValue(undefined);

    const res = await post("Bearer anything");

    expect(res.status).toBe(401);
  });

  it("reads its OWN secret, never another door's", async () => {
    // Revoking one bearer door must never close another.
    await post();

    expect(mockEnv).toHaveBeenCalledWith("PIPELINE_TOKEN");
    expect(mockEnv).not.toHaveBeenCalledWith("CIS_OPS_TOKEN");
    expect(mockEnv).not.toHaveBeenCalledWith("LEAD_FORM_TOKEN");
  });

  it("reports a sweep that found nothing", async () => {
    const res = await post();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      candidates: 0,
      resumed: 0,
      idle: 0,
      blocked: 0,
    });
  });

  it("resumes each candidate and counts the outcomes", async () => {
    mockList.mockResolvedValue(["a", "b", "c"]);
    mockResume
      .mockResolvedValueOnce({ kind: "dispatched", hop: 4 })
      .mockResolvedValueOnce({ kind: "idle", reason: "nothing_to_do" })
      .mockResolvedValueOnce({ kind: "blocked", reason: "hop_ceiling" });

    const res = await post();

    await expect(res.json()).resolves.toEqual({
      ok: true,
      candidates: 3,
      resumed: 1,
      idle: 1,
      blocked: 1,
    });
  });

  it("never resumes more than the per-sweep ceiling", async () => {
    const many = Array.from(
      { length: MAX_PIPELINE_RESUMES_PER_SWEEP + 5 },
      (_, i) => `batch-${i}`,
    );
    mockList.mockResolvedValue(many);

    const res = await post();

    expect(mockResume).toHaveBeenCalledTimes(MAX_PIPELINE_RESUMES_PER_SWEEP);
    // `candidates` reports what was FOUND, not what was attempted — otherwise a
    // backlog larger than the ceiling would be invisible in the run's own output.
    await expect(res.json()).resolves.toMatchObject({
      candidates: many.length,
      resumed: MAX_PIPELINE_RESUMES_PER_SWEEP,
    });
  });

  it("takes the candidates in order, most recently stalled first", async () => {
    mockList.mockResolvedValue(["newest", "older"]);

    await post();

    expect(mockResume.mock.calls.map(([id]) => id)).toEqual([
      "newest",
      "older",
    ]);
  });

  it("answers 503 when the candidate scan could not run", async () => {
    // Distinct from "found nothing". A green run reporting zero candidates over an
    // unreadable table would be the silence this route exists to remove.
    mockList.mockResolvedValue(null);

    const res = await post();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      error: "scan_failed",
    });
  });

  it("reads nothing from the request body", async () => {
    // A sweep that could be TOLD which batch to resume would let a forged request
    // choose which customer's document to re-transmit.
    const res = await POST(
      new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ batchId: "attacker-chosen" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockResume).not.toHaveBeenCalledWith("attacker-chosen");
  });
});

describe("POST /api/internal/statement-pipeline/sweep with automation off", () => {
  it("404s for a good token", async () => {
    vi.resetModules();
    vi.doMock("@/config/auto-pipeline", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
      AUTO_PIPELINE_ENABLED: false,
    }));
    const { POST: gated } = await import("./route");

    const res = await gated(
      new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );

    expect(res.status).toBe(404);
  });

  it("still answers 401 first for a bad token, so the 404 is no flag oracle", async () => {
    // The step route's ordering, for the step route's reason: a 401/404 pair
    // readable by someone with no credential would report whether automation is on.
    vi.resetModules();
    vi.doMock("@/config/auto-pipeline", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
      AUTO_PIPELINE_ENABLED: false,
    }));
    const { POST: gated } = await import("./route");

    const res = await gated(
      new Request("https://quibo.co.uk/api/internal/statement-pipeline/sweep", {
        method: "POST",
        headers: { authorization: "Bearer nope" },
      }),
    );

    expect(res.status).toBe(401);
  });
});
