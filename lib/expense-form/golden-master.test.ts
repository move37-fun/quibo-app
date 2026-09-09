// lib/expense-form/golden-master.test.ts
import { describe, expect, it } from "vitest";
import { buildExpenseForm } from "./build";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "./specimen-fixture";

/**
 * Rich's question-rules doc §12: "From the customer's current answers,
 * tools/materials contribute £10,200 and the phone £319.20 to the illustrated
 * draft: £10,519.20."
 */
const EXPECTED_DRAFT_PENCE = 1_051_920;

describe("Rich's specimen — the golden master", () => {
  function form() {
    return buildExpenseForm({
      proposals: specimenProposals(),
      answers: specimenAnswers(),
      // Resolution 2: the van's percentage is keyed on the VEHICLE
      // (`vehicle_private_use:<id>`), so the form needs to know the vehicle
      // the specimen's roster answer names.
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
      isSpecimen: true,
    });
  }

  it("produces a draft total of exactly £10,519.20", () => {
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
  });

  it("claims tools and materials in full and the phone at 70%", () => {
    const cards = form().cards;
    const materials = cards.find((c) => c.id === "materials");
    const phone = cards.find((c) => c.id === "phone");
    expect(materials?.status).toBe("ready_for_draft");
    expect(materials?.claimablePence).toBe(1_020_000);
    expect(phone?.claimablePence).toBe(31_920);
    // 45600 × 0.70 = 31920 exactly. No rounding to argue about.
  });

  it("renders the materials card's own answer back, not just its total", () => {
    // ⚠️ THE ASSERTION EVERY OTHER ONE HERE MISSES. Totals, statuses and
    // claimable amounts all came out right while the materials card's choice
    // control rendered EMPTY above "£10,200.00 confirmed for work" — the
    // read-back looked the confirmation up under `confirm_group:materials`
    // while the specimen (like any high-confidence proposal) stores it under
    // `confirm_batch:materials`. A card that shows a confirmed figure above an
    // unanswered question is the one thing this screen exists not to do, and
    // no figure assertion can see it.
    const materials = form().cards.find((c) => c.id === "materials");
    expect(
      materials?.fields.find((f) => f.id === "business_use")?.answer,
    ).toEqual({ kind: "choice", value: "all" });
  });

  it("HOLDS the van at a possible £1,488 even though its percentage is answered", () => {
    // ⚠️ THE CASE THAT PROVES THE MODEL. The 80% work-use answer IS present
    // (as `vehicle_private_use:specimen-van`, keyed on the VEHICLE per
    // resolution 2). The van is still held, because the previous claim method
    // is unknown — Rich: "Hold the van's £1,488 candidate amount until the
    // previous method and split basis are resolved." An implementation that
    // treats an answered percentage as sufficient produces £12,007.20 and
    // reconciles perfectly.
    const van = form().cards.find((c) => c.presentationCategory === "vehicle");
    expect(van?.status).not.toBe("ready_for_draft");
    expect(van?.claimablePence).toBeNull();
    expect(van?.possiblePence).toBe(148_800);
    expect(van?.statementTotalPence).toBe(186_000);
  });

  it("holds Arco and the accountant with no possible figure at all", () => {
    // Nothing has established what share qualifies, so there is no amount to
    // show — only what was found.
    for (const id of ["clothes", "accountant"]) {
      const card = form().cards.find((c) => c.id === id);
      expect(card?.status).toBe("needs_answer");
      expect(card?.claimablePence).toBeNull();
      expect(card?.possiblePence).toBeNull();
    }
    expect(
      form().cards.find((c) => c.id === "clothes")?.statementTotalPence,
    ).toBe(37_200);
    expect(
      form().cards.find((c) => c.id === "accountant")?.statementTotalPence,
    ).toBe(54_000);
  });

  it("gives the food group no card and never sums its estimate three times", () => {
    // Rich §12: "The £300 is a group-level estimate across Tesco/Greggs/Subway.
    // Do not assign invented business amounts to individual food transactions or
    // sum it three times."
    const cards = form().cards;
    expect(cards.map((c) => c.id)).not.toContain("food");
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
    expect(form().heldTotalPence).toBe(148_800);
  });

  it("produces no card for drawings, tax, the fine or the CIS receipts", () => {
    const ids = form().cards.map((c) => c.id);
    for (const id of ["drawings", "tax", "fine", "cis"]) {
      expect(ids).not.toContain(id);
    }
  });

  it("marks the form as specimen so it cannot be authorised as a real claim", () => {
    expect(form().isSpecimen).toBe(true);
  });

  it("adds no home-working amount for five hours a month", () => {
    // Below the 25-hour floor, `useOfHomeMonthlyRate` returns null — so there is
    // no flat-rate claim, and nothing should appear in either total.
    expect(form().draftTotalPence).toBe(EXPECTED_DRAFT_PENCE);
  });
});
