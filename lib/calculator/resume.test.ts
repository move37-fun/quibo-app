// @vitest-environment jsdom

/**
 * Tests for the calculator's resume state.
 *
 * The value here is defensive: this reader is fed whatever is in the browser's
 * session storage, which may be a payload from an older deploy, a hand-edited
 * blob, or nothing at all. Every one of those has to degrade to "no stored
 * state" rather than half-restore the journey.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearResumeState,
  RESUME_STORAGE_KEY,
  type ResumeState,
  readResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";

const SLUG = "plumber-tax-calculator";

/** A complete, valid stored payload. */
function storedState(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 1,
    slug: SLUG,
    figures: {
      total: "42,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: true,
    captured: false,
    ...overrides,
  };
}

afterEach(() => {
  window.sessionStorage.clear();
});

describe("writeResumeState / readResumeState", () => {
  it("round-trips a valid payload", () => {
    const state = storedState();
    writeResumeState(state);
    expect(readResumeState(SLUG)).toEqual(state);
  });

  it("writes under the versioned key", () => {
    writeResumeState(storedState());
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeTypeOf(
      "string",
    );
    expect(RESUME_STORAGE_KEY).toBe("qb_calc_v1");
  });

  it("persists NOTHING beyond the allow-list", () => {
    // The guard that matters: if someone later adds `name` or `email` to the
    // persisted slice, this fails instead of quietly writing PII to the browser.
    writeResumeState(storedState({ captured: true, leadId: "lead-1" }));
    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY) as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      [
        "captured",
        "figures",
        "leadId",
        "showAdvanced",
        "slug",
        "taxYear",
        "v",
      ].sort(),
    );
    expect(Object.keys(parsed.figures as object).sort()).toEqual(
      [
        "assetDisposals",
        "assetPurchases",
        "cis",
        "expenses",
        "materials",
        "total",
      ].sort(),
    );
  });

  it("returns null when nothing is stored", () => {
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("ignores a payload written by another page", () => {
    // Scoped by slug so plumber figures can never restore onto the electrician
    // calculator in the same tab.
    writeResumeState(storedState());
    expect(readResumeState("electrician-tax-calculator")).toBeNull();
  });

  it("distinguishes a town page from its canonical page", () => {
    writeResumeState(storedState({ slug: "plumber-tax-calculator/newcastle" }));
    expect(readResumeState("plumber-tax-calculator")).toBeNull();
    expect(readResumeState("plumber-tax-calculator/newcastle")).not.toBeNull();
  });

  it("rejects and clears a payload from an older version", () => {
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), v: 0 }),
    );
    expect(readResumeState(SLUG)).toBeNull();
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeNull();
  });

  it("rejects and clears malformed JSON", () => {
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, "{not json");
    expect(readResumeState(SLUG)).toBeNull();
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeNull();
  });

  it("rejects an unknown key rather than stripping it", () => {
    // Strict: an unexpected key means the payload isn't ours (or isn't this
    // version's), so restoring part of it would be guessing.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), email: "someone@example.com" }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("rejects a payload missing a required field", () => {
    const { taxYear: _dropped, ...incomplete } = storedState();
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify(incomplete),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("rejects figures that aren't strings", () => {
    // Money stays a string all the way through, exactly as the form holds it.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({
        ...storedState(),
        figures: { ...storedState().figures, total: 42000 },
      }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("clears on demand", () => {
    writeResumeState(storedState());
    clearResumeState();
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("returns null when getItem throws (private mode)", () => {
    // Safari private mode and some other browsers throw SecurityError on storage access.
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("SecurityError");
      });

    expect(readResumeState(SLUG)).toBeNull();

    spy.mockRestore();
  });

  it("does not throw when setItem throws (quota or private mode)", () => {
    // Resume is a convenience, never a requirement. Quota exhaustion or private mode
    // must not break the calculator flow.
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });

    // Should not throw; should silently degrade.
    expect(() => {
      writeResumeState(storedState());
    }).not.toThrow();

    spy.mockRestore();
  });
});
