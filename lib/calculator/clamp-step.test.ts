/**
 * Tests for the restore clamp.
 *
 * Everything about a URL-restorable journey is safe or unsafe here. A step token
 * arrives from the query string, so it may be stale, shared, or hand-edited, and
 * the screens behind it are all guarded on state the token itself doesn't carry.
 * Two properties are asserted as properties, not examples: the clamp is
 * idempotent (so the URL correction can't oscillate) and it never returns
 * prepare_return (so a signed declaration can't become a client-side constant).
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
      incomeTax: 3766,
      class4Nic: 0,
      taxDue: 3766,
      cisDeducted: 8400,
      refund: 4634,
    },
    noRefundDue: false,
    expensesWereDefaulted,
    cisWasDefaulted: true,
    disclaimer: "Estimate — confirm before you file.",
  };
}

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    estimate: null,
    vatGated: false,
    captured: false,
    hasLeadId: false,
    paperPostEnabled: false,
    ...overrides,
  };
}

/** Nothing usable was stored — a fresh visitor following someone else's link. */
const EMPTY = context();
/** The stored total was at/above the VAT threshold, so the live flow showed the gate. */
const VAT_GATED = context({ vatGated: true });
/** Figures that support an estimate, but no capture yet. */
const ESTIMATED = context({ estimate: estimateStub() });
/** Captured, but the capture returned no lead id. */
const CAPTURED_NO_ID = context({ estimate: estimateStub(), captured: true });
/** Captured with a lead id — the upload step can bind. */
const CAPTURED = context({
  estimate: estimateStub(),
  captured: true,
  hasLeadId: true,
});
/** Captured, with the paper-post flow enabled and real (non-defaulted) expenses. */
const PAPER_POST = context({
  estimate: estimateStub(false),
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});
/** Paper-post enabled, but the expenses were the trade-average default. */
const PAPER_POST_DEFAULTED = context({
  estimate: estimateStub(true),
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});

describe("clampStep", () => {
  it("always allows the input step", () => {
    for (const ctx of [EMPTY, VAT_GATED, ESTIMATED, CAPTURED, PAPER_POST]) {
      expect(clampStep("input", ctx)).toBe("input");
    }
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

  describe("with an estimate but no capture", () => {
    const cases: Array<[Step, Step]> = [
      ["result", "result"],
      ["capture", "capture"],
      // The VAT screen is unreachable for figures that produced an estimate, so a
      // token saying otherwise is stale.
      ["vat", "input"],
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
      expect(clampStep("upload", CAPTURED)).toBe("upload");
    });

    it("skips the upload step when the lead id is missing", () => {
      // The upload has to bind to a lead; without an id the live flow went
      // straight to done (see onCaptured).
      expect(clampStep("upload", CAPTURED_NO_ID)).toBe("done");
    });

    it("restores the post-capture screens", () => {
      expect(clampStep("done", CAPTURED)).toBe("done");
      expect(clampStep("file_help", CAPTURED)).toBe("file_help");
      expect(clampStep("box_guide", CAPTURED)).toBe("box_guide");
    });
  });

  describe("the paper-post gate", () => {
    it("lands on the declaration gate, never on the PII form", () => {
      // PrepareReturnForm hard-codes all four confirmations to true on the
      // strength of having been reached through DeclarationGate. A restore
      // therefore has to make the subbie confirm again.
      expect(clampStep("prepare_return", PAPER_POST)).toBe("declaration");
      expect(clampStep("declaration", PAPER_POST)).toBe("declaration");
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

    it("NEVER returns prepare_return, in any context", () => {
      const contexts = [
        EMPTY,
        VAT_GATED,
        ESTIMATED,
        CAPTURED_NO_ID,
        CAPTURED,
        PAPER_POST,
        PAPER_POST_DEFAULTED,
      ];
      for (const ctx of contexts) {
        for (const step of CALC_STEPS) {
          expect(clampStep(step, ctx)).not.toBe("prepare_return");
        }
      }
    });
  });

  it("is idempotent for every step in every context", () => {
    // The URL is rewritten to the clamped step, so a non-idempotent clamp would
    // rewrite it again on the next load, and again after that.
    const contexts = [
      EMPTY,
      VAT_GATED,
      ESTIMATED,
      CAPTURED_NO_ID,
      CAPTURED,
      PAPER_POST,
      PAPER_POST_DEFAULTED,
    ];
    for (const ctx of contexts) {
      for (const step of CALC_STEPS) {
        const once = clampStep(step, ctx);
        expect(clampStep(once, ctx)).toBe(once);
      }
    }
  });

  it("only ever returns a step the live flow could be showing", () => {
    // Restore ⊆ reachable. Without this, a restore can render a screen the
    // subbie could not have navigated to.
    const reachable = new Map<ResumeContext, Step[]>([
      [EMPTY, ["input"]],
      [VAT_GATED, ["input", "vat"]],
      [ESTIMATED, ["input", "result", "capture"]],
      [
        CAPTURED_NO_ID,
        ["input", "result", "capture", "done", "file_help", "box_guide"],
      ],
      [
        CAPTURED,
        [
          "input",
          "result",
          "capture",
          "upload",
          "done",
          "file_help",
          "box_guide",
        ],
      ],
      [
        PAPER_POST,
        [
          "input",
          "result",
          "capture",
          "upload",
          "done",
          "file_help",
          "box_guide",
          "declaration",
        ],
      ],
      [
        PAPER_POST_DEFAULTED,
        [
          "input",
          "result",
          "capture",
          "upload",
          "done",
          "file_help",
          "box_guide",
        ],
      ],
    ]);
    for (const [ctx, allowed] of reachable) {
      for (const step of CALC_STEPS) {
        expect(allowed).toContain(clampStep(step, ctx));
      }
    }
  });
});
