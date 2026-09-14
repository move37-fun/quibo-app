/**
 * Tests for the restore clamp.
 *
 * Everything about a URL-restorable journey is safe or unsafe here. A step token
 * arrives from the query string, so it may be stale, shared, or hand-edited, and
 * the screens behind it are all guarded on state the token itself doesn't carry.
 * Two properties are asserted as properties, not examples: the clamp is
 * idempotent (so the URL correction can't oscillate) and it never returns
 * prepare_return (so a signed declaration can't become a client-side constant).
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
import type { RefundEstimate } from "@/lib/engine/types";

/**
 * A stand-in estimate. clampStep reads only `expensesWereDefaulted`; the figures
 * are arbitrary and deliberately not asserted on anywhere in this file.
 */
function estimateStub(expensesWereDefaulted = false): RefundEstimate {
  return {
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
    expensesWereDefaulted,
    cisWasDefaulted: true,
    disclaimer: "Estimate: confirm before you file.",
  };
}

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    outcome: { kind: "none" },
    captured: false,
    hasLeadId: false,
    paperPostEnabled: false,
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
/** Figures that support an estimate, but no capture yet. */
const ESTIMATED = context({
  outcome: { kind: "estimate", estimate: estimateStub() },
});
/** Captured, but the capture returned no lead id. */
const CAPTURED_NO_ID = context({
  outcome: { kind: "estimate", estimate: estimateStub() },
  captured: true,
});
/** Captured with a lead id — the upload step can bind. */
const CAPTURED = context({
  outcome: { kind: "estimate", estimate: estimateStub() },
  captured: true,
  hasLeadId: true,
});
/** Captured, with the paper-post flow enabled and real (non-defaulted) expenses. */
const PAPER_POST = context({
  outcome: { kind: "estimate", estimate: estimateStub(false) },
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});
/** Paper-post enabled, but the expenses were the trade-average default. */
const PAPER_POST_DEFAULTED = context({
  outcome: { kind: "estimate", estimate: estimateStub(true) },
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});

/**
 * The single source of "every context" — referenced by every property loop
 * below instead of each loop repeating its own copy of the fixture list. A
 * fixture added here and nowhere else still gets covered by all four loops
 * (input-always-allowed, never-prepare_return, idempotence, reachable) because
 * they all iterate this array; only REACHABLE_STEPS needs a matching entry, and
 * that lookup throws if one is missing rather than silently under-covering.
 */
const ALL_CONTEXTS: Array<{ label: string; context: ResumeContext }> = [
  { label: "EMPTY", context: EMPTY },
  { label: "VAT_GATED", context: VAT_GATED },
  { label: "REGION_GATED", context: REGION_GATED },
  { label: "ESTIMATED", context: ESTIMATED },
  { label: "CAPTURED_NO_ID", context: CAPTURED_NO_ID },
  { label: "CAPTURED", context: CAPTURED },
  { label: "PAPER_POST", context: PAPER_POST },
  { label: "PAPER_POST_DEFAULTED", context: PAPER_POST_DEFAULTED },
];

describe("clampStep", () => {
  describe("always allows the input step", () => {
    it.each(ALL_CONTEXTS)("in $label", ({ context }) => {
      expect(clampStep("input", context)).toBe("input");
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
      expect(clampStep("region", ESTIMATED)).toBe("input");
      expect(clampStep("region", VAT_GATED)).toBe("vat");
      expect(clampStep("region", EMPTY)).toBe("input");
    });
  });

  describe("with an estimate but no capture", () => {
    const cases: Array<[Step, Step]> = [
      ["result", "result"],
      ["capture", "capture"],
      // Neither gate screen is reachable for figures that produced an estimate, so a
      // token saying otherwise is stale.
      ["vat", "input"],
      ["region", "input"],
      // Everything past capture needs a captured lead; result is the deepest
      // screen the live flow could be showing.
      ["upload", "result"],
      ["done", "result"],
      ["file_help", "result"],
      ["box_guide", "result"],
      ["declaration", "result"],
      ["prepare_return", "result"],
    ];
    for (const [requested, expected] of cases) {
      it(`clamps ${requested} to ${expected}`, () => {
        expect(clampStep(requested, ESTIMATED)).toBe(expected);
      });
    }
  });

  describe("after capture", () => {
    it("restores the upload step when the lead id is held", () => {
      // The regression this guards: folding "upload" in with "capture" would bounce a
      // subbie who reloaded on the bank-statement step into re-skipping the CIS one.
      expect(clampStep("upload", CAPTURED)).toBe("upload");
    });

    it("skips the upload step when the lead id is missing", () => {
      // The upload has to bind to a lead; without an id the live flow went
      // straight to done (see onCaptured).
      expect(clampStep("upload", CAPTURED_NO_ID)).toBe("done");
    });

    it("clamps a cold-load ?step=cis exactly as ?step=upload", () => {
      // Same reasoning as "upload": the step needs a lead behind it, and a shared or
      // hand-edited URL has none.
      expect(clampStep("cis", CAPTURED)).toBe("cis");
      expect(clampStep("cis", CAPTURED_NO_ID)).toBe("done");
    });

    it("restores the post-capture screens", () => {
      expect(clampStep("done", CAPTURED)).toBe("done");
      expect(clampStep("file_help", CAPTURED)).toBe("file_help");
      expect(clampStep("box_guide", CAPTURED)).toBe("box_guide");
    });

    // "capture" is NOT re-enterable once captured — see the comment on
    // clampStep. History after a successful capture is
    // [.../result, .../capture, .../cis], because onCaptured pushes "cis"
    // rather than replacing "capture"; without this the browser Back button
    // could reopen a blank capture form and trigger a second lead submission
    // (a second `leads` row, `lead_captured` event, and Meta Pixel Lead
    // conversion — app/api/leads/route.ts has no dedupe). It resolves to the
    // ENDING screen rather than to "cis": a back presser has already uploaded
    // through the tokenised page, so dropping them into the upload flow again
    // invites a duplicate submission of the same statements. "done" is the one
    // screen that can offer them a route back.
    it("clamps a post-capture 'capture' request to the ending screen", () => {
      expect(clampStep("capture", CAPTURED)).toBe("done");
      expect(clampStep("capture", CAPTURED_NO_ID)).toBe("done");
    });

    // Explicit rows for the steps that, before this, were only bounded by the
    // reachable-set `toContain` check below — which would pass even if the
    // clamp swapped "result" and "capture" for each other.
    describe("clamps stale-or-shallow tokens once captured", () => {
      const cases: Array<[Step, Step]> = [
        // "vat" is unreachable once an estimate exists, same as under ESTIMATED.
        ["vat", "input"],
        ["result", "result"],
        // "capture" is covered by the dedicated test above, not repeated here.
      ];
      for (const [requested, expected] of cases) {
        it(`clamps ${requested} to ${expected}`, () => {
          expect(clampStep(requested, CAPTURED)).toBe(expected);
        });
      }
    });
  });

  describe("the paper-post gate", () => {
    it("floors to file_help even in a fully paper-post context — the branch is closed", () => {
      // SELF_REPORTED_FILING_OPEN is false, so the calculator no longer prepares a
      // return from typed figures at all (finding 13). This context satisfies BOTH
      // remaining conditions — flow enabled, real non-defaulted expenses — and still
      // floors, which is the point: closing only the CTA would leave the bypass
      // reachable as a hand-typed ?step=declaration.
      expect(clampStep("prepare_return", PAPER_POST)).toBe("file_help");
      expect(clampStep("declaration", PAPER_POST)).toBe("file_help");
    });

    it("falls back to file_help when the flow is disabled", () => {
      expect(clampStep("prepare_return", CAPTURED)).toBe("file_help");
      expect(clampStep("declaration", CAPTURED)).toBe("file_help");
    });

    it("falls back to file_help when the expenses were defaulted", () => {
      // Aaron's rule: a trade-average default must never feed a filing return.
      expect(clampStep("prepare_return", PAPER_POST_DEFAULTED)).toBe(
        "file_help",
      );
      expect(clampStep("declaration", PAPER_POST_DEFAULTED)).toBe("file_help");
    });

    describe("NEVER returns prepare_return, in any context", () => {
      const cases = ALL_CONTEXTS.flatMap(({ label, context }) =>
        CALC_STEPS.map((step) => ({ label, context, step })),
      );
      it.each(cases)("$label requesting $step", ({ context, step }) => {
        expect(clampStep(step, context)).not.toBe("prepare_return");
      });
    });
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
      ESTIMATED: ["input", "result", "capture"],
      // "capture" is absent from every captured-context list below: once
      // captured, clampStep never returns "capture" (see the post-capture rule
      // above) — the live flow has no path back into the capture form either,
      // only forward to upload/done. Listing it here would loosen this property
      // to something clampStep no longer does.
      CAPTURED_NO_ID: ["input", "result", "done", "file_help", "box_guide"],
      CAPTURED: [
        "input",
        "result",
        "cis",
        "upload",
        "done",
        "file_help",
        "box_guide",
      ],
      PAPER_POST: [
        "input",
        "result",
        "cis",
        "upload",
        "done",
        "file_help",
        "box_guide",
        "declaration",
      ],
      PAPER_POST_DEFAULTED: [
        "input",
        "result",
        "cis",
        "upload",
        "done",
        "file_help",
        "box_guide",
      ],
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
