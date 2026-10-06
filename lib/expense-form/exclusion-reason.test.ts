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

  it("keeps an empty Some work selection editable", () => {
    const pending: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
      selectedLineKeys: [],
    };
    expect(exclusionReasonFor(proposed, pending, false, true)).toBeNull();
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

  // ── Whole-group against per-line, the distinction Task 10A added ───────────
  it("reads a PARTLY refused group as claimable, not claimed_elsewhere", () => {
    // Per-line dispositions let one cluster of a group be refused while another
    // is claimed, so the group lands in BOTH of `applyAnswers`' buckets and
    // `cardStatusFor` reports it `ready_for_draft`. `claimed_elsewhere` carries
    // no control at all (`fieldsFor`), so returning it here left the subbie
    // looking at a live figure with nothing on the card to change it.
    const accepted: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    expect(
      exclusionReasonFor(proposed, accepted, false, true, true),
    ).toBeNull();
  });

  it("still reads a group with NO surviving claim as claimed_elsewhere", () => {
    // The contrast that makes the assertion above mean something: it is the
    // presence of a claim that changes the verdict, not the new parameter
    // existing.
    const accepted: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    expect(exclusionReasonFor(proposed, accepted, false, true, false)).toBe(
      "claimed_elsewhere",
    );
  });

  it("keeps a partly refused NON-proposed group's own correction control", () => {
    // A `personal` group the customer rescued, then partly refused per line.
    // The whole-group branch would have stamped `claimed_elsewhere` and stripped
    // the category picker they had just used; the partial case falls through to
    // the outcome-derived reason, so the route back survives.
    const personal: Proposal["outcome"] = {
      kind: "personal",
      confidence: "medium",
      reason: "General online retailer.",
    };
    const rescue: Answer = {
      questionId: "personal_spend:amazon",
      kind: "personal_spend",
      category: "tools_and_equipment",
    };
    expect(exclusionReasonFor(personal, rescue, false, true, true)).toBe(
      "personal",
    );
  });
});
