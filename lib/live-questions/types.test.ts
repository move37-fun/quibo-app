import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import type { Answer } from "./types";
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
    // The assertion this test exists to make is a TYPE-level one: `tsc` fails
    // with "unused '@ts-expect-error' directive" if `asConfirmed` ever stops
    // requiring `answer`, i.e. if the one-arg call above becomes valid. Vitest
    // cannot observe that contract at runtime, so `npm run typecheck` is the
    // check that actually covers this test — nothing further to assert here.
  });

  it("brands the proposal as-is — a cast, not a copy", () => {
    const proposal = asProposal({
      group: {
        merchantKey: "shell",
        exampleDescription: "SHELL 1234",
        lines: [],
        totalPence: 0,
      },
      outcome: { kind: "unplaceable", reason: "unknown" },
    });
    const answer: Answer = {
      questionId: questionId("confirm_group", "shell"),
      kind: "confirm_group",
      accepted: true,
      category: null,
    };
    // Same object identity in, same object identity out: the brand is a
    // compile-time cast (`proposal as Confirmed`), never a runtime copy.
    expect(asConfirmed(proposal, answer)).toBe(proposal);
  });
});
