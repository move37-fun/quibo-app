import { describe, expect, it } from "vitest";
import { withinCisPipelineCaps } from "./pipeline-lease";

describe("CIS pipeline caps", () => {
  it("allows a sweep to continue after the first ten CIS files", () => {
    // A chain stops at depth ten; the next sweep starts a fresh chain at hop ten.
    for (let hop = 10; hop < 12; hop += 1) {
      expect(
        withinCisPipelineCaps({
          stepsForSubmission: hop,
          stepsForLeadToday: hop,
          stepsToday: hop,
          hop,
        }),
      ).toBe(true);
    }
  });

  it("still stops at the per-submission claim limit", () => {
    expect(
      withinCisPipelineCaps({
        stepsForSubmission: 29,
        stepsForLeadToday: 29,
        stepsToday: 29,
        hop: 29,
      }),
    ).toBe(true);
    expect(
      withinCisPipelineCaps({
        stepsForSubmission: 30,
        stepsForLeadToday: 30,
        stepsToday: 30,
        hop: 30,
      }),
    ).toBe(false);
  });
});
