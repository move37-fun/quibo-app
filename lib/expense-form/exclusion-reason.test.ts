import { describe, expect, it } from "vitest";
import type { Proposal } from "@/lib/expense-categorize/types";
import type { Answer } from "@/lib/live-questions/types";
import { exclusionReasonFor } from "./exclusion-reason";

const proposed: Proposal["outcome"] = {
  kind: "proposed",
  category: "materials",
  confidence: "high",
  reason: "Builders' merchant.",
};

describe("exclusionReasonFor", () => {
  it("reads a deny-list hit as never_allowable", () => {
    expect(
      exclusionReasonFor(
        { kind: "never_allowable", matched: "parking fine" },
        undefined,
        false,
      ),
    ).toBe("never_allowable");
  });

  it("reads a classifier personal call as personal", () => {
    expect(
      exclusionReasonFor(
        {
          kind: "personal",
          confidence: "high",
          reason: "Looks like household spending.",
        },
        undefined,
        false,
      ),
    ).toBe("personal");
  });

  it("splits unplaceable on whether the group is a cash withdrawal", () => {
    const unplaceable: Proposal["outcome"] = {
      kind: "unplaceable",
      reason: "Cannot tell what this merchant sells.",
    };
    expect(exclusionReasonFor(unplaceable, undefined, false)).toBe(
      "place_unknown",
    );
    expect(exclusionReasonFor(unplaceable, undefined, true)).toBe(
      "cash_withdrawal",
    );
  });

  it("reads a customer's own decline as declined", () => {
    const declined: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, declined, false)).toBe("declined");
  });

  // An ACCEPTED proposal is not excluded at all, and must not be given a reason
  // just because it has an answer.
  it("returns null for an accepted proposal", () => {
    const accepted: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, accepted, false)).toBeNull();
  });

  it("returns null for an unanswered proposal", () => {
    expect(exclusionReasonFor(proposed, undefined, false)).toBeNull();
  });

  // ── The double-claim refusal, which this function cannot see on its own ──
  it("reads an accepted proposal applyAnswers excluded via a double-claim refusal as claimed_elsewhere", () => {
    const accepted: Answer = {
      questionId: "confirm_batch:energyco",
      kind: "confirm_batch",
      accepted: true,
      category: "use_of_home",
    };
    expect(exclusionReasonFor(proposed, accepted, false, true)).toBe(
      "claimed_elsewhere",
    );
  });

  it("reads an unanswered proposal applyAnswers already excluded (a mileage lock, before any answer) as claimed_elsewhere", () => {
    expect(exclusionReasonFor(proposed, undefined, false, true)).toBe(
      "claimed_elsewhere",
    );
  });

  it("still reads a decline as declined even when applyAnswers also excluded it", () => {
    // Order matters: `excludedByApply` must never override the more specific
    // "declined" answer with the generic double-claim fallback.
    const declined: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, declined, false, true)).toBe(
      "declined",
    );
  });
});
