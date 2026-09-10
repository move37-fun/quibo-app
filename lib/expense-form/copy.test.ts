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

  it("puts hire purchase first and does not preselect an arrangement", () => {
    // Rich: "with HP first for this audience but never preselected as a fact".
    const [placeholder, first] = CHOICE_OPTIONS.vehicleArrangement;
    expect(placeholder.value).toBe("");
    expect(placeholder.label).toBe("Choose, or leave for checking");
    expect(first.value).toBe("hp_or_finance");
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
});
