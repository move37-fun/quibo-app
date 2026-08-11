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

  it("claims a big plant purchase IN FULL — the cash basis, not a set-aside", () => {
    // Aaron chose the cash basis for everyone, 7 Aug 2026: "payments for tools,
    // plant and equipment are simply claimed as ordinary expenses in the year
    // they're paid, so they go into the box 20 total like any other cost — the
    // £3,000 digger is treated the same as the £30 drill."
    //
    // This test replaces one asserting the OPPOSITE ("never claims a capital
    // item"), which excluded the spend and would have dropped a £3,000 purchase
    // out of box 20 — an under-claim that reconciles perfectly against every
    // other figure on the page. Amount is deliberately large: nothing in this
    // path may branch on it.
    const digger = proposal(
      "plant hire ltd",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Plant and equipment supplier.",
      },
      300_000,
    );
    const applied = applyAnswers(
      [digger],
      [
        {
          questionId: "confirm_batch:plant hire ltd",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("tools_and_equipment");
    expect(applied.confirmed[0]?.claimablePence).toBe(300_000);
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

  it("excludes a confirm_batch answer that OVERRIDES the category to fuel under a mileage lock", () => {
    // The guard and the claim must test the SAME category. Guarding on the
    // PROPOSED category while filing under the ANSWERED one let a customer
    // override a non-motor merchant to motor_and_fuel and have it confirmed
    // under a mileage lock — the double-claim the lock exists to prevent,
    // reachable through POST /api/dashboard/answers, which accepts any of the
    // nine categories.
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
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("excludes a confirm_group answer that OVERRIDES the category to fuel under a mileage lock", () => {
    // Same leak on the medium/low-confidence path — one guard, both question
    // kinds, because they differ only in the question id they resolve through.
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
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("apportions a cash withdrawal answered as an apportionable category", () => {
    // The claim must follow the same rule as the question: money the customer
    // routed into motor or phone gets their private-use percentage taken off,
    // whatever shape the transaction arrived in.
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
        {
          questionId: "apportionment:cash withdrawal barclays",
          kind: "apportionment",
          privateUsePercent: 20,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(24_000);
  });

  it("ignores an apportionment answer once the category no longer needs one", () => {
    // The apportionment answer is keyed on the MERCHANT, so re-answering the
    // merchant as something that needs no percentage would otherwise keep
    // shaving that percentage off — a silent under-claim.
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
          category: "materials",
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 10,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(10_000);
  });

  it("refuses to claim a group whose effective category is use of home, with an explanation", () => {
    // Same double-claim shape as mileage-plus-motor-costs. Use of home is
    // claimed from HMRC's hours-banded flat rate against the hours the customer
    // declares (`use_of_home_hours`), so the flat rate ALREADY covers this
    // spend — adding the transaction on top counts it twice, and apportioning
    // household bills is the one method Aaron explicitly declined.
    const energy = proposal(
      "british gas",
      {
        kind: "proposed",
        category: "use_of_home",
        confidence: "medium",
        reason: "Household energy.",
      },
      24_000,
    );
    const applied = applyAnswers(
      [energy],
      [
        {
          questionId: "confirm_group:british gas",
          kind: "confirm_group",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
    // Customer-readable and SPECIFIC — this reason ends up in the backup pack,
    // so it has to read as an explanation a subbie could follow.
    expect(applied.excluded[0]?.reason).toContain("hours you tell us");
  });

  it("claims a use-of-home group normally once the customer re-categorises it", () => {
    // The reason the question is still asked at all: the categoriser proposes,
    // the customer decides. A household-looking merchant that was actually
    // materials is claimable, and never asking would silently lose it.
    const merchant = proposal(
      "british gas",
      {
        kind: "proposed",
        category: "use_of_home",
        confidence: "medium",
        reason: "Household energy.",
      },
      24_000,
    );
    const applied = applyAnswers(
      [merchant],
      [
        {
          questionId: "confirm_group:british gas",
          kind: "confirm_group",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(24_000);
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
