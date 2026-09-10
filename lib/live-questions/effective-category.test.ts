import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { decidingAnswer, effectiveCategory } from "./effective-category";
import { type Answer, questionId } from "./types";

/**
 * Same fixture shape as apply.test.ts and questions.test.ts, kept local rather
 * than shared: these tests are about which ANSWER decides a proposal, so the
 * group only has to be a real `MerchantGroup` with a stable merchant key.
 */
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

describe("deny-list corrections", () => {
  it("lets a deny-list correction rescue a never_allowable group", () => {
    const denied = proposal("travis perkins", {
      kind: "never_allowable",
      matched: "payment on account",
    });
    const answer: Answer = {
      questionId: questionId("deny_list_correction", "travis perkins"),
      kind: "deny_list_correction",
      category: "materials",
    };
    const byId = new Map([[answer.questionId, answer]]);
    expect(decidingAnswer(denied, byId)).toBe(answer);
    expect(effectiveCategory(denied.outcome, answer)).toBe("materials");
  });

  it("keeps a never_allowable group excluded when the correction agrees with us", () => {
    const answer: Answer = {
      questionId: questionId("deny_list_correction", "dvla fine"),
      kind: "deny_list_correction",
      category: null,
    };
    expect(
      effectiveCategory(
        { kind: "never_allowable", matched: "parking fine" },
        answer,
      ),
    ).toBeNull();
  });

  it("leaves an uncorrected never_allowable group with no deciding answer", () => {
    // The absence of a correction must read as "nobody has said otherwise",
    // which `apply.ts` turns into the deny-list exclusion — never into a claim.
    const denied = proposal("dvla", {
      kind: "never_allowable",
      matched: "parking fine",
    });
    expect(decidingAnswer(denied, new Map())).toBeUndefined();
    expect(effectiveCategory(denied.outcome, undefined)).toBeNull();
  });
});
