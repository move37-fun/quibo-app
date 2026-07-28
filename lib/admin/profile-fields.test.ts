import { describe, expect, it } from "vitest";
import {
  MAX_AVATAR_URL_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  normalizeAvatarUrl,
  normalizeDisplayName,
} from "./profile-fields";

describe("normalizeDisplayName", () => {
  it("trims and keeps a normal name", () => {
    expect(normalizeDisplayName("  Gabriel Guerin ")).toEqual({
      ok: true,
      value: "Gabriel Guerin",
    });
  });

  it("collapses null, empty and whitespace-only to null", () => {
    for (const input of [null, "", "   ", "\t\n"]) {
      expect(normalizeDisplayName(input)).toEqual({ ok: true, value: null });
    }
  });

  it("accepts a name exactly at the limit and rejects one over it", () => {
    const atLimit = "a".repeat(MAX_DISPLAY_NAME_LENGTH);
    expect(normalizeDisplayName(atLimit)).toEqual({
      ok: true,
      value: atLimit,
    });
    const over = normalizeDisplayName("a".repeat(MAX_DISPLAY_NAME_LENGTH + 1));
    expect(over.ok).toBe(false);
  });

  it("rejects embedded control characters that trim() cannot reach", () => {
    // Surrounding whitespace is trimmed; a newline in the MIDDLE is what would
    // break the single-line surfaces this label renders into.
    expect(normalizeDisplayName("Gabriel\nGuerin").ok).toBe(false);
    expect(normalizeDisplayName("Gabriel\tGuerin").ok).toBe(false);
  });

  it("keeps non-ASCII names intact", () => {
    expect(normalizeDisplayName("Aarón Ó Súilleabháin")).toEqual({
      ok: true,
      value: "Aarón Ó Súilleabháin",
    });
  });

  it("rejects a non-string, non-null body value", () => {
    for (const input of [42, true, {}, []]) {
      expect(normalizeDisplayName(input).ok).toBe(false);
    }
  });
});

describe("normalizeAvatarUrl", () => {
  it("accepts an https URL", () => {
    expect(normalizeAvatarUrl(" https://example.com/a.png ")).toEqual({
      ok: true,
      value: "https://example.com/a.png",
    });
  });

  it("collapses null, empty and whitespace-only to null", () => {
    for (const input of [null, "", "   "]) {
      expect(normalizeAvatarUrl(input)).toEqual({ ok: true, value: null });
    }
  });

  it("rejects every non-https scheme", () => {
    for (const input of [
      "http://example.com/a.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "ftp://example.com/a.png",
    ]) {
      expect(normalizeAvatarUrl(input).ok).toBe(false);
    }
  });

  it("rejects a relative path or unparseable string", () => {
    for (const input of ["/avatars/me.png", "example.com/a.png", "not a url"]) {
      expect(normalizeAvatarUrl(input).ok).toBe(false);
    }
  });

  it("rejects a URL over the length limit", () => {
    const long = `https://example.com/${"a".repeat(MAX_AVATAR_URL_LENGTH)}`;
    expect(normalizeAvatarUrl(long).ok).toBe(false);
  });

  it("rejects a non-string, non-null body value", () => {
    expect(normalizeAvatarUrl(42).ok).toBe(false);
  });
});
