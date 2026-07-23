/**
 * Tests for the official-PDF filler (lib/filing/sa103s-pdf.ts). These load the REAL
 * committed templates (public/hmrc) and a fabricated sample return, so they exercise the
 * actual HMRC form structure — SA100 AcroForm fields + SA103S flat overlay — end to end.
 * No PII, no network, no store: the filler is pure.
 */

import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { describe, expect, it } from "vitest";
import {
  SA103S_BOX_COMBS,
  SA103S_CELL_DIGIT_DX,
} from "@/config/hmrc-pdf-layout";
import {
  type FilingTemplates,
  fillPreparedReturnPdf,
  placeCombDigits,
} from "@/lib/filing/sa103s-pdf";
import { prepareSa103sReturn } from "@/lib/filing/sa103s-return";
import { SAMPLE_RETURN_INPUT } from "@/lib/filing/sample-return";

const templates: FilingTemplates = {
  sa100: new Uint8Array(
    readFileSync(new URL("../../public/hmrc/SA100-2026.pdf", import.meta.url)),
  ),
  sa103s: new Uint8Array(
    readFileSync(new URL("../../public/hmrc/SA103S-2026.pdf", import.meta.url)),
  ),
};

const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);

/** A PDF byte stream always begins with the "%PDF" magic. */
function isPdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.slice(0, 4)) === "%PDF";
}

describe("fillPreparedReturnPdf", () => {
  it("returns one combined, valid PDF of the SA100 (10pp) + SA103S (2pp)", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: true,
    });
    expect(isPdf(out)).toBe(true);
    const doc = await PDF.load(out);
    expect(doc.getPageCount()).toBe(12);
  });

  it("fills and FLATTENS the SA100 fields (no interactive fields remain)", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: false,
    });
    const doc = await PDF.load(out);
    const form = doc.getForm();
    // After flatten, the Name/UTR/NINO fields are baked into page content, not live fields.
    expect(form?.getFields().length ?? 0).toBe(0);
  });

  it("draws the SA103S overlay only when opted in (gated by the caller)", async () => {
    const withOverlay = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: true,
    });
    const withoutOverlay = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: false,
    });
    // Overlaying four figures adds page content, so the byte streams must differ.
    expect(withOverlay.length).not.toBe(withoutOverlay.length);
  });

  it("is deterministic — same input, same output bytes", async () => {
    const a = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: true,
    });
    const b = await fillPreparedReturnPdf(prepared, templates, {
      overlaySa103s: true,
    });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it("fails loud (throws) when a figure overflows its box's cell count — no silent overflow", async () => {
    // box 9 (turnover) has 6 pound cells; an 8-digit turnover must throw, not draw off-grid.
    const huge = prepareSa103sReturn({
      ...SAMPLE_RETURN_INPUT,
      figures: { ...SAMPLE_RETURN_INPUT.figures, turnover: 12_345_678 },
    });
    await expect(
      fillPreparedReturnPdf(huge, templates, { overlaySa103s: true }),
    ).rejects.toThrow(/overflow/i);
  });
});

describe("placeCombDigits — per-cell, right-aligned, no separator", () => {
  // Known case from the brief: turnover→9, expenses→20, net profit→21, CIS→38.
  const cases = [
    { label: "box 9 turnover", key: "turnover", value: 48000 },
    { label: "box 20 expenses", key: "totalAllowableExpenses", value: 12000 },
    { label: "box 21 net profit", key: "netProfit", value: 36000 },
    { label: "box 38 CIS", key: "cisDeducted", value: 9600 },
  ] as const;

  it.each(cases)(
    "$label: one digit per cell, right-aligned, no separator",
    ({ key, value }) => {
      const comb = SA103S_BOX_COMBS[key];
      const placements = placeCombDigits(value, comb);

      // Digits reconstruct the whole-pound value with NO thousands separator, NO £, NO pence.
      expect(placements.map((p) => p.digit).join("")).toBe(String(value));
      expect(
        placements.some(
          (p) => p.digit === "," || p.digit === "£" || p.digit === ".",
        ),
      ).toBe(false);

      // One placement per digit, never more than the box has pound cells.
      expect(placements).toHaveLength(String(value).length);
      expect(placements.length).toBeLessThanOrEqual(comb.cellXs.length);

      // Right-aligned: the units digit lands in the RIGHTMOST pound cell (flush to the point).
      const units = placements[placements.length - 1];
      expect(units.x).toBe(
        comb.cellXs[comb.cellXs.length - 1] + SA103S_CELL_DIGIT_DX,
      );

      // Each digit maps to consecutive cells ending at the rightmost; all share the baseline.
      const startCell = comb.cellXs.length - placements.length;
      placements.forEach((p, i) => {
        expect(p.x).toBe(comb.cellXs[startCell + i] + SA103S_CELL_DIGIT_DX);
        expect(p.y).toBe(comb.baselineY);
      });
    },
  );

  it("leaves leading cells empty when the value is shorter than the cell count", () => {
    const comb = SA103S_BOX_COMBS.cisDeducted; // 7 pound cells
    const placements = placeCombDigits(9600, comb); // 4 digits → last 4 cells only
    expect(placements).toHaveLength(4);
    expect(placements[0].x).toBe(comb.cellXs[3] + SA103S_CELL_DIGIT_DX); // starts at cell index 3
  });

  it("throws (fail loud) when the value needs more cells than the box has", () => {
    const comb = SA103S_BOX_COMBS.turnover; // 6 pound cells
    expect(() => placeCombDigits(1_234_567, comb)).toThrow(/overflow/i); // 7 digits > 6 cells
  });

  it("records the measured per-box cell counts (box 9 = 6; boxes 20/21/38 = 7)", () => {
    expect(SA103S_BOX_COMBS.turnover.cellXs).toHaveLength(6);
    expect(SA103S_BOX_COMBS.totalAllowableExpenses.cellXs).toHaveLength(7);
    expect(SA103S_BOX_COMBS.netProfit.cellXs).toHaveLength(7);
    expect(SA103S_BOX_COMBS.cisDeducted.cellXs).toHaveLength(7);
  });
});

describe("baselineY is tied to each field's printed £ baseline (drift-proof)", () => {
  // Derive the reference baseline from the TEMPLATE's own pre-printed £ glyph for each field
  // and assert baselineY matches it — so drawn digits share the printed baseline, and any
  // future drift (or a template swap) fails here rather than shipping mis-aligned digits.
  // LibPDF reports char.baseline in bottom-left points, the same space as drawText/baselineY
  // (verified: box 9 £ baseline ≈ 323).
  const cases = [
    { label: "box 9 turnover", key: "turnover" },
    { label: "box 20 expenses", key: "totalAllowableExpenses" },
    { label: "box 21 net profit", key: "netProfit" },
    { label: "box 38 CIS", key: "cisDeducted" },
  ] as const;

  /** The printed £ baseline for a box's field: the £ glyph in that column nearest the row. */
  async function referenceBaseline(
    key: (typeof cases)[number]["key"],
  ): Promise<number | null> {
    const comb = SA103S_BOX_COMBS[key];
    const doc = await PDF.load(templates.sa103s);
    const pageText = doc.getPages()[comb.page].extractText();
    const targetX = comb.cellXs[0];
    let ref: number | null = null;
    let best = Infinity;
    for (const line of pageText.lines) {
      for (const span of line.spans) {
        for (const ch of span.chars) {
          if (ch.char !== "£") continue;
          if (Math.abs(ch.bbox.x - targetX) > 12) continue; // same column as this box
          const dist = Math.abs(ch.baseline - comb.baselineY);
          if (dist < best) {
            best = dist;
            ref = ch.baseline;
          }
        }
      }
    }
    return ref;
  }

  it.each(cases)(
    "$label: baselineY sits on the field's printed £ baseline",
    async ({ key }) => {
      const comb = SA103S_BOX_COMBS[key];
      const ref = await referenceBaseline(key);
      expect(
        ref,
        `no £ glyph found near x=${comb.cellXs[0]} on page ${comb.page}`,
      ).not.toBeNull();
      // Digits are placed from their baseline, so matching baselineY to the £ baseline makes
      // them share a baseline regardless of font metrics. Small tolerance for rounding.
      expect(Math.abs(comb.baselineY - (ref as number))).toBeLessThan(1.5);
    },
  );
});
