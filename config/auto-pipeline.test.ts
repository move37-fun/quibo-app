import { describe, expect, it } from "vitest";

import {
  isWithinPipelineCaps,
  MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY,
  MAX_PIPELINE_STEPS_PER_BATCH,
  MAX_PIPELINE_STEPS_PER_DAY,
} from "./auto-pipeline";
import { MAX_BANK_STATEMENT_FILES, MAX_CARD_STATEMENT_FILES } from "./uploads";

const within = { stepsForBatch: 0, batchesForLeadToday: 0, stepsToday: 0 };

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

  it("admits a lead's LAST permitted batch of the day", () => {
    // The boundary nothing named until now, which is how an off-by-one in
    // countPipelineClaims survived: `batchesForLeadToday` excludes the batch being
    // advanced, so on batch 3 of a day this reads 2 and every one of its hops must
    // be admitted. Counting the running batch made it read 3 from the second hop
    // onwards and stranded the batch half-parsed.
    expect(
      isWithinPipelineCaps({
        ...within,
        batchesForLeadToday: MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY - 1,
      }),
    ).toEqual({ kind: "within" });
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
