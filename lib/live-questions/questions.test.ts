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
});
