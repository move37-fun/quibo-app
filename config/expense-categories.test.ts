import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_TAXONOMY_SIGNED_OFF,
  expenseCategoryById,
  NEVER_ALLOWABLE,
} from "./expense-categories";

describe("EXPENSE_CATEGORIES", () => {
  it("gives every category a rule and a separate classification hint", () => {
    // rule is Aaron's allowability wording and must never reach the prompt;
    // hint is what the classifier sees. Both must exist for every category.
    for (const category of EXPENSE_CATEGORIES) {
      expect(category.rule.length).toBeGreaterThan(0);
      expect(category.hint.length).toBeGreaterThan(0);
      expect(category.label.length).toBeGreaterThan(0);
    }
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
  it("is open — Aaron signed the taxonomy off on 5 Aug 2026", () => {
    // "Agree with all" (5 Aug 2026, 20:21), on top of his 31 Jul confirmation of
    // all nine categories and his approval of the never-allowable list. This flag
    // is about SIGN-OFF, never about wiring: the library is now wired behind its
    // own separate gate (EXPENSE_CATEGORIZE_ENABLED, off by default), and neither
    // flag substitutes for the other.
    expect(EXPENSE_TAXONOMY_SIGNED_OFF).toBe(true);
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

  it("carries the deny-list entries Aaron confirmed on 5 Aug 2026", () => {
    // "Never allowable list is correct" — his reply to the list put to him on
    // 5 Aug. He struck nothing. Only the machine-checkable items are here; see
    // the constant's own comment for the three no substring can decide.
    expect(NEVER_ALLOWABLE.length).toBeGreaterThan(0);
    for (const needed of [
      "parking fine",
      "penalty charge notice",
      "national insurance",
    ]) {
      expect(NEVER_ALLOWABLE).toContain(needed);
    }
  });

  it("uses no entry short or generic enough to hit an ordinary merchant", () => {
    // THE PRECISION ASSERTION. Entries are matched with `includes`, so a short
    // generic word denies legitimate spend: "fine" hits "Fine Foods", "pcn" hits
    // "Pcnwell Ltd", "drawings" hits the draughtsman supplier "Technical
    // Drawings Ltd". A false positive here UNDER-claims — the safe direction,
    // but still a wrong return, and nothing on screen looks off.
    for (const entry of NEVER_ALLOWABLE) {
      expect(entry.length).toBeGreaterThanOrEqual(8);
    }
    for (const banned of ["fine", "pcn", "drawings", "tax", "food"]) {
      expect(NEVER_ALLOWABLE).not.toContain(banned);
    }
  });

  it("never denies a charge that is itself allowable", () => {
    // The congestion charge is allowable travel; only its PENALTY is not. An
    // entry of "congestion charge" would deny the base charge too.
    expect(NEVER_ALLOWABLE).not.toContain("congestion charge");
    expect(NEVER_ALLOWABLE).toContain("congestion charge penalty");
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
