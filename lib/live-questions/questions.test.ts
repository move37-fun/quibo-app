import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { buildQuestions } from "./questions";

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

const motor = proposal("shell", {
  kind: "proposed",
  category: "motor_and_fuel",
  confidence: "high",
  reason: "A fuel retailer.",
});

describe("buildQuestions", () => {
  it("asks the method question FIRST when motor spend is present and unlocked", () => {
    // It gates whether the other motor questions exist at all, so nothing else
    // may be asked ahead of it.
    const questions = buildQuestions([motor], [], null);
    expect(questions[0]?.kind).toBe("motor_method");
  });

  it("does not re-ask the method question once a lock exists", () => {
    const questions = buildQuestions([motor], [], {
      method: "actuals",
      chosenAt: "2026-08-10",
      firstTaxYear: "2025/26",
    });
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
  });

  it("drops every motor question when mileage was chosen", () => {
    // The double-claim guard, at the question layer.
    const questions = buildQuestions([motor], [], {
      method: "mileage",
      chosenAt: "2026-08-10",
      firstTaxYear: "2025/26",
    });
    expect(
      questions.some((q) => "group" in q && q.group.merchantKey === "shell"),
    ).toBe(false);
  });

  it("asks a cash withdrawal as cash, not as an unsure merchant", () => {
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions([cash], [], null);
    expect(questions.map((q) => q.kind)).toContain("cash_withdrawal");
    expect(questions.map((q) => q.kind)).not.toContain("place_unknown");
  });

  it("never asks about a never-allowable group", () => {
    // Aaron's deny list is regulated; the customer does not overrule it.
    // Asserted per-merchant, NOT as a total count: `use_of_home_hours` is
    // case-level and always present (see below), so a length assertion here
    // would be testing the wrong thing.
    const fine = proposal("parking fine", {
      kind: "never_allowable",
      matched: "parking fine",
    });
    const questions = buildQuestions([fine], [], null);
    expect(
      questions.some(
        (q) => "group" in q && q.group.merchantKey === "parking fine",
      ),
    ).toBe(false);
    expect(questions.some((q) => q.kind === "use_of_home_hours")).toBe(true);
  });

  it("drops a question once it has been answered", () => {
    const unknown = proposal("acme ltd", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const answered = buildQuestions(
      [unknown],
      [
        {
          questionId: "place_unknown:acme ltd",
          kind: "place_unknown",
          category: "materials",
        },
      ],
      { method: "actuals", chosenAt: "2026-08-10", firstTaxYear: "2025/26" },
    );
    expect(
      answered.some((q) => "group" in q && q.group.merchantKey === "acme ltd"),
    ).toBe(false);
  });

  it("always asks use-of-home, because no bank line can ever reveal it", () => {
    // config/expense-categories.ts on needsCustomerHours: "no bank line reveals
    // how many hours someone worked at their kitchen table". Gating this on a
    // proposal existing would mean NEVER asking it — a silent under-claim.
    expect(
      buildQuestions([], [], null).some((q) => q.kind === "use_of_home_hours"),
    ).toBe(true);
  });

  it("always asks turnover, because nothing stored carries it", () => {
    // `leads` holds no turnover, the calculator's figures live only in an
    // analytics payload, and an imported cohort lead never saw a calculator —
    // so recompute has no figure at all unless this is asked. Gating it on a
    // proposal existing would make a clean-statement subbie unrecomputable.
    expect(
      buildQuestions([], [], null).some((q) => q.kind === "turnover_declared"),
    ).toBe(true);
  });

  it("asks for use-of-home MONTHS once the hours answer clears the floor", () => {
    // HMRC's flat rate is per month, so the duration is a separate question —
    // assuming twelve would over-claim for a part-year trader.
    const questions = buildQuestions(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 60,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "use_of_home_months")).toBe(true);
  });

  it("does NOT ask for months when the hours answer earns no claim", () => {
    // Below 25 hours useOfHomeMonthlyRate returns null, so there is no
    // flat-rate claim for a month count to scale — asking would be friction on
    // a question they have already effectively answered "no" to.
    const questions = buildQuestions(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 10,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "use_of_home_months")).toBe(false);
  });

  it("does NOT ask for months before the hours question is answered at all", () => {
    // Unanswered is not the same as "answered below the floor": asking for a
    // duration before knowing whether there is a claim puts the questions in a
    // nonsensical order.
    expect(
      buildQuestions([], [], null).some((q) => q.kind === "use_of_home_months"),
    ).toBe(false);
  });

  it("uses confidence to choose confirm_batch vs confirm_group, and never to drop", () => {
    // Confidence only changes HOW something is asked, never WHETHER — a
    // low-confidence guess must not be silently discarded.
    const high = proposal("toolstation", {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Tool retailer.",
    });
    const medium = proposal("wickes", {
      kind: "proposed",
      category: "materials",
      confidence: "medium",
      reason: "Builders merchant.",
    });
    const low = proposal("unknown supplier", {
      kind: "proposed",
      category: "materials",
      confidence: "low",
      reason: "Possible materials supplier.",
    });
    const questions = buildQuestions([high, medium, low], [], null);
    const kindFor = (merchantKey: string) =>
      questions.find((q) => "group" in q && q.group.merchantKey === merchantKey)
        ?.kind;

    expect(kindFor("toolstation")).toBe("confirm_batch");
    expect(kindFor("wickes")).toBe("confirm_group");
    // Low confidence still produces a question — it is asked individually,
    // not dropped.
    expect(kindFor("unknown supplier")).toBe("confirm_group");
  });

  it("adds an apportionment question only once the category has been accepted", () => {
    // The derived-not-static property the whole design rests on: apportionment
    // must not exist ahead of the acceptance that justifies it.
    const phone = proposal("vodafone", {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Phone and broadband provider.",
    });

    const beforeAccept = buildQuestions([phone], [], {
      method: "actuals",
      chosenAt: "2026-08-10",
      firstTaxYear: "2025/26",
    });
    expect(beforeAccept.some((q) => q.kind === "apportionment")).toBe(false);

    const afterAccept = buildQuestions(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      { method: "actuals", chosenAt: "2026-08-10", firstTaxYear: "2025/26" },
    );
    expect(
      afterAccept.some(
        (q) =>
          q.kind === "apportionment" &&
          "group" in q &&
          q.group.merchantKey === "vodafone",
      ),
    ).toBe(true);
  });

  const actuals = {
    method: "actuals" as const,
    chosenAt: "2026-08-10",
    firstTaxYear: "2025/26",
  };

  it("asks the method question for motor spend the CUSTOMER asserted, not only motor the model proposed", () => {
    // A subbie whose fuel is bought with cash never had a proposed
    // motor_and_fuel group, so no method lock was ever written — and the next
    // year they were asked fresh and could pick mileage, the silent
    // year-to-year switch the lock exists to prevent.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      null,
    );
    expect(questions[0]?.kind).toBe("motor_method");
  });

  it("does not invent a method question for an asserted NON-motor category", () => {
    // The direction guard: over-correcting the above would ask every subbie who
    // ever spent cash to choose a vehicle method they have no vehicle for.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 4_000,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
  });

  it("prompts for the vehicle costs a cash-bought-fuel answer reveals", () => {
    // Same predicate as the method question, so the absence-is-a-question rule
    // has to follow it: an actuals subbie whose only motor evidence is a cash
    // withdrawal still needs asking about tax, MOT and insurance.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "missing_vehicle_costs")).toBe(
      true,
    );
  });

  it("asks for apportionment on a cash withdrawal answered as an apportionable category", () => {
    // Otherwise identical spend is treated two different ways: a proposed motor
    // group gets asked, while the same money arriving as cash is claimed at
    // 100%. Over-claim, and invisible.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      actuals,
    );
    expect(
      questions.some(
        (q) =>
          q.kind === "apportionment" &&
          "group" in q &&
          q.group.merchantKey === "cash withdrawal barclays",
      ),
    ).toBe(true);
  });

  it("asks for apportionment on an unplaceable merchant answered as phone & internet", () => {
    const unknown = proposal("acme comms", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [unknown],
      [
        {
          questionId: "place_unknown:acme comms",
          kind: "place_unknown",
          category: "phone_and_internet",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(true);
  });

  it("asks for apportionment when a confirm answer OVERRIDES into an apportionable category", () => {
    // The question set must follow the answered category, not the proposed one.
    const tools = proposal("toolstation", {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Tool retailer.",
    });
    const questions = buildQuestions(
      [tools],
      [
        {
          questionId: "confirm_batch:toolstation",
          kind: "confirm_batch",
          accepted: true,
          category: "phone_and_internet",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(true);
  });

  it("stops asking for apportionment when a confirm answer OVERRIDES out of one", () => {
    const phone = proposal("vodafone", {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Phone and broadband provider.",
    });
    const questions = buildQuestions(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  it("never asks apportionment for spend a mileage lock already excludes", () => {
    // It would be a question about a claim that cannot exist.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = buildQuestions(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      { method: "mileage", chosenAt: "2026-08-10", firstTaxYear: "2025/26" },
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  it("STILL asks about a group proposed as use of home, even though it can never be claimed as one", () => {
    // apply.ts refuses to claim under use_of_home (the hours-banded flat rate
    // already covers that spend), but the question is the customer's ONLY route
    // to correct a mis-proposed category — a household-looking merchant that was
    // actually materials is perfectly claimable. Dropping the question to save a
    // tap would silently lose it, which is the invisible under-claim direction.
    const energy = proposal("british gas", {
      kind: "proposed",
      category: "use_of_home",
      confidence: "medium",
      reason: "Household energy.",
    });
    const questions = buildQuestions([energy], [], actuals);
    expect(
      questions.some(
        (q) =>
          q.kind === "confirm_group" &&
          "group" in q &&
          q.group.merchantKey === "british gas",
      ),
    ).toBe(true);
  });

  it("gates missing_vehicle_costs on actuals AND motor spend", () => {
    // On mileage there are no motor costs to be missing; with no vehicle at
    // all we must not ask a subbie without one about their MOT.
    expect(
      buildQuestions([motor], [], {
        method: "actuals",
        chosenAt: "2026-08-10",
        firstTaxYear: "2025/26",
      }).some((q) => q.kind === "missing_vehicle_costs"),
    ).toBe(true);
    expect(
      buildQuestions([motor], [], {
        method: "mileage",
        chosenAt: "2026-08-10",
        firstTaxYear: "2025/26",
      }).some((q) => q.kind === "missing_vehicle_costs"),
    ).toBe(false);
    expect(
      buildQuestions([], [], {
        method: "actuals",
        chosenAt: "2026-08-10",
        firstTaxYear: "2025/26",
      }).some((q) => q.kind === "missing_vehicle_costs"),
    ).toBe(false);
  });
});
