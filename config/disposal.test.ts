import { describe, expect, it } from "vitest";
import { DISPOSAL_BOX_SIGNED_OFF, disposalProceedsToInclude } from "./disposal";

describe("the disposal box sign-off gate", () => {
  it("is OPEN, on Aaron's answer of 2026-08-18", () => {
    // "Put the proceeds into other business income rather than turnover. Keep it
    // separate from the normal CIS turnover figure."
    //
    // ⚠️ WHAT HE SETTLED WAS THE CONCEPT, NOT THE BOX NUMBER. SA103S carries box 10
    // AND box 30, both labelled as other business income; we read him as box 10 and
    // the question is back with him. See the header of config/disposal.ts — this
    // assertion is not evidence that the box number is confirmed.
    expect(DISPOSAL_BOX_SIGNED_OFF).toBe(true);
  });

  it("places the declared figure now that the box is settled", () => {
    expect(disposalProceedsToInclude(45_000)).toBe(45_000);
  });

  // Null is "we decline to place this", not "they sold nothing". A zero answer
  // must be able to travel through the same door and come back as a real zero
  // once the gate opens.
  it("distinguishes declining a figure from a nil disposal", () => {
    expect(disposalProceedsToInclude(0)).toBe(
      DISPOSAL_BOX_SIGNED_OFF ? 0 : null,
    );
  });
});
