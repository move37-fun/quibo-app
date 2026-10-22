import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The step route is the trampoline's hinge, and ONE of its properties matters more
 * than all the rest: it responds BEFORE its work runs. That test is first, and it is
 * written so a reversed implementation fails it — see the comment on it.
 *
 * The rest is the auth and validation contract. `AUTO_PIPELINE_ENABLED` is driven by a
 * GETTER over hoisted state on the mocked config module, never by re-mocking readEnv:
 * the flag is a module-level const evaluated once at import, so a readEnv mock applied
 * afterwards changes nothing and the flag-off assertion would pass while proving
 * nothing. Same shape as the admin parse route's AI_PARSE_ENABLED mock.
 */
const h = vi.hoisted(() => ({
  autoEnabled: true,
  env: {} as Record<string, string | undefined>,
  advancePipeline: vi.fn(),
  scheduleBackground: vi.fn(),
  queueEnabled: false,
  enqueue: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/config/auto-pipeline", () => ({
  get AUTO_PIPELINE_ENABLED() {
    return h.autoEnabled;
  },
  isDurableStatementQueueEnabled: () => h.queueEnabled,
}));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: h.enqueue,
}));

vi.mock("@/lib/bank-statements/pipeline-runner", () => ({
  advancePipeline: (input: unknown) => h.advancePipeline(input),
}));

vi.mock("@/lib/bank-statements/pipeline-scheduler", () => ({
  scheduleBackground: (work: () => Promise<void>) => h.scheduleBackground(work),
}));

import { POST } from "./route";

const BATCH = "11111111-2222-3333-4444-555555555555";
const TOKEN = "pipeline-secret";

function requestWith(body: unknown, authorization?: string): Request {
  return new Request(
    "https://quibo.co.uk/api/internal/statement-pipeline/step",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify(body),
    },
  );
}

const authorizedRequest = (body: unknown) =>
  requestWith(body, `Bearer ${TOKEN}`);

/** The work handed to scheduleBackground on the last call, or null. */
let captured: (() => Promise<void>) | null = null;

beforeEach(() => {
  h.autoEnabled = true;
  h.queueEnabled = false;
  h.enqueue.mockReset().mockResolvedValue(true);
  h.env = { PIPELINE_TOKEN: TOKEN };
  captured = null;
  h.advancePipeline.mockReset().mockResolvedValue(undefined);
  h.scheduleBackground.mockReset().mockImplementation((work) => {
    captured = work;
    return true;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/internal/statement-pipeline/step", () => {
  it("enqueues an authenticated legacy hop when durable transport is enabled", async () => {
    h.queueEnabled = true;
    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 3 }));
    expect(response.status).toBe(202);
    expect(h.enqueue).toHaveBeenCalledWith({
      version: 1,
      kind: "bank_card_batch",
      batchId: BATCH,
      hop: 3,
    });
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });
  it("responds BEFORE the work runs", async () => {
    // THE MECHANISM'S ONE LOAD-BEARING PROPERTY. Hop N awaits hop N+1's headers, so
    // if this route ever does its work before responding, every hop nests inside its
    // predecessor and the whole chain collapses back into a single ~100s budget — the
    // exact 524 the per-file parse split was created to fix. That failure is invisible
    // to every other test in the suite: the pipeline still WORKS, just not for a batch
    // large enough to matter.
    //
    // WHY THIS BITES ON A REVERSAL: scheduleBackground is mocked to CAPTURE the work
    // and never call it. So the only way advancePipeline can have run by the time the
    // response is in hand is if the route called it directly instead of scheduling it.
    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 0 }));

    expect(response.status).toBe(202);
    expect(captured).not.toBeNull();
    expect(h.advancePipeline).not.toHaveBeenCalled(); // scheduled, not awaited

    // And the captured closure really is the work, so "not called yet" is not "never".
    await captured?.();
    expect(h.advancePipeline).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 0,
      chainDepth: 0,
    });
  });

  it("still answers 202 when there is no background context to run in", async () => {
    // Local dev and Vitest have no Cloudflare ctx. The hop is a no-op there, which is
    // correct — and it is LOGGED, so nobody debugs a chain that was never going to
    // run. A 500 here would make every local upload look broken.
    h.scheduleBackground.mockReturnValue(false);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 0 }));

    expect(response.status).toBe(202);
    expect(errorSpy).toHaveBeenCalled();
  });

  it.each([
    ["true when the work was scheduled", true],
    ["false when it was not", false],
  ])("reports `scheduled: %s` in the 202 body", async (_label, scheduled) => {
    // THE ONLY DETECTOR THE CALLER HAS. The route answers before doing any work, so
    // status alone cannot distinguish a hop that will run from one that was dropped —
    // and a dropped hop kills the chain silently, mid-batch, with a customer waiting.
    // dispatchNextHop alerts ops on `false`, so this field is load-bearing rather
    // than diagnostic decoration.
    h.scheduleBackground.mockReturnValue(scheduled);

    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 4 }));

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      batchId: BATCH,
      hop: 4,
      scheduled,
    });
  });

  it("404s when the flag is off", async () => {
    // 404 rather than 403: while automation is off the endpoint effectively does not
    // exist, which is how AI_PARSE_ENABLED gates its route too.
    h.autoEnabled = false;

    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 0 }));

    expect(response.status).toBe(404);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing header", undefined],
    ["a wrong token", "Bearer wrong-secret-xx"],
    ["a token with no Bearer prefix", TOKEN],
    ["an empty bearer token", "Bearer "],
  ])("401s on %s", async (_label, authorization) => {
    const response = await POST(
      requestWith({ batchId: BATCH, hop: 0 }, authorization),
    );

    expect(response.status).toBe(401);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });

  it("401s when PIPELINE_TOKEN is unset, rather than allowing", async () => {
    // Unset ⇒ LOCKED, not open — the from-lead-form precedent. An unset secret
    // meaning "no auth required" would leave this endpoint world-writable in exactly
    // the environment nobody configured, and what it drives is a customer's bank
    // statement reaching a third-party model.
    h.env.PIPELINE_TOKEN = undefined;

    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 0 }));

    expect(response.status).toBe(401);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });

  it("401s before it 404s, so an unauthenticated caller learns nothing", async () => {
    // The bearer check is FIRST. Answering 404 to an unauthenticated request while
    // the flag is off and 401 while it is on would turn the pair of statuses into a
    // flag oracle for anyone with no credential at all.
    h.autoEnabled = false;

    const response = await POST(requestWith({ batchId: BATCH, hop: 0 }));

    expect(response.status).toBe(401);
  });

  it.each([
    ["no batchId", { hop: 0 }],
    ["a non-uuid batchId", { batchId: "not-a-uuid", hop: 0 }],
    ["a missing hop", { batchId: BATCH }],
    ["a non-integer hop", { batchId: BATCH, hop: 1.5 }],
    ["a negative hop", { batchId: BATCH, hop: -1 }],
    ["a string hop", { batchId: BATCH, hop: "0" }],
  ])("400s on %s", async (_label, body) => {
    const response = await POST(authorizedRequest(body));

    expect(response.status).toBe(400);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });

  it("400s on a body that is not JSON at all", async () => {
    const response = await POST(
      new Request("https://quibo.co.uk/api/internal/statement-pipeline/step", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: "not json",
      }),
    );

    expect(response.status).toBe(400);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });

  it("does not accept a step or fileIndex from the body", async () => {
    // The step is derived server-side by nextStep. If the body could name it, a
    // forged or replayed request could choose WHICH customer document to
    // re-transmit — the reason this deviates from the spec's original sketch.
    await POST(
      authorizedRequest({
        batchId: BATCH,
        hop: 0,
        step: "parse",
        fileIndex: 3,
      }),
    );

    expect(h.advancePipeline).not.toHaveBeenCalled();
    expect(h.scheduleBackground).toHaveBeenCalledTimes(1);

    // The scheduled work carries only what the route validated.
    await captured?.();
    expect(h.advancePipeline).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 0,
      chainDepth: 0,
    });
  });

  it("passes chainDepth through to advancePipeline", async () => {
    const response = await POST(
      authorizedRequest({ batchId: BATCH, hop: 4, chainDepth: 3 }),
    );

    expect(response.status).toBe(202);
    await captured?.();
    expect(h.advancePipeline).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 4,
      chainDepth: 3,
    });
  });

  it("defaults a missing chainDepth to 0 rather than refusing", async () => {
    // A hop dispatched by the previous deploy carries no chainDepth. Refusing it would
    // break every in-flight batch at the moment of release.
    const response = await POST(authorizedRequest({ batchId: BATCH, hop: 1 }));

    expect(response.status).toBe(202);
    await captured?.();
    expect(h.advancePipeline).toHaveBeenCalledWith({
      batchId: BATCH,
      hop: 1,
      chainDepth: 0,
    });
  });

  it.each([
    ["a non-integer chainDepth", { batchId: BATCH, hop: 0, chainDepth: 1.5 }],
    ["a negative chainDepth", { batchId: BATCH, hop: 0, chainDepth: -1 }],
    ["a string chainDepth", { batchId: BATCH, hop: 0, chainDepth: "0" }],
  ])("refuses %s", async (_label, body) => {
    const response = await POST(authorizedRequest(body));

    expect(response.status).toBe(400);
    expect(h.scheduleBackground).not.toHaveBeenCalled();
  });
});
