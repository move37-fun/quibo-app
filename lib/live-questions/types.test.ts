import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import { asConfirmed, questionId } from "./types";

describe("questionId", () => {
  it("is stable for the same merchant across separate categoriser runs", () => {
    // THE trap this exists to prevent: derive an id from array position and a
    // re-parse orphans every answer the customer already gave — or worse,
    // matches an old answer to a different merchant.
    expect(questionId("confirm_group", "shell")).toBe(
      questionId("confirm_group", "shell"),
    );
  });

  it("distinguishes kinds for one merchant", () => {
    expect(questionId("confirm_group", "shell")).not.toBe(
      questionId("apportionment", "shell"),
    );
  });

  it("needs no merchant for the case-level questions", () => {
    expect(questionId("use_of_home_hours")).toBe("use_of_home_hours");
  });
});

describe("asConfirmed", () => {
  it("cannot be called without an answer", () => {
    const proposal = asProposal({
      group: {
        merchantKey: "shell",
        exampleDescription: "SHELL 1234",
        lines: [],
        totalPence: 0,
      },
      outcome: { kind: "unplaceable", reason: "unknown" },
    });
    // @ts-expect-error a confirmation cannot be minted without the customer
    // input that justifies it — the whole point of the brand.
    asConfirmed(proposal);
    expect(proposal).toBeDefined();
  });
});
