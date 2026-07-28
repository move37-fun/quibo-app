import { describe, expect, it } from "vitest";
import {
  escapeLikeTerm,
  MAX_SEARCH_LENGTH,
  parseSearchQuery,
} from "./search-query";

describe("parseSearchQuery", () => {
  it("rejects anything that isn't a usable term", () => {
    expect(parseSearchQuery(undefined)).toBeNull();
    expect(parseSearchQuery(null)).toBeNull();
    expect(parseSearchQuery(42)).toBeNull();
    expect(parseSearchQuery("")).toBeNull();
    expect(parseSearchQuery("   ")).toBeNull();
    // One character matches most of the table — not a search.
    expect(parseSearchQuery("a")).toBeNull();
    expect(parseSearchQuery(" a ")).toBeNull();
  });

  it("accepts the minimum length", () => {
    expect(parseSearchQuery("jo")?.term).toBe("jo");
  });

  it("trims and collapses internal whitespace", () => {
    expect(parseSearchQuery("  john   smith \n")?.term).toBe("john smith");
  });

  it("clamps an over-long term instead of rejecting it", () => {
    const parsed = parseSearchQuery("x".repeat(MAX_SEARCH_LENGTH + 20));
    expect(parsed?.term).toHaveLength(MAX_SEARCH_LENGTH);
  });

  it("wraps the term as a contains-pattern", () => {
    expect(parseSearchQuery("john")?.like).toBe("%john%");
  });

  it("recognises a pasted uuid so a lead id finds its lead", () => {
    const id = "0f9c1e2a-4b5d-4c6e-8f70-1a2b3c4d5e6f";
    expect(parseSearchQuery(id)?.uuid).toBe(id);
    expect(parseSearchQuery(id.toUpperCase())?.uuid).toBe(id.toUpperCase());
  });

  it("leaves uuid null for ordinary terms", () => {
    expect(parseSearchQuery("john")?.uuid).toBeNull();
    expect(parseSearchQuery("0f9c1e2a")?.uuid).toBeNull();
  });

  it("normalises a UK mobile to E.164 so both spellings match", () => {
    // NB: not an 07700 900xxx number — libphonenumber treats Ofcom's drama range as
    // invalid, so those parse to null and make a poor fixture.
    expect(parseSearchQuery("07911123456")?.e164).toBe("+447911123456");
    expect(parseSearchQuery("+44 7911 123456")?.e164).toBe("+447911123456");
  });

  it("leaves e164 null when the term isn't a phone number", () => {
    expect(parseSearchQuery("john")?.e164).toBeNull();
    expect(parseSearchQuery("jo@example.com")?.e164).toBeNull();
    // A number-shaped term that isn't a real number stays null rather than guessing.
    expect(parseSearchQuery("123")?.e164).toBeNull();
  });
});

describe("escapeLikeTerm", () => {
  it("leaves an ordinary term alone", () => {
    expect(escapeLikeTerm("john smith")).toBe("john smith");
  });

  it("escapes the LIKE wildcards so they match literally", () => {
    // Searching "50%" must find the characters "50%", not every row.
    expect(escapeLikeTerm("50%")).toBe("50\\%");
    expect(escapeLikeTerm("a_b")).toBe("a\\_b");
  });

  it("escapes the escape character itself", () => {
    expect(escapeLikeTerm("a\\b")).toBe("a\\\\b");
  });

  it("drops asterisks, which PostgREST rewrites to % before Postgres sees them", () => {
    // A backslash can't protect `*` — the rewrite happens upstream of the pattern.
    expect(escapeLikeTerm("a*b")).toBe("ab");
    expect(escapeLikeTerm("*")).toBe("");
  });

  it("handles a term made only of metacharacters", () => {
    expect(escapeLikeTerm("%_%")).toBe("\\%\\_\\%");
  });
});
