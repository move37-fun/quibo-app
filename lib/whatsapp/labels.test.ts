import { describe, expect, it } from "vitest";
import { conversationLabel, dayLabel, initialsFor } from "./labels";

describe("conversationLabel", () => {
  const contact = "+447911123456";

  it("prefers the lead's name", () => {
    expect(conversationLabel({ leadName: "Andrew Blake", contact })).toBe(
      "Andrew Blake",
    );
  });

  it("falls back to the contact number when there is no lead", () => {
    expect(conversationLabel({ contact })).toBe(contact);
    expect(conversationLabel({ leadName: null, contact })).toBe(contact);
  });

  it("treats a whitespace-only name as no name", () => {
    expect(conversationLabel({ leadName: "   ", contact })).toBe(contact);
  });

  it("trims a padded name", () => {
    expect(conversationLabel({ leadName: "  Andrew  ", contact })).toBe(
      "Andrew",
    );
  });
});

describe("initialsFor", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsFor("Andrew Blake")).toBe("AB");
  });

  it("caps at two initials", () => {
    expect(initialsFor("Andrew James Blake")).toBe("AJ");
  });

  it("upper-cases them", () => {
    expect(initialsFor("andrew blake")).toBe("AB");
  });

  it("handles a single name", () => {
    expect(initialsFor("Andrew")).toBe("A");
  });

  it("collapses extra whitespace", () => {
    expect(initialsFor("  Andrew   Blake  ")).toBe("AB");
  });

  it("returns null with no usable name", () => {
    expect(initialsFor(null)).toBeNull();
    expect(initialsFor(undefined)).toBeNull();
    expect(initialsFor("")).toBeNull();
    expect(initialsFor("   ")).toBeNull();
  });

  // The whole reason this returns null: initials of a phone number would be "+".
  it("returns null for a phone number, never a punctuation initial", () => {
    expect(initialsFor("+447911123456")).toBeNull();
  });

  // Exercises the spread-to-code-point comment: a first character outside the BMP (here,
  // MATHEMATICAL SCRIPT CAPITAL A, U+1D49C — a surrogate pair in UTF-16) must survive
  // whole rather than being split into an unpaired half-character. Value confirmed by
  // running the implementation, not assumed: \p{L} matches this codepoint (its Unicode
  // category is Lu) and toUpperCase() leaves it unchanged.
  it("keeps a non-BMP first letter whole", () => {
    expect(initialsFor("\u{1D49C}lice Brown")).toBe("\u{1D49C}B");
  });
});

describe("dayLabel", () => {
  it("formats a day in Europe/London", () => {
    expect(dayLabel("2026-07-28T10:00:00.000Z")).toBe("Tue 28 Jul");
  });

  // 23:30 UTC on 27 Jul is 00:30 on 28 Jul in BST. An unpinned formatter would
  // put this on the 27th for a server in UTC and the 28th for a UK browser —
  // exactly the hydration mismatch the pin exists to prevent.
  it("uses London's calendar day, not UTC's", () => {
    expect(dayLabel("2026-07-27T23:30:00.000Z")).toBe("Tue 28 Jul");
  });

  it("handles a GMT (winter) date", () => {
    expect(dayLabel("2026-01-01T00:30:00.000Z")).toBe("Thu 01 Jan");
  });

  it("returns null for a missing or unparseable timestamp", () => {
    expect(dayLabel(null)).toBeNull();
    expect(dayLabel("")).toBeNull();
    expect(dayLabel("not a date")).toBeNull();
  });
});
