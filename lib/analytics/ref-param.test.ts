import { describe, expect, it } from "vitest";
import { refQuery } from "./ref-param";

describe("refQuery", () => {
  it("forwards a plain ref", () => {
    expect(refQuery("fb-ad1-advance")).toBe("?ref=fb-ad1-advance");
  });

  it("returns nothing when there is no ref", () => {
    expect(refQuery(undefined)).toBe("");
  });

  it("returns nothing for an empty or whitespace-only ref", () => {
    // A bare `/?ref=` would otherwise forward "?ref=" and write an empty string
    // into leads.ref, which reads as "attributed to nothing" rather than organic.
    expect(refQuery("")).toBe("");
    expect(refQuery("   ")).toBe("");
  });

  it("trims surrounding whitespace", () => {
    expect(refQuery("  fb-ad2  ")).toBe("?ref=fb-ad2");
  });

  it("takes the first value when the key is repeated", () => {
    // `?ref=a&ref=b` reaches a server component as an array. Picking the first
    // matches what the Calculator's own URLSearchParams.get() would read, so the
    // homepage and the trade page cannot disagree about which ad gets credit.
    expect(refQuery(["fb-ad1", "fb-ad3"])).toBe("?ref=fb-ad1");
  });

  it("returns nothing for an empty array", () => {
    expect(refQuery([])).toBe("");
  });

  it("URL-encodes a value that would otherwise break the href", () => {
    // The result is interpolated straight into an href attribute.
    expect(refQuery("meta ads&utm=x")).toBe("?ref=meta%20ads%26utm%3Dx");
  });

  it("truncates an over-long ref instead of reflecting it whole", () => {
    const result = refQuery("z".repeat(200));
    expect(result).toBe(`?ref=${"z".repeat(64)}`);
  });

  it("trims before truncating, so padding cannot eat the value", () => {
    expect(refQuery(`   ${"a".repeat(64)}   `)).toBe(`?ref=${"a".repeat(64)}`);
  });
});
