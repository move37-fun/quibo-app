import { describe, expect, it } from "vitest";

import { timingSafeEqual } from "./timing-safe";

describe("timingSafeEqual", () => {
  it("accepts identical strings", () => {
    expect(timingSafeEqual("abc123", "abc123")).toBe(true);
  });

  it("rejects different strings of equal length", () => {
    expect(timingSafeEqual("abc123", "abc124")).toBe(false);
  });

  it("rejects different lengths without throwing", () => {
    // Length is not itself secret here (the tokens we compare are fixed-length
    // secrets), but a throw would turn a malformed header into a 500 instead of
    // a 401.
    expect(timingSafeEqual("short", "muchlongervalue")).toBe(false);
  });

  it("rejects when either side is empty", () => {
    expect(timingSafeEqual("", "abc")).toBe(false);
    expect(timingSafeEqual("abc", "")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});
