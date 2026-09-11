import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `kickOffStatementPipeline` is the trigger that starts the automatic chain the
 * moment a customer's upload lands — it runs from inside `writeBatch`, after the
 * files are already in the bucket and the row is already inserted, so every test
 * here is a "never fail the upload" test rather than a happy-path one.
 *
 * `AUTO_PIPELINE_ENABLED` is mocked with a getter over `vi.hoisted` state, not via
 * `vi.mocked(readEnv)`: it's a module-level const evaluated once at import, so
 * re-mocking readEnv afterwards would change nothing. Same shape as
 * lib/bank-statements/pipeline-runner.test.ts and
 * app/api/admin/bank-statements/[batchId]/parse/route.test.ts's AI_PARSE_ENABLED.
 */
const h = vi.hoisted(() => ({
  autoEnabled: true,
  env: {} as Record<string, string | undefined>,
  fetch: vi.fn(),
  notifyOpsPipelineStalled: vi.fn(),
}));

vi.mock("@/lib/ops/notify", () => ({
  notifyOpsPipelineStalled: (input: unknown) =>
    h.notifyOpsPipelineStalled(input),
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  get AUTO_PIPELINE_ENABLED() {
    return h.autoEnabled;
  },
}));

import { kickOffStatementPipeline } from "./pipeline-kickoff";

const BATCH = "11111111-2222-3333-4444-555555555555";

beforeEach(() => {
  h.autoEnabled = true;
  h.env = {
    BASE_URL: "https://quibo.co.uk",
    PIPELINE_TOKEN: "pipeline-secret",
  };
  h.fetch.mockReset();
  h.fetch.mockResolvedValue({
    ok: true,
    status: 202,
    json: async () => ({ scheduled: true }),
  });
  h.notifyOpsPipelineStalled.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", h.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("kickOffStatementPipeline", () => {
  it.each([
    ["the flag is off", () => (h.autoEnabled = false)],
    ["PIPELINE_TOKEN is unset", () => (h.env.PIPELINE_TOKEN = undefined)],
    ["BASE_URL is unset", () => (h.env.BASE_URL = undefined)],
  ])("is a silent no-op when %s", async (_label, makeMissing) => {
    // Unset ⇒ off, never an error. The OPS_ALERT_NUMBER precedent: local dev and
    // preview have no values and an upload must behave identically there.
    makeMissing();

    await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("swallows a non-2xx dispatch, but LOGS AND ALERTS it", async () => {
    // Hop 0 is the dispatch most likely to fail on enablement day — a wrong
    // PIPELINE_TOKEN (401) or the flag set in one environment only (404) — and it
    // used to be the one hop that failed silently, every later one already alerting
    // through dispatchNextHop. Silent here means the whole automatic journey never
    // starts while every screen tells the subbie their upload succeeded.
    h.fetch.mockResolvedValue({ ok: false, status: 503 });

    await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: null,
      reason: "kickoff_failed",
    });
  });

  it("does not alert on a hop 0 the route confirms it SCHEDULED", async () => {
    // Narrowed from "does not alert on any accepted response" — a bodyless or
    // scheduled:false 202 must still alert; see the cases below. Only a definite
    // `scheduled: true` is silence.
    await kickOffStatementPipeline(BATCH);

    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the route says it was not scheduled",
      { ok: true, status: 202, json: async () => ({ scheduled: false }) },
    ],
    [
      "the body omits `scheduled` altogether",
      { ok: true, status: 202, json: async () => ({}) },
    ],
    [
      "the body is not readable as JSON",
      {
        ok: true,
        status: 202,
        json: async () => {
          throw new Error("not json");
        },
      },
    ],
  ])(
    "alerts hop_not_scheduled on an accepted hop 0 that will never run, when %s",
    async (_label, response) => {
      // Unlike a later hop, an unscheduled hop 0 means the batch never starts AT
      // ALL — zero files parse, not one — so this must alert exactly like
      // dispatchNextHop does for every later hop. "We could not tell" and "it did
      // not run" cost the same thing here.
      h.fetch.mockResolvedValue(response);

      await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();

      expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith({
        batchId: BATCH,
        leadId: null,
        reason: "hop_not_scheduled",
      });
    },
  );

  it("alerts kickoff_threw — a DISTINCT reason from kickoff_failed — on a throwing dispatch", async () => {
    // Distinct from "kickoff_failed" (the route answered and refused) so an
    // operator can tell a dispatch that never reached the route (network/DNS) apart
    // from one that did and said no.
    h.fetch.mockRejectedValue(new Error("network"));

    await expect(kickOffStatementPipeline(BATCH)).resolves.toBeUndefined();

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: null,
      reason: "kickoff_threw",
    });
  });

  it("does not alert when it never dispatched at all", async () => {
    // Flag off / unconfigured is "automation is not running here", not a stall —
    // alerting on it would page someone for every upload in local dev and preview.
    h.autoEnabled = false;

    await kickOffStatementPipeline(BATCH);

    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it("POSTs hop 0 to the configured pipeline step path, bearer-authenticated", async () => {
    await kickOffStatementPipeline(BATCH);

    const [url, init] = h.fetch.mock.calls[0];
    expect(url).toBe(
      "https://quibo.co.uk/api/internal/statement-pipeline/step",
    );
    expect(init.headers.authorization).toBe("Bearer pipeline-secret");
    expect(JSON.parse(init.body)).toEqual({
      batchId: BATCH,
      hop: 0,
      chainDepth: 0,
    });
  });
});
