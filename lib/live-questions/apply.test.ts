import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { applyAnswers } from "./apply";

function proposal(
  merchantKey: string,
  outcome: Proposal["outcome"],
  totalPence = 10_000,
): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence,
    },
    outcome,
  });
}

const motor = proposal("shell", {
  kind: "proposed",
  category: "motor_and_fuel",
  confidence: "high",
  reason: "Fuel.",
});
const actuals = {
  method: "actuals" as const,
  chosenAt: "2026-08-10",
  firstTaxYear: "2025/26",
};
const mileage = {
  method: "mileage" as const,
  chosenAt: "2026-08-10",
  firstTaxYear: "2025/26",
};

describe("applyAnswers", () => {
  it("keeps 'said no' distinct from 'not asked yet'", () => {
    // Collapsing these makes an unasked question read as a declined claim — a
    // silent UNDER-claim, as invisible as the over-claim direction.
    const declined = applyAnswers(
      [motor],
      [
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: false,
          category: null,
        },
      ],
      actuals,
    );
    // Declined: the merchant lands in `excluded` and stops being asked about.
    expect(declined.excluded).toHaveLength(1);
    expect(
      declined.outstanding.some(
        (q) => "group" in q && q.group.merchantKey === "shell",
      ),
    ).toBe(false);

    const unasked = applyAnswers([motor], [], actuals);
    // Never asked: nothing is excluded, and the merchant is STILL being asked about.
    // Asserted per-merchant, not by count — case-level questions (use_of_home_hours,
    // missing_vehicle_costs) are always present, so a count assertion here would pass
    // even if the merchant question vanished.
    expect(unasked.excluded).toHaveLength(0);
    expect(
      unasked.outstanding.some(
        (q) => "group" in q && q.group.merchantKey === "shell",
      ),
    ).toBe(true);
  });

  it("lets no motor proposal reach confirmed when mileage was chosen", () => {
    // THE double-claim guard. Vehicle capital allowances included.
    const applied = applyAnswers(
      [motor],
      [
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
  });

  it("reduces a claim by the private-use percentage the customer gave", () => {
    const phone = proposal(
      "vodafone",
      {
        kind: "proposed",
        category: "phone_and_internet",
        confidence: "high",
        reason: "Mobile.",
      },
      10_000,
    );
    const applied = applyAnswers(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 10,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(9_000);
  });

  it("marks cash as an assertion, never as a document", () => {
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyAnswers(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 30_000,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
    expect(applied.confirmed[0]?.claimablePence).toBe(30_000);
  });

  it("never claims a capital item", () => {
    const digger = proposal("plant hire ltd", {
      kind: "capital_item",
      reason: "Plant.",
    });
    const applied = applyAnswers(
      [digger],
      [
        {
          questionId: "capital_item:plant hire ltd",
          kind: "capital_item",
          acknowledged: true,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("confirms the plain happy path: accepted, no apportionment", () => {
    // This is the path almost every real transaction takes. Asserted field by
    // field, not as one deep-equal, so a drift in any single property shows up
    // as which one broke rather than "the object changed".
    const tools = proposal(
      "screwfix",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tools.",
      },
      5_000,
    );
    const applied = applyAnswers(
      [tools],
      [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("tools_and_equipment");
    expect(applied.confirmed[0]?.claimablePence).toBe(5_000);
    expect(applied.confirmed[0]?.evidence).toBe("document");
  });

  it("excludes a never_allowable outcome without asking about it", () => {
    // Deny-list hits are stated, never asked — and must never slip into confirmed.
    const fine = proposal(
      "hmrc penalty",
      { kind: "never_allowable", matched: "HMRC penalty" },
      20_000,
    );
    const applied = applyAnswers([fine], [], actuals);
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded[0]?.reason).toContain("HMRC penalty");
  });

  it("leaves an unanswered unplaceable proposal outstanding, not excluded", () => {
    // The three-bucket guard on THIS branch specifically: the bare `continue`
    // here must mean "not asked yet", never "declined".
    const mystery = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyAnswers([mystery], [], actuals);
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("confirms a place_unknown answer as an assertion for the full amount", () => {
    // The customer told us what it was; the statement did not — same evidence
    // rule as cash, for a different reason.
    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyAnswers(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
    expect(applied.confirmed[0]?.claimablePence).toBe(15_000);
  });

  it("excludes cash_withdrawal and place_unknown answers that say 'not business'", () => {
    // A subbie saying "that wasn't business" must never produce a claim, for
    // either unplaceable sub-kind.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const cashApplied = applyAnswers(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: null,
          spentPence: 0,
        },
      ],
      actuals,
    );
    expect(cashApplied.excluded).toHaveLength(1);
    expect(cashApplied.confirmed).toHaveLength(0);

    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const unknownApplied = applyAnswers(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: null,
        },
      ],
      actuals,
    );
    expect(unknownApplied.excluded).toHaveLength(1);
    expect(unknownApplied.confirmed).toHaveLength(0);
  });

  it("resolves confirm_group through its own question id, not confirm_batch's", () => {
    // Medium/low confidence uses a DIFFERENT question id string. A bug here
    // would silently drop every low-confidence claim.
    const paint = proposal(
      "b&q",
      {
        kind: "proposed",
        category: "materials",
        confidence: "medium",
        reason: "Materials.",
      },
      8_000,
    );
    const applied = applyAnswers(
      [paint],
      [
        {
          questionId: "confirm_group:b&q",
          kind: "confirm_group",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(8_000);
  });

  it("lets the customer override the proposed category", () => {
    // The customer is the authority; the categoriser only proposes. Confirmed
    // must carry what they chose, not what was suggested.
    const kit = proposal(
      "toolstation",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tools.",
      },
      5_000,
    );
    const applied = applyAnswers(
      [kit],
      [
        {
          questionId: "confirm_batch:toolstation",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.category).toBe("materials");
  });

  it("excludes a cash withdrawal answered 'fuel' under a mileage lock", () => {
    // Review-caught double-claim leak: the unplaceable branch pushed straight
    // to confirmed with no mileage check at all. A subbie on mileage paying
    // cash for fuel must not get a motor_and_fuel claim alongside their
    // mileage claim.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyAnswers(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 40_000,
        },
      ],
      mileage,
    );
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("excludes a place_unknown answered 'fuel' under a mileage lock", () => {
    // Same leak, the other unplaceable sub-kind — the guard must cover both.
    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyAnswers(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("still confirms a cash-for-fuel claim under an actuals lock", () => {
    // The mileage guard's DIRECTION is load-bearing: over-correcting it (e.g.
    // dropping the `dropMotor &&` check) would silently deny every actuals
    // subbie their legitimate cash-bought-fuel claim — the same invisible
    // failure as the bug just fixed, pointing the other way.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyAnswers(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 30_000,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.claimablePence).toBe(30_000);
  });
});
