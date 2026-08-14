import { describe, expect, it } from "vitest";
import { DISPOSAL_BOX_SIGNED_OFF, disposalProceedsToInclude } from "./disposal";

describe("the disposal box sign-off gate", () => {
  // The assertion that has to be UPDATED, deliberately, when Aaron answers.
  // Without it the gate could be opened by an unrelated edit and nothing would
  // say so — the same posture as the mileage and second-check sign-offs.
  it("is CLOSED until Aaron says which box disposal proceeds belong in", () => {
    expect(DISPOSAL_BOX_SIGNED_OFF).toBe(false);
  });

  it("places no figure at all while the gate is closed", () => {
    expect(disposalProceedsToInclude(45_000)).toBeNull();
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
