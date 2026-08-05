import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_TAXONOMY_SIGNED_OFF,
  expenseCategoryById,
  NEVER_ALLOWABLE,
} from "./expense-categories";

describe("EXPENSE_CATEGORIES", () => {
  it("carries exactly the nine categories Aaron confirmed", () => {
    // He confirmed all nine on 31 Jul 2026 and added none. Adding a tenth is a
    // regulated-content change and needs his sign-off, not a code edit.
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).toEqual([
      "motor_and_fuel",
      "tools_and_equipment",
      "materials",
      "protective_clothing",
      "phone_and_internet",
      "use_of_home",
      "travel_and_subsistence",
      "professional_fees",
      "other",
    ]);
  });

  it("gives every category a rule and a separate classification hint", () => {
    // rule is Aaron's allowability wording and must never reach the prompt;
    // hint is what the classifier sees. Both must exist for every category.
    for (const category of EXPENSE_CATEGORIES) {
      expect(category.rule.length).toBeGreaterThan(0);
      expect(category.hint.length).toBeGreaterThan(0);
      expect(category.label.length).toBeGreaterThan(0);
    }
  });

  it("marks use of home as one we never calculate", () => {
    // Aaron, explicitly: "We don't want to get involved in calculating this."
    const useOfHome = expenseCategoryById("use_of_home");
    expect(useOfHome?.weCalculate).toBe(false);
  });

  it("marks motor and phone as needing a customer-supplied private-use share", () => {
    expect(
      expenseCategoryById("motor_and_fuel")?.needsCustomerApportionment,
    ).toBe(true);
    expect(
      expenseCategoryById("phone_and_internet")?.needsCustomerApportionment,
    ).toBe(true);
  });

  it("returns undefined for an unknown id rather than guessing", () => {
    expect(expenseCategoryById("entertainment")).toBeUndefined();
  });
});

describe("the sign-off gate", () => {
  it("is closed", () => {
    // Aaron has not signed off the taxonomy as implemented.
    expect(EXPENSE_TAXONOMY_SIGNED_OFF).toBe(false);
  });

  it("cannot be open while the never-allowable list is empty", () => {
    // THE LOAD-BEARING ASSERTION. Every other rule in this file says what IS
    // claimable; the deny list is the only thing that says what never is, and
    // Aaron could not name one ("Cant think of any off the top of my head").
    // Signing off while it is empty would ship a taxonomy with no backstop, so
    // a parking fine could be classified into a plausible category and carried
    // onto a return. Flipping the gate must be blocked until the list exists.
    //
    // Written as ONE UNCONDITIONAL assertion rather than the obvious
    // `if (EXPENSE_TAXONOMY_SIGNED_OFF) { expect(...) }`. A conditional body
    // asserts nothing while the flag is false — so the guard would report green
    // for its whole useful life and only begin doing work on the very commit
    // that needs it to already be trustworthy. This form always evaluates, and
    // fails exactly when the gate is open with no backstop behind it.
    const signedOffWithNoBackstop =
      EXPENSE_TAXONOMY_SIGNED_OFF && NEVER_ALLOWABLE.length === 0;
    expect(signedOffWithNoBackstop).toBe(false);
  });

  it("keeps deny-list entries lowercase so matching is predictable", () => {
    // Entries are matched case-insensitively against a normalised narrative,
    // which is lowercase. An uppercase entry would silently never match.
    for (const entry of NEVER_ALLOWABLE) {
      expect(entry).toBe(entry.toLowerCase());
      expect(entry.trim()).toBe(entry);
    }
  });
});
