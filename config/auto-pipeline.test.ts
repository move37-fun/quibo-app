import { describe, expect, it } from "vitest";

import {
  isWithinPipelineCaps,
  MAX_CHAIN_DEPTH,
  MAX_PIPELINE_RESUMES_PER_SWEEP,
  MAX_PIPELINE_STEPS_PER_BATCH,
  MAX_PIPELINE_STEPS_PER_DAY,
  MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY,
  PIPELINE_LEASE_TTL_MS,
  PIPELINE_STALL_AFTER_MS,
  PIPELINE_SWEEP_PATH,
} from "./auto-pipeline";
import { MAX_BANK_STATEMENT_FILES, MAX_CARD_STATEMENT_FILES } from "./uploads";

const within = { stepsForBatch: 0, stepsForLeadToday: 0, stepsToday: 0 };

describe("pipeline caps", () => {
  it("leaves room for every bank AND card file plus categorise plus two spare", () => {
    // 12 bank + 12 card parses + 1 categorise = 25 for a full mixed batch; the spare
    // is headroom for a manual admin retry or a lease takeover, both of which append
    // a claim row. There is no `chain` step — assessBatchForGrouping runs in process.
    // MUST count both families: a batch can hold bank and card statements together
    // (page 5, "also/instead"), so a bank-only derivation would let a full 12+12
    // batch run out of steps at file 15 of 24 and stall mid-parse.
    expect(MAX_PIPELINE_STEPS_PER_BATCH).toBe(
      MAX_BANK_STATEMENT_FILES + MAX_CARD_STATEMENT_FILES + 3,
    );
  });

  it("admits a batch that has used no steps", () => {
    expect(isWithinPipelineCaps(within)).toEqual({ kind: "within" });
  });

  it("admits the last permitted step of a batch", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH - 1,
      }),
    ).toEqual({ kind: "within" });
  });

  it("refuses one step past the per-batch cap", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
      }),
    ).toEqual({ kind: "exceeded", cap: "batch_steps" });
  });

  it("admits a lead's last permitted processing attempt of the day", () => {
    // Every attempt counts, including attempts in the batch currently running.
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForLeadToday: MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY - 1,
      }),
    ).toEqual({ kind: "within" });
  });

  it("refuses a lead that has used today's processing allowance", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsForLeadToday: MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "lead_steps_today" });
  });

  it("refuses once the global daily ceiling is reached", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsToday: MAX_PIPELINE_STEPS_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "steps_today" });
  });

  it("admits campaign traffic beyond the former 300-step ceiling", () => {
    expect(isWithinPipelineCaps({ ...within, stepsToday: 300 })).toEqual({
      kind: "within",
    });
    expect(isWithinPipelineCaps({ ...within, stepsToday: 899 })).toEqual({
      kind: "within",
    });
    expect(isWithinPipelineCaps({ ...within, stepsToday: 900 })).toEqual({
      kind: "exceeded",
      cap: "steps_today",
    });
  });

  it("reports the per-batch cap first when several are exceeded", () => {
    // Deterministic precedence so an alert names one cause, not "some cap".
    expect(
      isWithinPipelineCaps({
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
        stepsForLeadToday: MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY,
        stepsToday: MAX_PIPELINE_STEPS_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "batch_steps" });
  });
});

describe("resume ceilings", () => {
  it("waits a minute of quiet before calling a batch stalled", () => {
    expect(PIPELINE_STALL_AFTER_MS).toBe(60_000);
  });

  it("is far shorter than the lease TTL, and that is the point", () => {
    // The two answer DIFFERENT questions. PIPELINE_LEASE_TTL_MS is how long a
    // running step may hold its lease; a live lease is therefore the "in flight"
    // signal all by itself. PIPELINE_STALL_AFTER_MS only measures the gap between
    // one step RELEASING its lease and the next CLAIMING one — milliseconds in a
    // healthy chain. Setting this to the TTL would make a customer wait ten minutes
    // to recover from a gap detectable in one.
    expect(PIPELINE_STALL_AFTER_MS).toBeLessThan(PIPELINE_LEASE_TTL_MS);
  });

  it("resumes at most ten batches in one sweep", () => {
    expect(MAX_PIPELINE_RESUMES_PER_SWEEP).toBe(10);
  });

  it("never lets one sweep threaten the daily step ceiling", () => {
    // A sweep dispatches at most one hop per batch, so one run can add at most
    // MAX_PIPELINE_RESUMES_PER_SWEEP claims. It must stay small against the daily
    // ceiling, or a frequent sweep would spend the day's budget on retries and
    // starve a genuine upload — the customer who outranks a retry.
    expect(MAX_PIPELINE_RESUMES_PER_SWEEP).toBeLessThan(
      MAX_PIPELINE_STEPS_PER_DAY / 10,
    );
  });
});

describe("MAX_CHAIN_DEPTH", () => {
  it("leaves at least two invocations of margin below Cloudflare's limit", () => {
    // Cloudflare's CF-EW-Via header tracks self-invocation depth and refuses at
    // invocation 16 (error 1019). Observed on staging: hop 13 succeeded, hop 14 was
    // refused — 15 usable invocations per chain. If N invocations are spent before
    // the first hop, then first hop is at N+1 and last hop (at chainDepth MAX) is at
    // N+1+MAX. The cron path (the one every long batch takes) spends 2 invocations
    // before the first hop. A 2-hop margin keeps us comfortably under the limit.
    const USABLE_INVOCATIONS_PER_CHAIN = 15; // the 16th is refused (error 1019)
    const CRON_INVOCATIONS_BEFORE_FIRST_HOP = 2; // scheduled handler, then sweep route
    const MARGIN = 2;
    const firstHopInvocation = CRON_INVOCATIONS_BEFORE_FIRST_HOP + 1;
    const lastHopInvocation = firstHopInvocation + MAX_CHAIN_DEPTH;
    expect(lastHopInvocation).toBeLessThanOrEqual(
      USABLE_INVOCATIONS_PER_CHAIN - MARGIN,
    );
  });

  it("is large enough that a full batch takes a handful of legs, not dozens", () => {
    // 24 files + categorise = 25 steps. Each leg costs a cron tick, so a tiny bound
    // would turn one batch into a minutes-long crawl.
    expect(MAX_CHAIN_DEPTH).toBeGreaterThanOrEqual(8);
  });
});

describe("PIPELINE_SWEEP_PATH", () => {
  it("is the sweep route's real path", () => {
    expect(PIPELINE_SWEEP_PATH).toBe("/api/internal/statement-pipeline/sweep");
  });
});
