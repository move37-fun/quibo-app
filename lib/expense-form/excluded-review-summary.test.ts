import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import { asConfirmed, type ConfirmedClaim } from "@/lib/live-questions/types";
import { excludedReviewSummary } from "./excluded-review-summary";
import { dispositionKeys } from "./scope";

const lines = [
  { date: "2025-05-01", description: "PRIVATE SHOP", moneyOutPence: 10_000 },
  { date: "2025-06-01", description: "PRIVATE SHOP", moneyOutPence: 20_000 },
];
const personal = asProposal({
  group: {
    merchantKey: "shop",
    exampleDescription: "Private shop",
    lines,
    totalPence: 30_000,
  },
  outcome: {
    kind: "personal",
    confidence: "high",
    reason: "Private shopping.",
    personalReason: "other",
  },
});
const customerPersonal = asProposal({
  group: {
    merchantKey: "tools",
    exampleDescription: "Tools",
    lines: [{ ...lines[0], description: "TOOLS" }],
    totalPence: 10_000,
  },
  outcome: {
    kind: "proposed",
    category: "materials",
    confidence: "high",
    reason: "Materials.",
  },
});
const keys = dispositionKeys(lines);
const answer = {
  questionId: "personal_spend:shop",
  kind: "personal_spend" as const,
  category: "materials" as const,
};

function claim(
  sourceLineKeys: readonly string[] | undefined,
  claimablePence: number,
): ConfirmedClaim {
  return {
    proposal: asConfirmed(personal, answer),
    category: "materials",
    claimablePence,
    evidence: "customer_assertion",
    basis: null,
    ...(sourceLineKeys ? { sourceLineKeys } : {}),
  };
}

function applied(confirmed: readonly ConfirmedClaim[]): AppliedAnswers {
  return {
    confirmed,
    excluded: [],
    outstanding: [],
    lineEditableMerchantKeys: new Set(),
    groupWorkShareByMerchantKey: new Map(),
  };
}

describe("excludedReviewSummary", () => {
  it("moves only a confirmed payment identity out of left out and into its chosen group", () => {
    const summary = excludedReviewSummary(
      [personal],
      applied([claim([keys[0]], 5_000)]),
    );
    expect(summary).toMatchObject({
      leftOutPence: 20_000,
      rescuedFoundPence: 10_000,
      rescuedPaymentCount: 1,
    });
    expect(summary.rows).toMatchObject([
      {
        merchantKey: "shop",
        reasonId: "personal",
        leftOutPence: 20_000,
        rescuedFoundPence: 10_000,
      },
    ]);
    expect(summary.destinations).toMatchObject([
      { groupId: "materials", foundPence: 10_000, countedPence: 5_000 },
    ]);
  });

  it("counts a whole rescued group once and leaves none behind", () => {
    const summary = excludedReviewSummary(
      [personal],
      applied([claim(undefined, 15_000)]),
    );
    expect(summary.leftOutPence).toBe(0);
    expect(summary.rescuedFoundPence).toBe(30_000);
    expect(summary.rescuedPaymentCount).toBe(2);
    expect(summary.destinations[0]).toMatchObject({
      foundPence: 30_000,
      countedPence: 15_000,
    });
  });

  it("keeps pending corrections and blocked claims left out", () => {
    const pending = excludedReviewSummary([personal], applied([]));
    expect(pending).toMatchObject({
      leftOutPence: 30_000,
      rescuedFoundPence: 0,
      rescuedPaymentCount: 0,
    });
    const blocked: AppliedAnswers = {
      ...applied([]),
      excluded: [
        { group: personal.group, reason: "Already claimed another way." },
      ],
    };
    expect(excludedReviewSummary([personal], blocked).leftOutPence).toBe(
      30_000,
    );
  });

  it("ignores a customer's All personal choice for an AI-proposed merchant", () => {
    const summary = excludedReviewSummary(
      [customerPersonal, personal] as readonly Proposal[],
      applied([]),
    );
    expect(summary.rows).toHaveLength(1);
    expect(summary.rows[0].merchantKey).toBe("shop");
  });
});
