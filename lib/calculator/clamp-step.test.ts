/**
 * Tests for the restore clamp.
 *
 * Everything about a URL-restorable journey is safe or unsafe here. A step token
 * arrives from the query string, so it may be stale, shared, or hand-edited, and
 * the screens behind it are all guarded on state the token itself doesn't carry.
 * Two properties are asserted as properties, not examples: the clamp is
 * idempotent (so the URL correction can't oscillate), and its output is always a
 * step the live flow could have reached with the same context ("restore ⊆
 * reachable").
 *
 * Stage 1 narrowed `Step` to the five pre-capture steps ("input", "result",
 * "vat", "region", "capture") and shrank `ResumeContext` to `{ outcome }` alone:
 * everything that used to sit past "capture" now lives only behind the
 * tokenised /upload/[token] link, so clampStep no longer reads `captured`,
 * `hasLeadId` or `paperPostEnabled` to decide what a restored session can show,
 * and there is no longer a "never restores any step past capture" property to
 * test as a property — it is true by construction, because there is no step
 * past capture left in the union for the compiler to accept.
 *
 * ALL_CONTEXTS is the single source of fixtures for every "every context" loop
 * below (labelled, not a bare array) — a context added here without matching
 * data in REACHABLE_STEPS fails loudly (a thrown error, not a silently-skipped
 * case), and every property loop is generated FROM this list rather than
 * repeating it, so a fixture can't be wired into one loop and missed by another.
 */

import { describe, expect, it } from "vitest";
import { clampStep, type ResumeContext } from "@/lib/calculator/resume";
import { CALC_STEPS, type Step } from "@/lib/calculator/steps";

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    outcome: { kind: "none" },
    ...overrides,
  };
}

/** Nothing usable was stored — a fresh visitor following someone else's link. */
const EMPTY = context();
/** The stored total was at/above the VAT threshold, so the live flow showed the gate. */
const VAT_GATED = context({ outcome: { kind: "vat" } });
/**
 * The stored region has no signed-off band table, so the live flow showed the region
 * gate. Distinct from VAT_GATED because the two gates are different screens with
 * opposite messages, and a token for one must never restore the other.
 */
const REGION_GATED = context({
  outcome: { kind: "region", region: "scotland" },
});
/** Figures that support an estimate — the only remaining state past the gates. */
const ESTIMATED = context({
  outcome: {
    kind: "estimate",
    estimate: {
      low: 1000,
      central: 1200,
      high: 1400,
      breakdown: {
        totalPaidBeforeDeductions: 42000,
        materials: 0,
        expenses: 10500,
        profit: 31500,
        region: "rest_of_uk",
        personalAllowance: 12570,
        taxableIncome: 18930,
        incomeTax: 3766,
        class4Nic: 0,
        taxDue: 3766,
        cisDeducted: 8400,
        refund: 4634,
      },
      noRefundDue: false,
      expensesWereDefaulted: false,
      cisWasDefaulted: true,
      disclaimer: "Estimate: confirm before you file.",
    },
  },
});

/**
 * The single source of "every context" — referenced by every property loop
 * below instead of each loop repeating its own copy of the fixture list. A
 * fixture added here and nowhere else still gets covered by all three loops
 * (always-allows-input, idempotence, reachable) because they all iterate this
 * array; only REACHABLE_STEPS needs a matching entry, and that lookup throws
 * if one is missing rather than silently under-covering.
 */
const ALL_CONTEXTS: Array<{ label: string; context: ResumeContext }> = [
  { label: "EMPTY", context: EMPTY },
  { label: "VAT_GATED", context: VAT_GATED },
  { label: "REGION_GATED", context: REGION_GATED },
  { label: "ESTIMATED", context: ESTIMATED },
];

describe("clampStep", () => {
  describe("keeps estimates final when input is requested", () => {
    it.each(ALL_CONTEXTS)("in $label", ({ context }) => {
      expect(clampStep("input", context)).toBe(
        context.outcome.kind === "estimate" ? "result" : "input",
      );
    });
  });

  describe("with nothing usable stored", () => {
    it("floors every step at input", () => {
      for (const step of CALC_STEPS) {
        expect(clampStep(step, EMPTY)).toBe("input");
      }
    });
  });

  describe("when the stored total was VAT-gated", () => {
    it("shows the gate for every step that needs an estimate", () => {
      for (const step of CALC_STEPS) {
        expect(clampStep(step, VAT_GATED)).toBe(
          step === "input" ? "input" : "vat",
        );
      }
    });
  });

  describe("when the stored region was gated", () => {
    it("shows the region gate for every step that needs an estimate", () => {
      for (const step of CALC_STEPS) {
        expect(clampStep(step, REGION_GATED)).toBe(
          step === "input" ? "input" : "region",
        );
      }
    });

    // The two gates must not leak into each other. A "vat" token in a region-gated
    // context is stale — the live flow never showed the VAT screen to this subbie,
    // because estimateFrom checks region FIRST and returned before the VAT branch.
    // Showing "this one needs a human" here would promise help we have decided not
    // to give, which is the exact confusion the separate `kind` exists to prevent.
    it("does not honour a stale vat token", () => {
      expect(clampStep("vat", REGION_GATED)).toBe("region");
    });

    it("does not honour a stale region token once the figures estimate fine", () => {
      // The other direction: a subbie who switched their region back to rest-of-UK
      // must not keep the "we don't cover Scotland" screen on a reload.
      expect(clampStep("region", ESTIMATED)).toBe("result");
      expect(clampStep("region", VAT_GATED)).toBe("vat");
      expect(clampStep("region", EMPTY)).toBe("input");
    });
  });

  describe("with an estimate", () => {
    const cases: Array<[Step, Step]> = [
      ["result", "result"],
      ["capture", "capture"],
      // Neither gate screen is reachable for figures that produced an estimate, so a
      // token saying otherwise is stale.
      ["vat", "result"],
      ["region", "result"],
    ];
    for (const [requested, expected] of cases) {
      it(`clamps ${requested} to ${expected}`, () => {
        expect(clampStep(requested, ESTIMATED)).toBe(expected);
      });
    }
  });

  describe("is idempotent for every step in every context", () => {
    // The URL is rewritten to the clamped step, so a non-idempotent clamp would
    // rewrite it again on the next load, and again after that.
    const cases = ALL_CONTEXTS.flatMap(({ label, context }) =>
      CALC_STEPS.map((step) => ({ label, context, step })),
    );
    it.each(cases)("$label requesting $step", ({ context, step }) => {
      const once = clampStep(step, context);
      expect(clampStep(once, context)).toBe(once);
    });
  });

  describe("only ever returns a step the live flow could be showing", () => {
    // Restore ⊆ reachable. Without this, a restore can render a screen the
    // subbie could not have navigated to. Keyed by the fixture's LABEL, not the
    // context object itself — an object-identity key (e.g. a Map<ResumeContext,
    // Step[]>) would silently collapse two aliased fixtures into one entry;
    // string labels can't alias that way.
    const REACHABLE_STEPS: Record<string, Step[]> = {
      EMPTY: ["input"],
      VAT_GATED: ["input", "vat"],
      REGION_GATED: ["input", "region"],
      // "capture" is included here — clampStep hands it straight back once an
      // estimate exists, and it is the component's `captured` state, not
      // clampStep, that decides whether that renders the form or the
      // acknowledgement.
      ESTIMATED: ["result", "capture"],
    };

    const cases = ALL_CONTEXTS.flatMap(({ label, context }) => {
      const allowed = REACHABLE_STEPS[label];
      // A context added to ALL_CONTEXTS without a matching reachable-steps entry
      // is a gap in this exact safety property, not something to skip quietly.
      if (!allowed) {
        throw new Error(
          `No REACHABLE_STEPS entry for fixture "${label}" — add one`,
        );
      }
      return CALC_STEPS.map((step) => ({ label, context, step, allowed }));
    });
    it.each(cases)("$label requesting $step", ({ context, step, allowed }) => {
      expect(allowed).toContain(clampStep(step, context));
    });
  });
});
