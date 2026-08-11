import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_TAXONOMY_SIGNED_OFF,
  expenseCategoryById,
  NEVER_ALLOWABLE,
  USE_OF_HOME_FLAT_RATE_BANDS,
  useOfHomeMonthlyRate,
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

  it("applies HMRC's published table to declared hours, but never apportions bills", () => {
    // CHANGED MEANING, 5 Aug 2026. Aaron confirmed the hours-banded method ("Use
    // of home is based per hours as you suggested so go with that"), so we do now
    // derive the amount — from HMRC's published flat rate applied to hours the
    // customer declares. What he refused is still refused: we never apportion
    // household bills ("We don't want to get involved in calculating this").
    const useOfHome = expenseCategoryById("use_of_home");
    expect(useOfHome?.weCalculate).toBe(true);
    expect(useOfHome?.needsCustomerHours).toBe(true);
  });

  it("asks for hours only where hours are the input", () => {
    // No other category needs an hours figure; a stray true here would put an
    // irrelevant question in front of the customer.
    for (const category of EXPENSE_CATEGORIES) {
      if (category.id === "use_of_home") continue;
      expect(category.needsCustomerHours).toBe(false);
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

describe("use-of-home flat rate", () => {
  it("carries HMRC's three published monthly bands", () => {
    expect(USE_OF_HOME_FLAT_RATE_BANDS).toEqual([
      { minHours: 25, maxHours: 50, monthlyRate: 10 },
      { minHours: 51, maxHours: 100, monthlyRate: 18 },
      { minHours: 101, maxHours: null, monthlyRate: 26 },
    ]);
  });

  it("allows no claim below the 25-hour monthly minimum", () => {
    // THE LOAD-BEARING ASSERTION. gov.uk: "You can only use simplified expenses
    // if you work for 25 hours or more a month from home." The bands are NOT a
    // continuous function — returning the bottom band's £10 for someone doing 10
    // hours a month would OVER-claim, for exactly the mostly-on-site subbie this
    // method was checked against.
    expect(useOfHomeMonthlyRate(0)).toBeNull();
    expect(useOfHomeMonthlyRate(24)).toBeNull();
    expect(useOfHomeMonthlyRate(25)).toBe(10);
  });

  it("picks the right band at every boundary", () => {
    expect(useOfHomeMonthlyRate(50)).toBe(10);
    expect(useOfHomeMonthlyRate(51)).toBe(18);
    expect(useOfHomeMonthlyRate(100)).toBe(18);
    expect(useOfHomeMonthlyRate(101)).toBe(26);
    expect(useOfHomeMonthlyRate(400)).toBe(26);
  });

  it("keeps phone and internet independently claimable", () => {
    // gov.uk: "The flat rate does not include telephone or internet expenses."
    // So taking the use-of-home flat rate must NOT suppress the phone category —
    // doing so would be a silent under-claim. Recorded as a test because the
    // opposite assumption ("the flat rate covers the house") is the natural one.
    const phone = expenseCategoryById("phone_and_internet");
    expect(phone?.weCalculate).toBe(true);
    expect(phone?.needsCustomerApportionment).toBe(true);
  });
});

describe("the sign-off gate", () => {
  it("is open — Aaron signed the taxonomy off on 5 Aug 2026", () => {
    // "Agree with all" (5 Aug 2026, 20:21), on top of his 31 Jul confirmation of
    // all nine categories and his approval of the never-allowable list. This flag
    // is about SIGN-OFF, never about wiring: the library is now wired behind its
    // own separate gate (EXPENSE_CATEGORISE_ENABLED, off by default), and neither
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
