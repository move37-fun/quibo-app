// lib/expense-form/copy.test.ts
import { describe, expect, it } from "vitest";
import { CHOICE_OPTIONS, FORM_COPY, formatPence, statusLine } from "./copy";

describe("form copy", () => {
  it("uses Rich's page title and subtitle verbatim", () => {
    expect(FORM_COPY.title).toBe("Check your main work costs");
    expect(FORM_COPY.subtitle).toBe(
      "These questions are based on the payments in your statements.",
    );
  });

  // "Confirm answers" confirms the FORM. It does not file a return, and the copy
  // must never imply otherwise.
  it("does not promise a filing in the confirm copy", () => {
    expect(FORM_COPY.confirm).toBe("Confirm answers");
    expect(FORM_COPY.confirmFooter).toBe(
      "Only confirmed work costs will be included.",
    );
    for (const text of Object.values(FORM_COPY)) {
      expect(text.toLowerCase()).not.toContain("file your return");
      expect(text.toLowerCase()).not.toContain("submit to hmrc");
    }
  });

  it("states that an amount found is not an approved deduction", () => {
    expect(FORM_COPY.amountMeaning).toBe(
      "Spending found; not an approved tax deduction.",
    );
  });

  it("renders the status line for each answer state", () => {
    expect(statusLine("none", 1_020_000, false)).toBe(
      "This group will be left out.",
    );
    expect(statusLine("not_sure", 1_020_000, false)).toBe(
      "Saved for checking.",
    );
    expect(statusLine("all", 1_020_000, true)).toBe(
      "£10,200.00 confirmed for work.",
    );
    expect(statusLine("all", 1_020_000, false)).toBe(
      "£10,200.00 recorded for checking.",
    );
  });

  it("puts hire purchase first and offers no blank option to preselect", () => {
    // Rich: "with HP first for this audience but never preselected as a fact".
    // The "never preselected" half is now held by `ChoiceControl` passing
    // `value={null}` until the customer picks, NOT by a blank first option —
    // an empty-valued option saves nothing (`choiceAnswerDraft`) while telling
    // the customer it is an answer, so no choice list may carry one.
    expect(CHOICE_OPTIONS.vehicleArrangement[0].value).toBe("hp_or_finance");
    for (const [name, options] of Object.entries(CHOICE_OPTIONS)) {
      expect(
        options.filter((o) => o.value === ""),
        `${name} must not offer a blank option`,
      ).toEqual([]);
    }
  });

  it("uses the HTML decision wording and counts for generic merchant choices", () => {
    const expected = [
      { value: "all", label: "All work" },
      { value: "some", label: "Some work" },
      { value: "none", label: "All personal" },
    ];
    expect(CHOICE_OPTIONS.toolsBusinessUse).toEqual(expected);
    expect(CHOICE_OPTIONS.qualifyingClothing).toEqual(expected);
    expect(CHOICE_OPTIONS.paymentWorkUse).toHaveLength(2);
  });

  it("orders accountancy work-use choices from all work to all personal", () => {
    expect(CHOICE_OPTIONS.accountancyService).toEqual([
      { value: "business_accounts", label: "All work" },
      { value: "both", label: "Some work" },
      { value: "personal_tax_return", label: "All personal" },
    ]);
  });

  it("offers all three work-use choices for phone bills", () => {
    expect(CHOICE_OPTIONS.phoneBusinessUse).toEqual([
      { value: "all", label: "All work" },
      { value: "some", label: "Some work" },
      { value: "none", label: "All personal" },
    ]);
  });

  it("does not offer a Not sure yet choice on the Questions cards", () => {
    for (const options of Object.values(CHOICE_OPTIONS)) {
      expect(options.map((option) => option.label)).not.toContain(
        "Not sure yet",
      );
    }
    expect(CHOICE_OPTIONS.accountancyService).toHaveLength(3);
    expect(CHOICE_OPTIONS.overnightWork).toHaveLength(2);
    expect(CHOICE_OPTIONS.phoneBusinessUse).toHaveLength(3);
  });

  it("formats pence as pounds", () => {
    expect(formatPence(31_920)).toBe("£319.20");
    expect(formatPence(0)).toBe("£0.00");
  });

  // The placeholder is the contract with the call site — the deny-list card
  // substitutes the matched phrase into it. A copy edit that dropped it would
  // render the warning with no phrase in it.
  it("keeps the {matched} placeholder the deny-list card substitutes into", () => {
    expect(FORM_COPY.denyListWarning).toContain("{matched}");
  });

  // Same contract as `{matched}` above: the card substitutes the group's own
  // total in. A copy edit that dropped it would tell the subbie their figure is
  // too big without saying what the limit is.
  it("keeps the {max} placeholder the work-amount message substitutes into", () => {
    expect(FORM_COPY.workAmountOutOfRange).toContain("{max}");
  });

  // ⚠️ NEITHER MESSAGE MAY CALL THE SUBBIE'S FIGURE WRONG. Our found total is
  // only as complete as the statements they have sent, so a number above it is
  // very often correct and simply unevidenced here. Saying otherwise would
  // assert something we cannot know.
  it("does not tell the subbie their own figure is incorrect", () => {
    for (const text of [
      FORM_COPY.workAmountOutOfRange,
      FORM_COPY.workAmountUnreadable,
      FORM_COPY.workShareOutOfRange,
    ]) {
      expect(text.toLowerCase()).not.toContain("wrong");
      expect(text.toLowerCase()).not.toContain("invalid");
      expect(text.toLowerCase()).not.toContain("too much");
    }
  });

  // ⚠️ THE TWO AMOUNT MESSAGES ANSWER DIFFERENT FAULTS AND MUST NOT MERGE.
  // A mistyped figure is not evidence of a missing statement, so the
  // unreadable message may not reach for the found total or send anyone
  // hunting a document. Collapsing the two back into one puts an untrue
  // sentence in front of a subbie who simply fat-fingered a decimal point.
  it("keeps the mistyped-amount message free of the missing-statement claim", () => {
    const text = FORM_COPY.workAmountUnreadable.toLowerCase();
    expect(text).not.toContain("{max}");
    expect(text).not.toContain("statement");
    expect(text).not.toContain("found");
  });
});
