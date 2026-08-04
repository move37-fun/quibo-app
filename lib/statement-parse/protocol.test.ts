import { describe, expect, it } from "vitest";
import * as protocol from "./protocol";
import {
  buildPrompt,
  extractJsonObject,
  isIsoDate,
  isoDateToUtcDays,
  RECONCILIATION_LEAK_MARKERS,
} from "./protocol";

describe("sampling parameters", () => {
  it("are not exported for a transport to pass", () => {
    // Regression guard for the removed PARSE_TEMPERATURE. `temperature`,
    // `top_p` and `top_k` were removed from the Messages API on every current
    // model — a request carrying one is rejected with a 400 (the parameter at
    // all on Opus 5, Opus 4.8/4.7 and Fable 5; any non-default value on
    // Sonnet 5, which `0` is). An exported constant here reads as a setting the
    // transport is meant to pass, so reintroducing one would fail at runtime
    // against real statements rather than in CI. Keep the surface clean.
    const offenders = Object.keys(protocol).filter((name) =>
      /temperature|top_?p|top_?k/i.test(name),
    );
    expect(offenders).toEqual([]);
  });
});

describe("RECONCILIATION_LEAK_MARKERS", () => {
  it("is non-empty", () => {
    // Meta-guard: every prompt test asserts "contains none of these markers",
    // which would pass vacuously if the list were ever emptied. That would
    // silently retire the protection, so assert the list still has teeth.
    expect(RECONCILIATION_LEAK_MARKERS.length).toBeGreaterThan(0);
  });
});

describe("buildPrompt", () => {
  const prompt = buildPrompt({
    role: "You are transcribing a thing.",
    shape: '{ "a": string }',
    specificRules: "Extra rule.",
  });

  it("includes the role, shape and specific rules", () => {
    expect(prompt).toContain("You are transcribing a thing.");
    expect(prompt).toContain('{ "a": string }');
    expect(prompt).toContain("Extra rule.");
  });

  it("always carries the shared integrity rules", () => {
    expect(prompt).toContain("Do not calculate");
    expect(prompt).toContain("unreadable");
    expect(prompt).toMatch(/STRING/);
  });

  it("omits the specific-rules block when there is none", () => {
    const bare = buildPrompt({ role: "Role.", shape: "{}" });
    expect(bare).toContain("Role.");
    expect(bare).toContain("Do not calculate");
  });
});

describe("extractJsonObject", () => {
  it("reads a bare JSON object", () => {
    const result = extractJsonObject('{"a":1}');
    expect(result).toEqual({ ok: true, value: { a: 1 } });
  });

  it("tolerates a markdown fence, which models add regardless of instruction", () => {
    // Harmless: a fence cannot corrupt a figure.
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({
      ok: true,
      value: { a: 1 },
    });
    expect(extractJsonObject('```\n{"a":1}\n```')).toEqual({
      ok: true,
      value: { a: 1 },
    });
    expect(extractJsonObject('  \n {"a":1} \n  ')).toEqual({
      ok: true,
      value: { a: 1 },
    });
  });

  it("fails closed on prose around the JSON", () => {
    // Prose means the model editorialised, and prose is the shape invention
    // arrives in — so this is rejected rather than salvaged.
    const result = extractJsonObject('Here is the statement: {"a":1}');
    expect(result.ok).toBe(false);
  });

  it("fails closed on empty, invalid, or non-object responses", () => {
    expect(extractJsonObject("").ok).toBe(false);
    expect(extractJsonObject("   ").ok).toBe(false);
    expect(extractJsonObject("{not json}").ok).toBe(false);
    expect(extractJsonObject("[1,2,3]").ok).toBe(false);
    expect(extractJsonObject('"a string"').ok).toBe(false);
    expect(extractJsonObject("null").ok).toBe(false);
    expect(extractJsonObject("42").ok).toBe(false);
  });
});

describe("isIsoDate", () => {
  it("accepts a real date written YYYY-MM-DD", () => {
    expect(isIsoDate("2025-04-06")).toBe(true);
    expect(isIsoDate("2024-02-29")).toBe(true); // leap year
  });

  it("rejects a date that does not exist", () => {
    // Date.UTC rolls an out-of-range day into the next month rather than
    // failing, so a shape-only regex would accept these.
    expect(isIsoDate("2025-02-30")).toBe(false);
    expect(isIsoDate("2023-02-29")).toBe(false); // not a leap year
    expect(isIsoDate("2025-13-01")).toBe(false);
    expect(isIsoDate("2025-00-10")).toBe(false);
    expect(isIsoDate("2025-04-31")).toBe(false);
  });

  it("rejects anything not in the exact YYYY-MM-DD shape", () => {
    expect(isIsoDate("2025-4-6")).toBe(false);
    expect(isIsoDate("20250406")).toBe(false);
    expect(isIsoDate("06/04/2025")).toBe(false);
    expect(isIsoDate("2025-04-06T00:00:00Z")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });
});

describe("isoDateToUtcDays", () => {
  it("counts whole days from the epoch", () => {
    expect(isoDateToUtcDays("1970-01-01")).toBe(0);
    expect(isoDateToUtcDays("1970-01-02")).toBe(1);
  });

  it("makes an adjacent statement join exactly one day wide", () => {
    // The normal monthly join: one period ends the 5th, the next starts the 6th.
    expect(
      isoDateToUtcDays("2025-05-06") - isoDateToUtcDays("2025-05-05"),
    ).toBe(1);
  });

  it("measures a whole missing month", () => {
    // 5 May to 6 June — the gap a skipped statement leaves.
    expect(
      isoDateToUtcDays("2025-06-06") - isoDateToUtcDays("2025-05-05"),
    ).toBe(32);
  });

  it("spans a leap day correctly", () => {
    expect(
      isoDateToUtcDays("2024-03-01") - isoDateToUtcDays("2024-02-28"),
    ).toBe(2);
  });
});
