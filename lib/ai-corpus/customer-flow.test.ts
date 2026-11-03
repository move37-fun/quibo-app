import { expect, it } from "vitest";
import { asProposal, type MerchantGroup } from "@/lib/expense-categorize/types";
import type { Answer } from "@/lib/live-questions/types";
import {
  answersForDecisions,
  runCustomerAssertions,
  runReplacementSequence,
} from "./customer-flow";
import type { CorpusScenario } from "./types";

function scenario(path: string, expected: unknown): CorpusScenario {
  return {
    id: "specimen",
    version: "1",
    taxYear: "2025/26",
    resultType: "expected",
    executor: "live",
    inputs: [],
    assertions: [{ path, operator: "eq", expected }],
  };
}

function group(merchantKey: string, amount: number): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey,
    totalPence: amount,
    lines: [
      { date: "2025-09-10", description: merchantKey, moneyOutPence: amount },
    ],
  };
}

const turnover: Answer = {
  questionId: "turnover_declared",
  kind: "turnover_declared",
  turnoverPence: 3000000,
  cisDeductedPence: 600000,
};

it("adapts a reviewed merchant choice to the question the categorizer produced", () => {
  const high = asProposal({
    group: group("clear finance", 24000),
    outcome: {
      kind: "proposed",
      category: "motor_and_fuel",
      confidence: "high",
      reason: "Van",
    },
  });
  const unknown = asProposal({
    group: group("opaque lender", 18000),
    outcome: { kind: "unplaceable", reason: "Unknown payee" },
  });
  expect(
    answersForDecisions(
      [high, unknown],
      [
        { merchantKey: "clear finance", category: "motor_and_fuel" },
        { merchantKey: "opaque lender", category: "motor_and_fuel" },
      ],
    ),
  ).toEqual([
    expect.objectContaining({
      kind: "confirm_batch",
      questionId: "confirm_batch:clear finance",
    }),
    expect.objectContaining({
      kind: "place_unknown",
      questionId: "place_unknown:opaque lender",
    }),
  ]);
});

it("keeps unanswered merchant spend provisional and refuses to invent turnover", () => {
  const proposal = asProposal({
    group: group("supplier", 1000),
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Materials",
    },
  });
  const result = runCustomerAssertions({
    scenario: scenario("/customer/recompute/status", "missing_turnover"),
    proposals: [proposal],
    answers: [],
    taxYear: "2025/26",
    region: "rest_of_uk",
  });
  expect(result.actual).toMatchObject({
    customer: { confirmedCount: 0, recompute: { status: "missing_turnover" } },
  });
  expect(result.status).toBe("passed");
});

it("takes only customer-confirmed proposals into recomputed expenses", () => {
  const proposal = asProposal({
    group: group("supplier", 1000),
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Materials",
    },
  });
  const answer: Answer = {
    questionId: "confirm_batch:supplier",
    kind: "confirm_batch",
    accepted: true,
    category: "materials",
  };
  const result = runCustomerAssertions({
    scenario: scenario("/customer/recompute/box20", 10),
    proposals: [proposal],
    answers: [answer, turnover],
    taxYear: "2025/26",
    region: "rest_of_uk",
  });
  expect(result.actual).toMatchObject({
    customer: {
      confirmedCount: 1,
      confirmedPence: 1000,
      recompute: { box20: 10 },
    },
  });
  expect(result.status).toBe("passed");
});

it.each([
  ["rookvale cafe", "travel_and_subsistence", 1875],
  ["cis tax free cafe", "travel_and_subsistence", 1540],
  ["penalty free parking", "motor_and_fuel", 1200],
] as const)(
  "keeps the provisional category for %s out of a claim without work-use answers",
  (merchantKey, category, amount) => {
    const proposal = asProposal({
      group: group(merchantKey, amount),
      outcome: {
        kind: "proposed",
        category,
        confidence: "medium",
        reason:
          "The narrative identifies the activity, not its business purpose.",
      },
    });
    const unanswered = runCustomerAssertions({
      scenario: scenario("/customer/confirmedPence", 0),
      proposals: [proposal],
      answers: [turnover],
      taxYear: "2025/26",
      region: "rest_of_uk",
    });
    expect(unanswered.status).toBe("passed");
    expect(unanswered.actual).toMatchObject({
      customer: {
        confirmedCount: 0,
        confirmedMerchantKeys: [],
        outstandingKinds: expect.arrayContaining([
          category === "motor_and_fuel" ? "vehicle_roster" : "stays_away",
        ]),
        recompute: { box20: 0 },
      },
    });
    const personal = runCustomerAssertions({
      scenario: scenario("/customer/confirmedPence", 0),
      proposals: [proposal],
      answers: [
        turnover,
        { questionId: "stays_away", kind: "stays_away", staysAway: false },
        ...answersForDecisions([proposal], [{ merchantKey, category: null }]),
      ],
      taxYear: "2025/26",
      region: "rest_of_uk",
    });
    expect(personal.status).toBe("passed");
    expect(personal.actual).toMatchObject({
      customer: {
        confirmedCount: 0,
        excludedMerchantKeys: [merchantKey],
        recompute: { box20: 0 },
      },
    });
  },
);

it("keeps a card-bill settlement out of the tax claim", () => {
  const settlement = asProposal({
    group: group("card bill", 25000),
    outcome: { kind: "never_allowable", matched: "credit card settlement" },
  });
  const result = runCustomerAssertions({
    scenario: scenario("/customer/recompute/box20", 0),
    proposals: [settlement],
    answers: [turnover],
    taxYear: "2025/26",
    region: "rest_of_uk",
  });
  expect(result.status).toBe("passed");
  expect(result.actual).toMatchObject({
    customer: {
      confirmedCount: 0,
      excludedMerchantKeys: ["card bill"],
      recompute: { box20: 0 },
    },
  });
});

it("replays a changed statement through the production proposal-reuse rule", () => {
  const priorAnswer: Answer = {
    questionId: "confirm_group:b and q paint",
    kind: "confirm_group",
    accepted: true,
    category: "materials",
  };
  const result = runReplacementSequence({
    scenario: scenario("/replacement/staleAnswerReused", false),
    previousGroups: [group("b and q paint", 12000)],
    replacementGroups: [group("screwfix tools", 8000)],
    previousRows: [
      {
        id: "old-proposal",
        batchId: "old",
        leadId: "test",
        taxYear: "2025/26",
        merchantKey: "b and q paint",
        outcome: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Work paint",
        matched: null,
        model: "test",
        usage: null,
        proposedAt: "2026-10-01",
        proposedBy: null,
      },
    ],
    priorAnswers: [priorAnswer],
  });
  expect(result.status).toBe("passed");
  expect(result.actual).toMatchObject({
    replacement: {
      activeDebitPence: 8000,
      reusedProposalIds: [],
      retainedAnswerIds: [],
      reviewMerchantKeys: ["screwfix tools"],
      staleAnswerReused: false,
    },
  });
});
