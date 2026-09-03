import { describe, expect, it } from "vitest";

import {
  isWithinPipelineCaps,
  MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
  MAX_PIPELINE_STEPS_PER_BATCH,
  MAX_PIPELINE_STEPS_PER_DAY,
} from "./auto-pipeline";
import { MAX_BANK_STATEMENT_FILES } from "./uploads";

const within = { stepsForBatch: 0, batchesForLeadToday: 0, stepsToday: 0 };

describe("pipeline caps", () => {
  it("leaves room for every file plus categorise plus two spare", () => {
    // 12 parses + 1 categorise = 13 for a full batch; the spare is headroom for a
    // manual admin retry or a lease takeover, both of which append a claim row.
    // There is no `chain` step — assessBatchForGrouping runs in process.
    expect(MAX_PIPELINE_STEPS_PER_BATCH).toBe(MAX_BANK_STATEMENT_FILES + 3);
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

  it("refuses a lead that has already run today's batches", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        batchesForLeadToday: MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "lead_batches_today" });
  });

  it("refuses once the global daily ceiling is reached", () => {
    expect(
      isWithinPipelineCaps({
        ...within,
        stepsToday: MAX_PIPELINE_STEPS_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "steps_today" });
  });

  it("reports the per-batch cap first when several are exceeded", () => {
    // Deterministic precedence so an alert names one cause, not "some cap".
    expect(
      isWithinPipelineCaps({
        stepsForBatch: MAX_PIPELINE_STEPS_PER_BATCH,
        batchesForLeadToday: MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
        stepsToday: MAX_PIPELINE_STEPS_PER_DAY,
      }),
    ).toEqual({ kind: "exceeded", cap: "batch_steps" });
  });
});
