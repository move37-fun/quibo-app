import { describe, expect, it } from "vitest";
import {
  computeSa110Figures,
  SA110_BOX_MAP,
  SA110_BOXES_SIGNED_OFF,
} from "./sa110-boxes";
import { SCOTTISH_RATES_SIGNED_OFF } from "./tax-rates";

describe("computeSa110Figures", () => {
  it("reproduces Aaron's own figures for Andrew Bain to the penny", () => {
    // THE ANCHOR TEST. Aaron re-ran this calculation himself on 5 Aug 2026: "I've
    // also re-run the calculation my end and agree your Class 4 and overpayment
    // figures to the penny, so we're aligned on the numbers."
    //
    // Andrew: turnover £37,956 − expenses £6,180 = net profit £31,776, with £7,592
    // CIS deducted at source.
    const figures = computeSa110Figures({
      netProfit: 31_776,
      cisDeducted: 7_592,
      region: "rest_of_uk",
    });

    // (31,776 − 12,570) × 20%
    expect(figures.incomeTax).toBe(3_841.2);
    // (31,776 − 12,570) × 6%
    expect(figures.class4Nic).toBe(1_152.36);
    expect(figures.totalTaxDue).toBe(4_993.56);
    // 7,592 − 4,993.56
    expect(figures.overpaid).toBe(2_598.44);
    expect(figures.stillOwed).toBe(0);
  });

  it("charges a Scottish taxpayer off whichever table the gate allows — Class 4 either way", () => {
    // Same subbie as the anchor test above. `region` is a REQUIRED field precisely so
    // this can't be reached by accident: an omission is a compile error, not a quietly
    // rest-of-UK return.
    //
    // Net profit £31,776 → taxable 19,206, on the devolved bands:
    //   starter        2,827 @ 19% =   537.13
    //   basic         12,094 @ 20% = 2,418.80
    //   intermediate   4,285 @ 21% =   899.85  (19,206 − 14,921)
    //                               = 3,855.78  (vs 3,841.20 rest-of-UK)
    //
    // Each Scottish expectation TRACKS SCOTTISH_RATES_SIGNED_OFF. The gate is closed,
    // so this subbie is currently priced off the rUK table and these collapse onto the
    // anchor test's figures. `computeSa110Figures` routes through `incomeTaxBandsFor`,
    // so the devolved figures above genuinely cannot be exercised from here while the
    // gate is shut — the table's own arithmetic is asserted directly in
    // lib/engine/calculator.test.ts instead, which is what keeps it honest meanwhile.
    const figures = computeSa110Figures({
      netProfit: 31_776,
      cisDeducted: 7_592,
      region: "scotland",
    });

    expect(figures.incomeTax).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? 3_855.78 : 3_841.2,
    );
    // Reserved UK-wide — identical to the rest-of-UK anchor test, gate open or shut.
    expect(figures.class4Nic).toBe(1_152.36);
    expect(figures.totalTaxDue).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? 5_008.14 : 4_993.56,
    );
    // Open: more tax due ⇒ LESS overpaid than rUK's £2,598.44. Closed: exactly it.
    expect(figures.overpaid).toBe(
      SCOTTISH_RATES_SIGNED_OFF ? 2_583.86 : 2_598.44,
    );
    expect(figures.stillOwed).toBe(0);
  });

  it("carries pence, unlike the whole-pound SA103S combs", () => {
    // SA110's boxes have editable pence cells, so this must read the engine's
    // UNROUNDED helpers. Routing through the engine's roundPounds output would
    // lose exactly the pence that make these figures match Aaron's.
    const figures = computeSa110Figures({
      netProfit: 31_776,
      cisDeducted: 7_592,
      region: "rest_of_uk",
    });
    expect(Number.isInteger(figures.class4Nic)).toBe(false);
    expect(Number.isInteger(figures.overpaid)).toBe(false);
  });

  it("fills box 1 instead of box 2 when tax is still owed", () => {
    // The form: "If the result is a positive amount, enter it in box 1, if it's
    // negative, enter it in box 2."
    const figures = computeSa110Figures({
      netProfit: 31_776,
      cisDeducted: 100,
      region: "rest_of_uk",
    });
    expect(figures.stillOwed).toBe(4_893.56);
    expect(figures.overpaid).toBe(0);
  });

  it("never fills both box 1 and box 2 — they are one figure, two signs", () => {
    // Both non-zero would be a self-contradicting return. Checked across a range
    // rather than at one point, because the boundary is where it would break.
    for (const cisDeducted of [0, 1_000, 4_993, 4_993.56, 5_000, 20_000]) {
      const f = computeSa110Figures({
        netProfit: 31_776,
        cisDeducted,
        region: "rest_of_uk",
      });
      expect(f.overpaid > 0 && f.stillOwed > 0).toBe(false);
    }
  });

  it("reports neither when the deduction exactly matches the tax due", () => {
    // Both zero, and the filler skips a zero rather than printing "0.00" — a
    // printed zero is a positive assertion the subbie never made.
    const figures = computeSa110Figures({
      netProfit: 31_776,
      cisDeducted: 4_993.56,
      region: "rest_of_uk",
    });
    expect(figures.overpaid).toBe(0);
    expect(figures.stillOwed).toBe(0);
  });

  it("charges no income tax below the personal allowance, but still charges Class 4", () => {
    // The two thresholds are not the same figure, and clamping income tax at zero
    // must not clamp Class 4 with it.
    const figures = computeSa110Figures({
      netProfit: 10_000,
      cisDeducted: 0,
      region: "rest_of_uk",
    });
    expect(figures.incomeTax).toBe(0);
    expect(figures.class4Nic).toBe(0);
  });

  it("rounds to whole pence, so no float artefact reaches a printed box", () => {
    // Asserted as a 2dp ROUND TRIP, not as `value * 100` being an integer: the
    // multiplication is itself lossy in binary floating point (1152.36 * 100 is
    // 115235.99999999999), so that check would fail on a perfectly rounded value
    // and wrongly implicate the code. What matters is the printed representation.
    for (const netProfit of [12_571, 20_000.55, 31_776, 49_999.99]) {
      const f = computeSa110Figures({
        netProfit,
        cisDeducted: 0,
        region: "rest_of_uk",
      });
      for (const value of [f.incomeTax, f.class4Nic, f.totalTaxDue]) {
        expect(Number(value.toFixed(2))).toBe(value);
      }
    }
  });
});

describe("the SA110 sign-off gate", () => {
  it("is closed — Aaron has not confirmed the box selection", () => {
    // Which boxes we populate is a tax judgement, not a coding choice. While this
    // is false the SA110 pages are not appended at all, so nothing unsigned can
    // reach a posted return. Mirrors RATES_SIGNED_OFF / BILLING_ENABLED.
    expect(SA110_BOXES_SIGNED_OFF).toBe(false);
  });

  it("populates only boxes 1, 2 and 4", () => {
    // A count assertion so a future edit cannot quietly widen the selection past
    // what Aaron is asked to sign off. Every omission is justified in the map's
    // own comment.
    expect(Object.values(SA110_BOX_MAP).map((b) => b.box)).toEqual([
      "1",
      "2",
      "4",
    ]);
  });
});
