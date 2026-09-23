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
  MONTHLY_GROSS_UP_FACTOR,
  SCOTTISH_RATES_SIGNED_OFF,
  VAT_REGISTRATION_THRESHOLD,
} from "@/config/tax-rates";
import {
  clearResumeState,
  estimateFrom,
  RESUME_STORAGE_KEY,
  type ResumeFigures,
  type ResumeState,
  readResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";
import { calculateRefund } from "@/lib/engine/calculator";

const SLUG = "plumber-tax-calculator";

/** A complete, valid stored payload. */
function storedState(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 3,
    slug: SLUG,
    figures: {
      monthlyPay: "3,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: true,
    // No `captured`: it is no longer written. It survives on the schema as an
    // optional key so payloads stored before 15 Sep 2026 still parse instead of
    // having storage cleared under a subbie mid-journey — proved by the
    // "still reads a payload that carries the retired captured key" case below.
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
    expect(RESUME_STORAGE_KEY).toBe("qb_calc_v3");
  });

  it("persists no lead handle", () => {
    // The lead id was the credential that unlocked the token-free journey. It must
    // not be in web storage at all, not merely unused.
    writeResumeState(storedState());
    const stored = JSON.parse(
      window.sessionStorage.getItem(RESUME_STORAGE_KEY) as string,
    );
    expect(Object.keys(stored)).not.toContain("leadId");
    expect(Object.keys(stored)).not.toContain("accountReady");
    // `captured` joined them on 15 Sep 2026. It recorded that this browser had
    // captured a lead, and the restore effect turned that into an acknowledgement
    // screen with no link and no way forward, for subbies whose capture had worked
    // perfectly. Nothing writes it now.
    expect(Object.keys(stored)).not.toContain("captured");
  });

  it("still reads a payload that carries the retired captured key", () => {
    // The whole reason the field stayed on the schema as optional. A strictObject
    // rejects an unknown key and readResumeState CLEARS storage on a parse failure,
    // so dropping it outright would have wiped the figures of every subbie who had
    // a session open across the deploy.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), captured: true }),
    );

    expect(readResumeState(SLUG)?.figures.monthlyPay).toBe("3,000");
  });

  it("persists NOTHING beyond the allow-list", () => {
    // The guard that matters: if someone later adds `name` or `email` to the
    // persisted slice, this fails instead of quietly writing PII to the browser.
    writeResumeState(storedState({ region: "scotland" }));
    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY) as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      ["figures", "region", "showAdvanced", "slug", "taxYear", "v"].sort(),
    );
    expect(Object.keys(parsed.figures as object).sort()).toEqual(
      [
        "assetDisposals",
        "assetPurchases",
        "cis",
        "expenses",
        "materials",
        "monthlyPay",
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
    // A slug mismatch must NOT clear storage: the plumber session is still
    // valid if the subbie navigates back to that page. Without this assertion,
    // a reader that cleared on mismatch would still pass a test named for "not
    // restoring onto the wrong page" while silently losing the other page's
    // session.
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).not.toBeNull();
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

  it("rejects a taxYear the calculator doesn't offer", () => {
    // taxYear is constrained to TAX_YEAR_OPTIONS (config/tax-rates.ts), not a bare
    // string: a hand-edited or stale-deploy value would otherwise flow straight
    // into <Select value={taxYear}> (rendering empty) and on to /api/leads.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), taxYear: "1999/00" }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("round-trips the region", () => {
    const state = storedState({ region: "scotland" });
    writeResumeState(state);
    expect(readResumeState(SLUG)?.region).toBe("scotland");
  });

  it("still restores a payload written before the region question existed", () => {
    // THE backward-compatibility guard. `region` is deliberately optional: this
    // schema is a strictObject that CLEARS storage on any parse failure, so making
    // it required would wipe every in-flight session on the deploy that shipped it.
    // `storedState()` has no region, which is exactly the old payload shape.
    const legacy = storedState();
    expect("region" in legacy).toBe(false);
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(legacy));

    const restored = readResumeState(SLUG);
    expect(restored).not.toBeNull();
    // Absent, not defaulted, at this layer — Calculator.tsx applies
    // DEFAULT_TAX_REGION, which is what those sessions were estimated against.
    expect(restored?.region).toBeUndefined();
  });

  it("rejects a region the calculator doesn't offer", () => {
    // Same reasoning as taxYear above, with more at stake: region SELECTS THE
    // BAND TABLE, so a hand-edited value would change the figure on screen.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), region: "wales" }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("rejects figures that aren't strings", () => {
    // Money stays a string all the way through, exactly as the form holds it.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({
        ...storedState(),
        figures: { ...storedState().figures, monthlyPay: 42000 },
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

describe("estimateFrom", () => {
  const opts = { trade: "plumber", expenseRate: 0.25 };

  /**
   * The monthly figure that grosses up to exactly `annual` — the inverse of
   * annualGrossFromMonthlyNet. Derived from the same constant rather than
   * hard-coding 6250, so changing the gross-up or the threshold moves these
   * cases with it instead of quietly leaving them testing the wrong boundary.
   */
  const monthlyForAnnual = (annual: number) =>
    String(annual / 12 / MONTHLY_GROSS_UP_FACTOR);

  /** Only the figures matter here, so start from a blank set and fill what's needed. */
  function figures(overrides: Partial<ResumeFigures> = {}): ResumeFigures {
    return {
      monthlyPay: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
      ...overrides,
    };
  }

  it("produces the same estimate the live calculate produces", () => {
    // The whole point of the shared helper: a restored result is byte-identical
    // to the one the subbie saw, because both go through this call.
    const stored = figures({
      monthlyPay: "3,000",
      cis: "8,400",
      expenses: "3,500",
    });
    const outcome = estimateFrom(stored, opts);
    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    expect(outcome.estimate).toEqual(
      calculateRefund({
        totalPaidBeforeDeductions: 45000,
        cisDeducted: 8400,
        materials: undefined,
        annualExpenses: 3500,
        expenseRate: 0.25,
        trade: "plumber",
      }),
    );
  });

  it("reports the VAT gate instead of an estimate at the threshold", () => {
    // At/above the threshold the live flow never ran the engine, so a restore
    // must not manufacture an estimate the subbie was never shown.
    expect(
      estimateFrom(
        figures({ monthlyPay: monthlyForAnnual(VAT_REGISTRATION_THRESHOLD) }),
        opts,
      ),
    ).toEqual({
      kind: "vat",
    });
    expect(estimateFrom(figures({ monthlyPay: "10,000" }), opts)).toEqual({
      kind: "vat",
    });
  });

  it("estimates just below the threshold", () => {
    const outcome = estimateFrom(
      figures({ monthlyPay: monthlyForAnnual(VAT_REGISTRATION_THRESHOLD - 1) }),
      opts,
    );
    expect(outcome.kind).toBe("estimate");
  });

  describe("the region gate", () => {
    const scottish = { ...opts, region: "scotland" as const };

    // TRACKS the sign-off flag rather than hard-coding today's answer, so re-opening
    // Scotland flips this expectation instead of breaking the suite. Same pattern as
    // the engine's own gate test.
    it("refuses a region with no signed-off band table", () => {
      expect(estimateFrom(figures({ monthlyPay: "3,000" }), scottish)).toEqual(
        SCOTTISH_RATES_SIGNED_OFF
          ? expect.objectContaining({ kind: "estimate" })
          : { kind: "region", region: "scotland" },
      );
    });

    it("still estimates for a supported region", () => {
      const outcome = estimateFrom(figures({ monthlyPay: "3,000" }), {
        ...opts,
        region: "rest_of_uk",
      });
      expect(outcome.kind).toBe("estimate");
    });

    it("treats an absent region as the supported default, not as a refusal", () => {
      // The pSEO worked example and any session stored before the question shipped
      // pass no region at all. Those must keep estimating, or the gate would silently
      // black out the marketing pages.
      expect(estimateFrom(figures({ monthlyPay: "3,000" }), opts).kind).toBe(
        "estimate",
      );
    });

    it("gates on region BEFORE the VAT threshold", () => {
      // A Scottish subbie above the VAT threshold is out of scope twice over. The
      // region gate has to win: the VAT screen offers a human ("get in touch and
      // we'll work it out with you properly"), which is a promise nobody can keep for
      // a region we have declined to cover. Reversing the two checks in estimateFrom
      // would make this return "vat" and the product would over-promise.
      expect(estimateFrom(figures({ monthlyPay: "10,000" }), scottish)).toEqual(
        SCOTTISH_RATES_SIGNED_OFF
          ? { kind: "vat" }
          : { kind: "region", region: "scotland" },
      );
    });

    it("names the refused region on the outcome", () => {
      // The analytics event reads the region off the outcome, not off component
      // state, so refused demand stays countable per region.
      const outcome = estimateFrom(figures({ monthlyPay: "3,000" }), scottish);
      if (SCOTTISH_RATES_SIGNED_OFF) return;
      expect(outcome.kind).toBe("region");
      if (outcome.kind !== "region") return;
      expect(outcome.region).toBe("scotland");
    });
  });

  it("reports nothing for figures that can't support a calculation", () => {
    for (const monthlyPay of ["", "0", "-100", "abc", "£"]) {
      expect(estimateFrom(figures({ monthlyPay }), opts)).toEqual({
        kind: "none",
      });
    }
  });

  it("treats blank optional fields as absent, not as zero", () => {
    // A blank expenses field must fall back to the trade default, exactly as it
    // does on the live path — not pin expenses to £0 and inflate the refund.
    const outcome = estimateFrom(figures({ monthlyPay: "3,000" }), opts);
    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    expect(outcome.estimate.expensesWereDefaulted).toBe(true);
    expect(outcome.estimate.cisWasDefaulted).toBe(true);
  });
});
