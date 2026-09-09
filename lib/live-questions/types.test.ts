import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import { effectiveCategory } from "./effective-category";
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

  // group_work_amount and additional_expenses have no `Question` counterpart —
  // buildQuestions never returns them — but a later task mints their ids
  // through this same function, so it must accept them like any other kind.
  it("mints ids for the expense-form kinds with no Question counterpart", () => {
    expect(questionId("group_work_amount", "travis perkins")).toBe(
      "group_work_amount:travis perkins",
    );
    expect(questionId("additional_expenses")).toBe("additional_expenses");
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

// `null` here means "not a business cost" — the place_unknown reading, NOT the
// confirm_* reading where null means "no override". The kind is deliberately
// named outside the confirm_* family so the two cannot be confused.
it("treats a personal_spend answer's null category as no claim", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "Streaming entertainment subscription.",
  };
  expect(
    effectiveCategory(outcome, {
      questionId: questionId("personal_spend", "netflix com dd"),
      kind: "personal_spend",
      category: null,
    }),
  ).toBeNull();
});

it("files a rescued personal group under the category the customer named", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "General retailer.",
  };
  expect(
    effectiveCategory(outcome, {
      questionId: questionId("personal_spend", "amazon"),
      kind: "personal_spend",
      category: "tools_and_equipment",
    }),
  ).toBe("tools_and_equipment");
});

// Fails CLOSED: an unanswered personal proposal claims nothing. This is the
// opposite of the behaviour being fixed, where the default leaned toward
// including the spend.
it("claims nothing from an unanswered personal proposal", () => {
  const outcome = {
    kind: "personal" as const,
    confidence: "high" as const,
    reason: "Gym membership.",
  };
  expect(effectiveCategory(outcome, undefined)).toBeNull();
});
