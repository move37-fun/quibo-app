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
});
