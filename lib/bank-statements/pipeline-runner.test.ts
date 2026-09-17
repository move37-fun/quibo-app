import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CHAIN_DEPTH,
  MAX_PIPELINE_STEPS_PER_BATCH,
} from "@/config/auto-pipeline";

/**
 * `advancePipeline` is the loop body of a SELF-INVOKING chain with a third-party model
 * bill behind it, so these are safety tests before they are behaviour tests: what it
 * refuses to do, and whether the lease is released on every path out.
 *
 * TWO DELIBERATE DEPARTURES FROM THE ORIGINAL SKETCH:
 *
 * 1. `AUTO_PIPELINE_ENABLED` is driven by a GETTER over hoisted state on the mocked
 *    config module, not by `vi.mocked(readEnv)`. The flag is a module-level const
 *    evaluated once at import, so re-mocking readEnv afterwards changes nothing and
 *    the flag-off assertion would pass while proving nothing. Same shape as
 *    app/api/admin/bank-statements/[batchId]/parse/route.test.ts's AI_PARSE_ENABLED.
 *    `importOriginal` keeps the REAL ceilings, so the cap tests assert against the
 *    figures that actually ship rather than against numbers this file invented.
 *
 * 2. The next hop is observed at `fetch`, not by mocking `dispatchNextHop`. Both live
 *    in the module under test, and an ESM module calls its own exports through a
 *    direct binding a mock cannot intercept — a `vi.mock` of the module under test
 *    would replace the very function being tested. Stubbing fetch keeps the network
 *    out and proves MORE: the URL, the bearer header and the incremented hop that
 *    actually go on the wire.
 *
 * Everything with a database, a model or a phone behind it is mocked. What is left
 * under test is the runner's own ordering, its refusals and its lease discipline.
 */
const h = vi.hoisted(() => ({
  autoEnabled: true,
  env: {} as Record<string, string | undefined>,
  fetch: vi.fn(),
  getBatch: vi.fn(),
  readBatch: vi.fn(),
  countPipelineClaims: vi.fn(),
  claimPipelineStep: vi.fn(),
  finishPipelineStep: vi.fn(),
  expireStalePipelineClaims: vi.fn(),
  getParsedStatementsForBatch: vi.fn(),
  getProposalsForBatch: vi.fn(),
  summarizeParsedFiles: vi.fn(),
  assessBatchForGrouping: vi.fn(),
  nextStep: vi.fn(),
  runParseFile: vi.fn(),
  runCategorize: vi.fn(),
  notifyOpsPipelineStalled: vi.fn(),
  sendParseReadyText: vi.fn(),
  /** Call order across the mocked modules, for the "expire before claim" assertion. */
  calls: [] as string[],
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

vi.mock("./pipeline-lease", async (importOriginal) => ({
  // The real BATCH_WIDE_FILE_INDEX and PipelineStepName come through, so the
  // categorise claim is asserted against the value the unique index is keyed on
  // rather than a -1 this file re-typed.
  ...(await importOriginal<typeof import("./pipeline-lease")>()),
  countPipelineClaims: (...a: unknown[]) => h.countPipelineClaims(...a),
  claimPipelineStep: (...a: unknown[]) => {
    h.calls.push("claim");
    return h.claimPipelineStep(...a);
  },
  finishPipelineStep: (...a: unknown[]) => h.finishPipelineStep(...a),
  expireStalePipelineClaims: (...a: unknown[]) => {
    h.calls.push("expire");
    return h.expireStalePipelineClaims(...a);
  },
}));

vi.mock("./store", () => ({
  getBankStatementStore: () => ({
    getBatch: h.getBatch,
    readBatch: h.readBatch,
  }),
}));

vi.mock("./parsed-store", () => ({
  getParsedStatementsForBatch: (id: string) =>
    h.getParsedStatementsForBatch(id),
}));

vi.mock("./proposal-store", () => ({
  getProposalsForBatch: (id: string) => h.getProposalsForBatch(id),
}));

vi.mock("./parsed-status", () => ({
  summarizeParsedFiles: (...a: unknown[]) => h.summarizeParsedFiles(...a),
  assessBatchForGrouping: (...a: unknown[]) => h.assessBatchForGrouping(...a),
}));

vi.mock("./pipeline-steps", () => ({
  nextStep: (...a: unknown[]) => h.nextStep(...a),
}));

vi.mock("./pipeline", () => ({
  runParseFile: (input: unknown) => h.runParseFile(input),
  runCategorize: (input: unknown) => h.runCategorize(input),
}));

vi.mock("@/lib/ops/notify", () => ({
  notifyOpsPipelineStalled: (input: unknown) =>
    h.notifyOpsPipelineStalled(input),
}));

vi.mock("@/lib/leads/parse-ready", () => ({
  sendParseReadyText: (leadId: string) => h.sendParseReadyText(leadId),
}));

import { BATCH_WIDE_FILE_INDEX } from "./pipeline-lease";
import { advancePipeline, dispatchNextHop } from "./pipeline-runner";

const BATCH = "11111111-2222-3333-4444-555555555555";
const LEAD = "lead-1";

beforeEach(() => {
  h.autoEnabled = true;
  h.env = {
    BASE_URL: "https://quibo.co.uk",
    PIPELINE_TOKEN: "pipeline-secret",
  };
  h.calls = [];

  for (const fn of [
    h.fetch,
    h.getBatch,
    h.readBatch,
    h.countPipelineClaims,
    h.claimPipelineStep,
    h.finishPipelineStep,
    h.expireStalePipelineClaims,
    h.getParsedStatementsForBatch,
    h.getProposalsForBatch,
    h.summarizeParsedFiles,
    h.assessBatchForGrouping,
    h.nextStep,
    h.runParseFile,
    h.runCategorize,
    h.notifyOpsPipelineStalled,
    h.sendParseReadyText,
  ])
    fn.mockReset();

  // The happy path: a one-file batch with nothing parsed yet, so nextStep selects
  // file 0 and the claim succeeds.
  //
  // The step route's 202 body carries `scheduled`, and dispatchNextHop reads it —
  // a hop that answered 202 but was never going to run is the one failure no
  // in-process test can otherwise see. `json` must therefore exist on every stubbed
  // response, or the healthy path would alert.
  h.fetch.mockResolvedValue({
    ok: true,
    status: 202,
    json: async () => ({ ok: true, scheduled: true }),
  });
  h.readBatch.mockResolvedValue({
    kind: "found",
    batch: {
      id: BATCH,
      leadId: LEAD,
      files: [
        {
          name: "jan.pdf",
          type: "application/pdf",
          size: 10,
          path: "l/1/jan.pdf",
        },
      ],
    },
  });
  h.countPipelineClaims.mockResolvedValue({
    stepsForBatch: 0,
    batchesForLeadToday: 0,
    stepsToday: 0,
  });
  h.expireStalePipelineClaims.mockResolvedValue(undefined);
  h.claimPipelineStep.mockResolvedValue({ kind: "claimed", id: "claim-1" });
  h.finishPipelineStep.mockResolvedValue(true);
  h.getParsedStatementsForBatch.mockResolvedValue([]);
  h.getProposalsForBatch.mockResolvedValue([]);
  h.summarizeParsedFiles.mockReturnValue([{ kind: "unparsed" }]);
  // No blocked families by default, so the Task 3 partial-run alert stays silent for
  // every test that does not deliberately arrange one.
  h.assessBatchForGrouping.mockReturnValue({
    kind: "ready",
    chains: [],
    blocked: [],
  });
  h.nextStep.mockReturnValue({
    kind: "run",
    step: { kind: "parse", fileIndex: 0 },
  });
  h.runParseFile.mockResolvedValue({
    kind: "ok",
    report: {
      path: "l/1/jan.pdf",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      stored: true,
    },
  });
  h.runCategorize.mockResolvedValue({
    kind: "ok",
    report: {
      batchId: BATCH,
      merchants: 3,
      proposed: 3,
      personal: 0,
      unplaceable: 0,
      neverAllowable: 0,
      stored: true,
    },
  });
  h.notifyOpsPipelineStalled.mockResolvedValue(undefined);
  h.sendParseReadyText.mockResolvedValue(true);

  vi.stubGlobal("fetch", h.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("advancePipeline — what it refuses to do", () => {
  it("does nothing at all while AUTO_PIPELINE_ENABLED is off", async () => {
    // Read here as well as in the route, for the same reason runParseFile reads
    // AI_PARSE_ENABLED itself: a non-HTTP caller inherits the gate rather than
    // having to remember it. Both reads are of one const, so they cannot disagree.
    h.autoEnabled = false;

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.readBatch).not.toHaveBeenCalled();
    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
  });

  it("refuses a hop beyond the per-batch ceiling even with a free lease", async () => {
    // Belt-and-braces against a MUTATING loop that keeps selecting NEW steps, which
    // the unique index alone cannot catch: the lease stops the same step re-running,
    // the hop counter stops an endless succession of different ones.
    await advancePipeline({
      batchId: BATCH,
      hop: MAX_PIPELINE_STEPS_PER_BATCH,
    });

    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "hop_ceiling", cap: "batch_steps" }),
    );
  });

  it("stops without transmitting when the caps are exceeded", async () => {
    h.countPipelineClaims.mockResolvedValue({
      stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
      batchesForLeadToday: 0,
      stepsToday: 0,
    });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "cap_exceeded", cap: "batch_steps" }),
    );
  });

  it("names the ONE cap that was hit, so an alert points at one query", async () => {
    h.countPipelineClaims.mockResolvedValue({
      stepsForBatch: 0,
      batchesForLeadToday: 0,
      stepsToday: 10_000,
    });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "cap_exceeded", cap: "steps_today" }),
    );
  });

  it("stops and alerts when the counts cannot be read, rather than assuming zero", async () => {
    // Counting a failed read as zero would disable every ceiling exactly when the
    // database is unhealthy — the moment a loop is most likely. And with the
    // operator click removed, a customer stalled here has nobody told unless this
    // alerts — the reason code was already named in lib/ops/notify.ts's header for
    // a call that was never made until now.
    h.countPipelineClaims.mockResolvedValue(null);

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "counts_unavailable", leadId: LEAD }),
    );
  });

  it("stops with batch_missing when there is genuinely no such batch", async () => {
    h.readBatch.mockResolvedValue({ kind: "absent" });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.countPipelineClaims).not.toHaveBeenCalled();
    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "batch_missing" }),
    );
  });

  it("stops with batch_unreadable, and the error, when the READ failed", async () => {
    // ⚠️ THE DISTINCTION THIS WHOLE BRANCH EXISTS FOR. Five staging batches stopped
    // here with a row that was present and readable throughout, and the alert said
    // `batch_missing` — sending whoever read it looking for a deleted row. The two
    // outcomes need different investigations, so they must not share a reason, and
    // the underlying error has to travel with it: the Worker log that already holds
    // it is gone in minutes and `wrangler tail` dropped these very invocations.
    h.readBatch.mockResolvedValue({
      kind: "unreadable",
      error: "fetch failed",
    });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.countPipelineClaims).not.toHaveBeenCalled();
    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: "batch_unreadable",
        detail: "fetch failed",
      }),
    );
  });

  it.each([
    ["the parsed statements", () => h.getParsedStatementsForBatch],
    ["the proposals", () => h.getProposalsForBatch],
  ])("stops and alerts when %s cannot be read", async (_label, pick) => {
    // null is NEVER the empty array: collapsing a transient read failure into "this
    // batch has nothing" would re-transmit files that were already stored. And a
    // silent stop here leaves nobody told the batch stalled — the same argument as
    // its "counts cannot be read" sibling above.
    pick().mockResolvedValue(null);

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.nextStep).not.toHaveBeenCalled();
    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "state_unreadable", leadId: LEAD }),
    );
  });

  it("stops silently when another runner holds the step", async () => {
    h.claimPipelineStep.mockResolvedValue({ kind: "already_claimed" });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    // Nothing to release — the claim was never held — and no alert: a racing admin
    // click or a duplicate hop is the lock working, not a stall.
    expect(h.finishPipelineStep).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it("stops silently when the claim itself is unavailable", async () => {
    h.claimPipelineStep.mockResolvedValue({ kind: "unavailable" });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.finishPipelineStep).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("does not dispatch when nextStep reports done", async () => {
    // The terminal case. A dispatch here is the loop.
    h.nextStep.mockReturnValue({ kind: "done" });

    await advancePipeline({ batchId: BATCH, hop: 5 });

    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it("alerts and stops on a nextStep stop reason, naming the reason", async () => {
    h.nextStep.mockReturnValue({ kind: "stop", reason: "batch_unchained" });

    await advancePipeline({ batchId: BATCH, hop: 1 });

    expect(h.claimPipelineStep).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: LEAD,
      reason: "batch_unchained",
    });
  });

  /**
   * Review fix B (Task 3, 15 Sep 2026): `incomplete` (a document could not be read)
   * and `unchained` (every document read fine but the batch does not join up) both
   * stop under the SAME `"batch_unchained"` reason, so before this fix they sent a
   * byte-identical SMS — an operator's first-glance signal for "go read a document
   * again" was indistinguishable from "go find a missing month". These two prove
   * `advancePipeline` threads a DIFFERENT `detail` for each, from the SAME
   * already-in-memory `statuses` the verdict is re-derived from.
   */
  it("names the blocked family in the stop alert when a document could not be read", async () => {
    h.nextStep.mockReturnValue({ kind: "stop", reason: "batch_unchained" });
    h.summarizeParsedFiles.mockReturnValue([
      {
        kind: "failed",
        source: "credit_card",
        reconCode: "balance_mismatch",
        detail: null,
      },
    ]);
    h.assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 0,
      files: 1,
    });

    await advancePipeline({ batchId: BATCH, hop: 1 });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: "batch_unchained",
        detail: "credit_card:unreadable",
      }),
    );
  });

  it("names the chain problem, not a family, when every file reconciled but the chain does not join", async () => {
    h.nextStep.mockReturnValue({ kind: "stop", reason: "batch_unchained" });
    h.assessBatchForGrouping.mockReturnValue({
      kind: "unchained",
      reason: "broken",
    });

    await advancePipeline({ batchId: BATCH, hop: 1 });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: "batch_unchained",
        detail: "chain: broken",
      }),
    );
  });
});

describe("advancePipeline — the lease and the hop", () => {
  it("expires stale claims BEFORE attempting its own", async () => {
    // A crashed runner would otherwise hold the step against the admin fallback that
    // exists to rescue it, for the whole TTL.
    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.expireStalePipelineClaims).toHaveBeenCalledWith(BATCH);
    expect(h.calls).toEqual(["expire", "claim"]);
  });

  it("releases the lease and dispatches the next hop after a successful step", async () => {
    await advancePipeline({ batchId: BATCH, hop: 2 });

    expect(h.finishPipelineStep).toHaveBeenCalledWith(
      "claim-1",
      "succeeded",
      null,
    );
    const [url, init] = h.fetch.mock.calls[0];
    expect(url).toBe(
      "https://quibo.co.uk/api/internal/statement-pipeline/step",
    );
    expect(JSON.parse(init.body)).toEqual({
      batchId: BATCH,
      hop: 3,
      chainDepth: 1,
    });
  });

  it("names the resolved lead, not 'unknown', when dispatching the next hop fails", async () => {
    // advancePipeline already has the batch's lead by this point — a dispatch_failed
    // alert naming "unknown" here would be throwing away information it holds, not
    // a real inability to attribute the batch.
    h.fetch.mockResolvedValue({ ok: false, status: 503 });

    await advancePipeline({ batchId: BATCH, hop: 2 });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "dispatch_failed", leadId: LEAD }),
    );
  });

  it("releases the lease and does NOT dispatch when the step refuses", async () => {
    // A held lease after a refusal would block the admin fallback until the TTL.
    h.runParseFile.mockResolvedValue({
      kind: "refused",
      code: "read_failed",
      status: 503,
    });

    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.finishPipelineStep).toHaveBeenCalledWith(
      "claim-1",
      "failed",
      "read_failed",
    );
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "read_failed" }),
    );
  });

  it.each([
    [
      "a parse",
      () =>
        h.runParseFile.mockResolvedValue({
          kind: "ok",
          report: {
            path: "l/1/jan.pdf",
            outcome: "reconciled",
            reconCode: null,
            detail: null,
            // The document WAS transmitted; recordParsedStatement could not write
            // the row (insert error, no service client, or a throw).
            stored: false,
          },
        }),
    ],
    [
      "a categorise",
      () => {
        h.nextStep.mockReturnValue({
          kind: "run",
          step: { kind: "categorise" },
        });
        h.runCategorize.mockResolvedValue({
          kind: "ok",
          report: {
            batchId: BATCH,
            merchants: 3,
            proposed: 3,
            personal: 0,
            unplaceable: 0,
            neverAllowable: 0,
            // The narratives WERE transmitted; recordProposals could not write.
            stored: false,
          },
        });
      },
    ],
  ])(
    "STOPS when %s reports ok but did not persist, rather than re-transmitting",
    async (_label, arrange) => {
      // THE RE-TRANSMISSION TRAP. `kind: "ok"` with `stored: false` means the work ran
      // — the customer's document (or their narratives) already went to a third-party
      // model — and nothing was written. Dispatching on it would send the next hop to
      // re-derive state from parsed_statements / categorize_proposals, find the row
      // ABSENT, select the very same step, and transmit again: once per hop up to the
      // ceiling, every one of them an irreversible disclosure and a fresh bill, with
      // no human involved. So it is a stop, released `failed` and alerted.
      arrange();

      await advancePipeline({ batchId: BATCH, hop: 2 });

      expect(h.finishPipelineStep).toHaveBeenCalledWith(
        "claim-1",
        "failed",
        "persist_failed",
      );
      expect(h.fetch).not.toHaveBeenCalled();
      expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "persist_failed", leadId: LEAD }),
      );
    },
  );

  it("releases the lease and alerts when the step throws unexpectedly", async () => {
    // It runs inside ctx.waitUntil, so a throw is an unattributable background crash
    // AND a lease held for the full TTL. Neither is acceptable.
    h.runParseFile.mockRejectedValue(new Error("boom"));

    await expect(
      advancePipeline({ batchId: BATCH, hop: 0 }),
    ).resolves.toBeUndefined();

    expect(h.finishPipelineStep).toHaveBeenCalledWith(
      "claim-1",
      "failed",
      "runner_threw",
    );
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "runner_threw" }),
    );
  });

  it("never rejects, even when a read throws before any claim", async () => {
    // readBatch's own contract is "never throws", so this is belt-and-braces on
    // advancePipeline's outer catch rather than a reachable store behaviour.
    h.readBatch.mockRejectedValue(new Error("supabase down"));

    await expect(
      advancePipeline({ batchId: BATCH, hop: 0 }),
    ).resolves.toBeUndefined();

    expect(h.finishPipelineStep).not.toHaveBeenCalled();
  });

  it("claims the parse step at the file index nextStep chose, carrying the hop", async () => {
    h.nextStep.mockReturnValue({
      kind: "run",
      step: { kind: "parse", fileIndex: 4 },
    });

    await advancePipeline({ batchId: BATCH, hop: 6 });

    expect(h.claimPipelineStep).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: LEAD,
      step: "parse",
      fileIndex: 4,
      hop: 6,
    });
    // force:false — a loop must never re-send a file that already reconciled, which
    // is a fresh irreversible disclosure. systemActor:true is what attributes this
    // automatic run on /admin/audit rather than reading as a broken lookup.
    expect(h.runParseFile).toHaveBeenCalledWith({
      batchId: BATCH,
      index: 4,
      force: false,
      actor: null,
      systemActor: true,
    });
  });

  it("claims categorise batch-wide and runs it against the named system actor", async () => {
    h.nextStep.mockReturnValue({ kind: "run", step: { kind: "categorise" } });

    await advancePipeline({ batchId: BATCH, hop: 3 });

    expect(h.claimPipelineStep).toHaveBeenCalledWith({
      batchId: BATCH,
      leadId: LEAD,
      step: "categorise",
      fileIndex: BATCH_WIDE_FILE_INDEX,
      hop: 3,
    });
    expect(h.runCategorize).toHaveBeenCalledWith({
      batchId: BATCH,
      force: false,
      actor: null,
      systemActor: true,
    });
    expect(h.runParseFile).not.toHaveBeenCalled();
    expect(h.sendParseReadyText).toHaveBeenCalledWith(LEAD);
  });

  it("never checks readiness after a parse step", async () => {
    await advancePipeline({ batchId: BATCH, hop: 0 });

    expect(h.sendParseReadyText).not.toHaveBeenCalled();
  });

  it("alerts ops on a partial verdict but still categorises, rather than treating a blocked family as a stop", async () => {
    // Task 3, 15 Sep 2026: a `ready` verdict may carry `blocked` families (Task 2).
    // A partial run is not a clean run — the subbie gets what we could honestly
    // produce, and a human still gets told that some of their documents did not
    // make it, because re-uploading is something we may have to ask them to do. So
    // this must NOT be a `stop`: the alert fires ALONGSIDE categorising, not instead
    // of it.
    h.nextStep.mockReturnValue({ kind: "run", step: { kind: "categorise" } });
    h.assessBatchForGrouping.mockReturnValue({
      kind: "ready",
      chains: [{ source: "bank", statements: [] }],
      blocked: [{ source: "credit_card", reason: "unreadable" }],
    });

    await advancePipeline({ batchId: BATCH, hop: 3 });

    expect(h.runCategorize).toHaveBeenCalledWith({
      batchId: BATCH,
      force: false,
      actor: null,
      systemActor: true,
    });
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId: BATCH,
        leadId: LEAD,
        reason: "batch_partially_blocked",
      }),
    );
  });

  it("asks nextStep about the batch's OWN files and its proposal rows", async () => {
    const rows = [{ sentinel: "parsed" }];
    h.getParsedStatementsForBatch.mockResolvedValue(rows);
    h.getProposalsForBatch.mockResolvedValue([{ sentinel: "proposal" }]);

    await advancePipeline({ batchId: BATCH, hop: 0 });

    // The file list is the batch's, index-aligned, with a pathless file kept as null
    // rather than dropped — dropping one would pair an index with another file's path.
    expect(h.summarizeParsedFiles).toHaveBeenCalledWith(["l/1/jan.pdf"], rows);
    // `attempted` is the whole of BatchProposalSummary that nextStep takes, and it is
    // exactly "any row exists" — so no merchant regrouping is needed to answer it.
    expect(h.nextStep).toHaveBeenCalledWith([{ kind: "unparsed" }], {
      attempted: true,
    });
  });

  it("carries an incremented chainDepth to the next hop", async () => {
    await advancePipeline({ batchId: BATCH, hop: 0, chainDepth: 2 });

    const [, init] = h.fetch.mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ hop: 1, chainDepth: 3 });
  });

  it("stops dispatching at the chain-depth bound, without alerting", async () => {
    // Reaching the bound is ROUTINE for any batch over ~14 files — it is how a leg
    // ends. Alerting here would page ops once per leg per batch and train them to
    // ignore the channel. The step itself still completes; only the dispatch stops.
    await advancePipeline({
      batchId: BATCH,
      hop: 0,
      chainDepth: MAX_CHAIN_DEPTH,
    });

    expect(h.runParseFile).toHaveBeenCalled();
    // The lease is released as normal — the step SUCCEEDED, only the dispatch stopped.
    expect(h.finishPipelineStep.mock.calls[0][1]).toBe("succeeded");
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it("defaults chainDepth to 0 when a caller omits it", async () => {
    await advancePipeline({ batchId: BATCH, hop: 0 });

    const [, init] = h.fetch.mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ chainDepth: 1 });
  });
});

describe("dispatchNextHop", () => {
  it("POSTs the next hop with the bearer token", async () => {
    await dispatchNextHop({ batchId: BATCH, hop: 1, chainDepth: 0 });

    const [url, init] = h.fetch.mock.calls[0];
    expect(url).toBe(
      "https://quibo.co.uk/api/internal/statement-pipeline/step",
    );
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer pipeline-secret");
    expect(JSON.parse(init.body)).toEqual({
      batchId: BATCH,
      hop: 1,
      chainDepth: 0,
    });
  });

  it.each([
    ["PIPELINE_TOKEN is unset", "PIPELINE_TOKEN"],
    ["BASE_URL is unset", "BASE_URL"],
  ])("is a logged no-op when %s", async (_label, key) => {
    // Unset ⇒ the chain stops, never an unauthenticated POST and never a relative
    // URL guessed at. Nothing has been transmitted at this point, so stopping costs
    // an admin click.
    h.env[key] = undefined;

    await expect(
      dispatchNextHop({ batchId: BATCH, hop: 1, chainDepth: 0 }),
    ).resolves.toBeUndefined();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("alerts on a non-2xx hop, because the chain has died mid-batch", async () => {
    h.fetch.mockResolvedValue({ ok: false, status: 503 });

    await expect(
      dispatchNextHop({ batchId: BATCH, hop: 2, chainDepth: 0 }),
    ).resolves.toBeUndefined();

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId: BATCH,
        reason: "dispatch_failed",
        // No caller-supplied lead — falls back to null, which
        // notifyOpsPipelineStalled itself renders as "unknown".
        leadId: null,
      }),
    );
  });

  it("names the caller's lead id, when it gave one, in the alert", async () => {
    h.fetch.mockResolvedValue({ ok: false, status: 503 });

    await dispatchNextHop({
      batchId: BATCH,
      hop: 2,
      chainDepth: 0,
      leadId: LEAD,
    });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "dispatch_failed", leadId: LEAD }),
    );
  });

  it.each([
    [
      "the route says it was not scheduled",
      {
        ok: true,
        status: 202,
        json: async () => ({ ok: true, scheduled: false }),
      },
    ],
    [
      "the body omits `scheduled` altogether",
      { ok: true, status: 202, json: async () => ({ ok: true }) },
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
    "alerts on an accepted hop that will never run, when %s",
    async (_label, response) => {
      // A hop that answers 202 and then never runs its work is the one production
      // risk nothing in-process can observe — whether a self-fetch re-invokes the
      // Worker, and whether ctx.waitUntil survives there. An unreadable or
      // field-less body is read as NOT scheduled: "we could not tell" and "it did
      // not run" cost the same thing, and only one of them is safe to assume.
      h.fetch.mockResolvedValue(response);

      await expect(
        dispatchNextHop({
          batchId: BATCH,
          hop: 2,
          chainDepth: 0,
          leadId: LEAD,
        }),
      ).resolves.toBeUndefined();

      expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "hop_not_scheduled", leadId: LEAD }),
      );
    },
  );

  it("stays silent on a hop the route confirms it scheduled", async () => {
    await expect(
      dispatchNextHop({ batchId: BATCH, hop: 2, chainDepth: 0, leadId: LEAD }),
    ).resolves.toBeUndefined();

    expect(h.notifyOpsPipelineStalled).not.toHaveBeenCalled();
  });

  it("alerts once — dispatch_failed, not also hop_not_scheduled — on a refusal", async () => {
    // A non-2xx has no body worth reading and is already named by its own reason;
    // two SMSs for one failure would make the alert channel noise.
    h.fetch.mockResolvedValue({ ok: false, status: 503 });

    await dispatchNextHop({
      batchId: BATCH,
      hop: 2,
      chainDepth: 0,
      leadId: LEAD,
    });

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledTimes(1);
    expect(h.notifyOpsPipelineStalled).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "dispatch_failed" }),
    );
  });

  it("swallows a rejected hop rather than crashing the background job", async () => {
    h.fetch.mockRejectedValue(new Error("network"));

    await expect(
      dispatchNextHop({ batchId: BATCH, hop: 2, chainDepth: 0 }),
    ).resolves.toBeUndefined();

    expect(h.notifyOpsPipelineStalled).toHaveBeenCalled();
  });

  it("tolerates a trailing slash on BASE_URL rather than doubling it", async () => {
    h.env.BASE_URL = "https://quibo.co.uk/";

    await dispatchNextHop({ batchId: BATCH, hop: 1, chainDepth: 0 });

    const [url] = h.fetch.mock.calls[0];
    expect(url).toBe(
      "https://quibo.co.uk/api/internal/statement-pipeline/step",
    );
  });
});
