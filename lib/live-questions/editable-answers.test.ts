import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { editableAnswers } from "./editable-answers";
import type { Vehicle } from "./method-lock";
import { type Answer, questionId } from "./types";

/**
 * What a customer may still change once every question has been answered.
 *
 * The cases below are about the ONE decision this module makes differently from the
 * obvious implementation: it probes the real `buildQuestions` with a single answer
 * removed, rather than rebuilding a `Question` from the stored answer's `kind`. The
 * first two tests are what that buys — an authentic question object, and silence
 * about an answer the deriver would no longer ask.
 *
 * `buildQuestions` is NOT mocked here. Mocking it would delete the whole point:
 * these tests exist to prove this module agrees with the deriver, and a stub would
 * only prove it agrees with the stub.
 */

function proposal(merchantKey: string, outcome: Proposal["outcome"]): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence: 1_000,
    },
    outcome,
  });
}

const screwfix = proposal("screwfix", {
  kind: "proposed",
  category: "materials",
  confidence: "high",
  reason: "A trade counter.",
});

const vodafone = proposal("vodafone", {
  kind: "proposed",
  category: "phone_and_internet",
  confidence: "high",
  reason: "A mobile network.",
});

const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };

const turnover: Answer = {
  questionId: "turnover_declared",
  kind: "turnover_declared",
  turnoverPence: 3_850_000,
  cisDeductedPence: 770_000,
};

const hours: Answer = {
  questionId: "use_of_home_hours",
  kind: "use_of_home_hours",
  hoursPerMonth: 25,
};

const confirmScrewfix: Answer = {
  questionId: questionId("confirm_batch", "screwfix"),
  kind: "confirm_batch",
  accepted: true,
  category: "materials",
};

const roster: Answer = {
  questionId: "vehicle_roster",
  kind: "vehicle_roster",
  vehicles: [VAN],
};

const method: Answer = {
  questionId: questionId("motor_method", VAN.id),
  kind: "motor_method",
  vehicleId: VAN.id,
  method: "mileage",
  businessMiles: 8_000,
};

const kindsOf = (entries: readonly { question: { kind: string } }[]) =>
  entries.map((e) => e.question.kind);

describe("editableAnswers", () => {
  it("returns the question the deriver builds, with its own fields intact", () => {
    // THE REASON THIS MODULE PROBES RATHER THAN RECONSTRUCTS. A confirm question
    // carries the merchant `group` and the proposed `category`; a hand-built
    // `{ id, kind }` would typecheck for the case-level kinds and be missing
    // everything the confirm screen renders from.
    const editable = editableAnswers({
      proposals: [screwfix],
      answers: [confirmScrewfix],
    });

    expect(editable).toHaveLength(1);
    const question = editable[0].question;
    expect(question.kind).toBe("confirm_batch");
    if (question.kind === "confirm_batch") {
      expect(question.group.merchantKey).toBe("screwfix");
      expect(question.group.exampleDescription).toBe("SCREWFIX");
      expect(question.category).toBe("materials");
    }
    // And the answer travels with it, so the row can say what was said.
    expect(editable[0].answer).toBe(confirmScrewfix);
  });

  it("says nothing about an answer the deriver would no longer ask", () => {
    // The merchant has dropped out of the batch — a re-categorise, or a
    // re-upload. The stored answer survives (the table is append-only), but there
    // is no question to re-open, and offering an edit would write a row nothing
    // reads.
    const editable = editableAnswers({
      proposals: [vodafone],
      answers: [confirmScrewfix],
    });

    expect(editable).toEqual([]);
  });

  it("excludes the two answers HMRC and the vehicle table fix in place", () => {
    // Reusing `replaceability` rather than re-deciding it here is what stops this
    // surface and the in-flow Back button disagreeing about what is editable.
    const editable = editableAnswers({
      proposals: [],
      answers: [roster, method, turnover],
      knownVehicles: [VAN],
    });

    expect(kindsOf(editable)).toEqual(["turnover_declared"]);
  });

  it("offers the case-level figures with no proposals at all", () => {
    // The labour-only subbie: nothing uploaded, nothing categorised, but every
    // unconditional question answered. These are exactly the "previously entered
    // figures" item 16 was about, so they must be reachable in this state.
    //
    // `hours` is included alongside `turnover` deliberately, even though it does
    // NOT appear in the expectation below: since 8 Sep 2026 `use_of_home_hours`
    // is reached only through "Anything else?", so `buildQuestions` never asks
    // for it any more and property 2 (an answer the deriver would no longer ask
    // is not offered) correctly drops it — this pins that it is silently
    // excluded rather than crashing or reappearing.
    const editable = editableAnswers({
      proposals: [],
      answers: [hours, turnover],
    });

    expect(kindsOf(editable)).toEqual(["turnover_declared"]);
  });

  it("puts the case-level figures before the per-merchant rows", () => {
    // Presentation, but deliberate: someone opening this screen is looking for a
    // figure they typed, not for the twelfth merchant they confirmed.
    const editable = editableAnswers({
      proposals: [screwfix],
      answers: [confirmScrewfix, hours, turnover],
    });

    // `hours` (use_of_home_hours) is no longer offered — see the previous test.
    expect(kindsOf(editable)).toEqual(["turnover_declared", "confirm_batch"]);
  });

  it("is stable across calls with the answers in a different order", () => {
    // The store returns latest-per-question in no guaranteed order, and a list
    // that reshuffles between renders of the same case would move the Change
    // button out from under a finger mid-press.
    const one = editableAnswers({
      proposals: [screwfix],
      answers: [turnover, confirmScrewfix, hours],
    });
    const two = editableAnswers({
      proposals: [screwfix],
      answers: [hours, turnover, confirmScrewfix],
    });

    expect(kindsOf(one)).toEqual(kindsOf(two));
  });

  it("returns nothing when nothing has been answered", () => {
    expect(editableAnswers({ proposals: [screwfix], answers: [] })).toEqual([]);
  });
});
