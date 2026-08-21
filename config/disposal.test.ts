import { describe, expect, it } from "vitest";
import { DISPOSAL_BOX_SIGNED_OFF, disposalPlacement } from "./disposal";

describe("the disposal box sign-off gate", () => {
  it("is OPEN, and the box NUMBER is now confirmed too", () => {
    // Aaron, 2026-08-18: "Put the proceeds into other business income rather than
    // turnover. Keep it separate from the normal CIS turnover figure." Then, on
    // 2026-08-21, the box itself: "Box 10 is correct if on a cash basis."
    //
    // The earlier version of this test carried a warning that only the CONCEPT was
    // settled and box 30 was still possible. That caveat is closed — see the header
    // of config/disposal.ts.
    expect(DISPOSAL_BOX_SIGNED_OFF).toBe(true);
  });

  it("places ordinary kit in the box", () => {
    expect(disposalPlacement(45_000, "expensed_kit")).toEqual({
      kind: "include",
      proceedsPence: 45_000,
    });
  });

  // Aaron's exception, 2026-08-21: "The only important exception is cars, and cars
  // will be dealt with on the capital allowances." A car's cost never reached box 20,
  // so taxing its proceeds in box 10 while the allowance side goes unadjusted is a
  // wrong return that reconciles against every other figure on the page.
  it("WITHHOLDS a car, naming the reason", () => {
    expect(disposalPlacement(45_000, "capital_allowance_asset")).toEqual({
      kind: "withhold",
      reason: "capital_allowance_asset",
    });
  });

  it("withholds until we know WHAT was sold", () => {
    // Not a nil claim and not an error — they gave us an amount and we have not
    // asked the follow-up yet. Withholding is the only safe reading: half of the
    // possible answers must not reach box 10.
    expect(disposalPlacement(45_000, null)).toEqual({
      kind: "withhold",
      reason: "asset_kind_outstanding",
    });
  });

  // "They sold nothing" is a complete answer. It must travel through the same door
  // and come back as a real zero WITHOUT needing the follow-up, because there is
  // nothing to place and asking would be friction on a settled figure.
  it("distinguishes declining a figure from a nil disposal", () => {
    expect(disposalPlacement(0, null)).toEqual({
      kind: "include",
      proceedsPence: 0,
    });
  });
});
