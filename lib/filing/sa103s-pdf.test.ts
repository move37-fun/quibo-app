/**
 * Tests for the official-PDF filler (lib/filing/sa103s-pdf.ts). These load the REAL
 * committed templates (public/hmrc) and a fabricated sample return, so they exercise the
 * actual HMRC form structure — SA100 AcroForm fields + flat coordinate overlays — end to end.
 * No PII, no network, no store: the filler is pure.
 *
 * The load-bearing suite here is "every placement is re-derived from the template": it parses
 * each page's own vector cell rectangles out of the content stream and checks every configured
 * coordinate against them. That is what makes the placements verifiable in CI rather than
 * eyeballed — a coordinate typo, or a template swapped for a new form year, fails here instead
 * of silently printing a figure into the wrong box on someone's tax return.
 */

import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { describe, expect, it } from "vitest";
import {
  HMRC_CELL_BASELINE_DY,
  HMRC_CELL_DIGIT_DX,
  HMRC_OFFICE_ADDRESS,
  type HmrcCombField,
  type HmrcTextField,
  SA100_ACCOUNT_HOLDER_FIELD,
  SA100_ACCOUNT_NUMBER_COMB,
  SA100_BANK_NAME_FIELD,
  SA100_DOB_COMB,
  SA100_HMRC_OFFICE_ADDRESS_FIELD,
  SA100_RETURN_FIRST_PAGE,
  SA100_SELF_EMPLOYMENT_COUNT_CELL,
  SA100_SELF_EMPLOYMENT_YES_TICK,
  SA100_SORT_CODE_COMB,
  SA100_SUPPLEMENTARY_PAGES_TICK,
  SA103S_BOX_COMBS,
  SA103S_DESCRIPTION_FIELD,
  SA103S_NAME_FIELD,
  SA103S_PDF_LAYOUT_SIGNED_OFF,
  SA103S_UTR_COMB,
} from "@/config/hmrc-pdf-layout";
import {
  dobCombDigits,
  type FilingTemplates,
  fillPreparedReturnPdf,
  issueAddressValue,
  placeCombChars,
  placeCombDigits,
} from "@/lib/filing/sa103s-pdf";
import {
  POST_CHECKLIST,
  prepareSa103sReturn,
} from "@/lib/filing/sa103s-return";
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

/** The same sample with no bank details — the supported "leave boxes 4–7 blank" case. */
const preparedNoBank = prepareSa103sReturn({
  ...SAMPLE_RETURN_INPUT,
  personal: { ...SAMPLE_RETURN_INPUT.personal, bankDetails: undefined },
});

/** A PDF byte stream always begins with the "%PDF" magic. */
function isPdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.slice(0, 4)) === "%PDF";
}

/** Flattened text of one page of a rendered document. */
async function pageText(bytes: Uint8Array, index: number): Promise<string> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [index].extractText()
    .lines.map((l) =>
      l.spans.map((s) => s.chars.map((c) => c.char).join("")).join(""),
    )
    .join(" ")
    .replace(/\s+/g, " ");
}

/* ------------------------------------------------------------------ */
/* Template-derived geometry (the drift-proof machinery)               */
/* ------------------------------------------------------------------ */

interface MeasuredRect {
  x: number;
  bottom: number;
  top: number;
  width: number;
}

/**
 * LibPDF marks `getContentBytes` private in its typings, but it is the direct way to read a
 * page's content stream — and reading the TEMPLATE's own geometry is the entire point of these
 * tests. Narrowly cast rather than walking the object model by hand; if a future LibPDF removes
 * it, these tests fail loudly instead of quietly stopping checking anything.
 */
type ContentReadable = { getContentBytes(): Uint8Array };

/**
 * Every vector rectangle on a page, read from its own content stream (`x y w h re`). Heights
 * are often negative (the form draws downward), so each is normalised to bottom/top.
 */
function pageRects(doc: PDF, pageIndex: number): MeasuredRect[] {
  const page = doc.getPages()[pageIndex] as unknown as ContentReadable;
  const src = new TextDecoder("latin1").decode(page.getContentBytes());
  const N = "(-?\\d*\\.?\\d+)";
  const re = new RegExp(`${N}\\s+${N}\\s+${N}\\s+${N}\\s+re\\b`, "g");
  const out: MeasuredRect[] = [];
  for (const m of src.matchAll(re)) {
    const [x, y, w, h] = m.slice(1, 5).map(Number);
    out.push({
      x,
      bottom: Math.min(y, y + h),
      top: Math.max(y, y + h),
      width: w,
    });
  }
  return out;
}

/** Single-character comb cells are ~13.7pt wide across both forms. */
const isCell = (r: MeasuredRect) => r.width > 13 && r.width < 14.5;

/**
 * Does the template really have a comb cell at every one of `comb.cellXs`, on the row whose
 * bottom edge is exactly where `baselineY` implies?
 *
 * Deliberately NOT "find the nearest matching row": the expected bottom is derived from the
 * CONFIG (baselineY − HMRC_CELL_BASELINE_DY) and the assertion is that the TEMPLATE has cells
 * there. A wrong coordinate therefore finds nothing, instead of snapping to a neighbouring
 * row — which matters because a single-cell tick's x is shared by every question on the page.
 */
function combMatchesTemplate(
  rects: MeasuredRect[],
  comb: HmrcCombField,
): boolean {
  const expectedBottom = comb.baselineY - HMRC_CELL_BASELINE_DY;
  const row = rects.filter(
    (r) => isCell(r) && Math.abs(r.bottom - expectedBottom) <= 0.6,
  );
  return comb.cellXs.every((x) => row.some((r) => Math.abs(r.x - x) <= 0.6));
}

/** The template box whose left edge is `field.x` and whose span contains its baseline. */
function measuredTextBox(
  rects: MeasuredRect[],
  field: HmrcTextField,
): MeasuredRect | null {
  return (
    rects.find(
      (r) =>
        Math.abs(r.x - field.x) <= 0.6 &&
        r.width > 100 && // a ruled writing box, not a single cell
        field.baselineY > r.bottom &&
        field.baselineY < r.top,
    ) ?? null
  );
}

/* ------------------------------------------------------------------ */
/* Output shape                                                        */
/* ------------------------------------------------------------------ */

describe("fillPreparedReturnPdf", () => {
  it("returns one valid PDF: cover sheet + SA100 TR1–TR8 + SA103S SES1–2 = 11 pages", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    expect(isPdf(out)).toBe(true);
    const doc = await PDF.load(out);
    // 1 cover + 8 return pages (10 in the template less the 2 guidance pages) + 2 SES pages.
    expect(doc.getPageCount()).toBe(1 + (10 - SA100_RETURN_FIRST_PAGE) + 2);
    expect(doc.getPageCount()).toBe(11);
  });

  it("DROPS HMRC's guidance sheet — the return starts at TR 1, which must not be posted back", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    // Page 0 is our cover sheet; page 1 must be the real first page of the return.
    expect(await pageText(out, 1)).toContain("Page TR 1");
    // The guidance sheet's own opening line must appear nowhere in the output.
    const doc = await PDF.load(out);
    for (let i = 0; i < doc.getPageCount(); i++) {
      expect(await pageText(out, i)).not.toContain(
        "Important information to include on your tax return",
      );
    }
  });

  it("opens with a keep-back cover sheet telling them to sign and date it", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    const cover = await pageText(out, 0);
    expect(cover).toContain("DO NOT POST THIS PAGE");
    // Signing and dating are the subbie's job — the reminder has to travel with the paper.
    expect(cover).toMatch(/sign/i);
    expect(cover).toContain("box 22");
    for (const item of POST_CHECKLIST) {
      // Compare on the first few words: drawText wraps long lines at maxWidth.
      expect(cover).toContain(item.split(" ").slice(0, 4).join(" "));
    }
  });

  it("fills and FLATTENS the SA100 fields (no interactive fields remain)", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: false,
    });
    const doc = await PDF.load(out);
    // After flatten, the Name/UTR/NINO values are baked into page content, not live fields.
    expect(form(doc)).toBe(0);
  });

  it("writes the name AND address into the multiline Issue address field", () => {
    // The `Name` AcroForm field IS the Issue address block, so it must carry both. Asserted on
    // the composed value: once flattened, a field's appearance is a Form XObject that
    // extractText() does not recurse into (it can't even see the UTR), so reading it back off
    // the page would silently assert nothing.
    const value = issueAddressValue(prepared);
    expect(value.split("\n")).toEqual([
      "Sample Subbie",
      "1 Example Street",
      "Newcastle",
      "NE1 1AA",
    ]);
  });

  it("omits a blank address line rather than leaving a gap", () => {
    // line2 is optional; the sample has none, so it must not appear as an empty line.
    expect(issueAddressValue(prepared)).not.toMatch(/\n\n/);
  });

  it("draws the coordinate overlays only when opted in (gated by the caller)", async () => {
    const withOverlay = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    const withoutOverlay = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: false,
    });
    expect(withOverlay.length).not.toBe(withoutOverlay.length);
    // The SA103S identity header only exists via the overlay, so it proves the gate bites.
    const sesWith = await pageText(withOverlay, 9);
    expect(sesWith).toContain(SAMPLE_RETURN_INPUT.personal.businessDescription);
  });

  it("leaves the repayment boxes untouched when no bank details are given", async () => {
    const withBank = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    const noBank = await fillPreparedReturnPdf(preparedNoBank, templates, {
      overlayCoordinates: true,
    });
    expect(noBank.length).toBeLessThan(withBank.length);
    // TR6 is template page 7, i.e. output page 7 - 2 + 1 (cover) = 6.
    const tr6 = await pageText(noBank, 6);
    expect(tr6).not.toContain("Example Bank plc");
  });

  it("is deterministic — same input, same output bytes", async () => {
    const a = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    const b = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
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
      fillPreparedReturnPdf(huge, templates, { overlayCoordinates: true }),
    ).rejects.toThrow(/overflow/i);
  });
});

/** Live interactive field count (0 once flattened). */
function form(doc: PDF): number {
  return doc.getForm()?.getFields().length ?? 0;
}

/* ------------------------------------------------------------------ */
/* Every placement is re-derived from the template                     */
/* ------------------------------------------------------------------ */

describe("comb placements match the template's own cell grid (drift-proof)", () => {
  const sa100Combs = [
    { label: "SA100 box 1 date of birth", comb: SA100_DOB_COMB },
    {
      label: "SA100 TR2 box 2 self-employment Yes",
      comb: SA100_SELF_EMPLOYMENT_YES_TICK,
    },
    {
      label: "SA100 TR2 box 2 number of businesses",
      comb: SA100_SELF_EMPLOYMENT_COUNT_CELL,
    },
    {
      label: "SA100 TR8 box 21 supplementary pages",
      comb: SA100_SUPPLEMENTARY_PAGES_TICK,
    },
    { label: "SA100 box 6 sort code", comb: SA100_SORT_CODE_COMB },
    { label: "SA100 box 7 account number", comb: SA100_ACCOUNT_NUMBER_COMB },
  ] as const;

  const sa103sCombs = [
    { label: "SA103S UTR", comb: SA103S_UTR_COMB },
    { label: "SA103S box 9 turnover", comb: SA103S_BOX_COMBS.turnover },
    {
      label: "SA103S box 20 expenses",
      comb: SA103S_BOX_COMBS.totalAllowableExpenses,
    },
    { label: "SA103S box 21 net profit", comb: SA103S_BOX_COMBS.netProfit },
    { label: "SA103S box 38 CIS", comb: SA103S_BOX_COMBS.cisDeducted },
  ] as const;

  it.each(sa100Combs)(
    "$label: the template has cells at exactly these coordinates",
    async ({ comb }) => {
      const doc = await PDF.load(templates.sa100);
      expect(
        combMatchesTemplate(pageRects(doc, comb.page), comb),
        `SA100 page ${comb.page} has no comb cells at x=[${comb.cellXs.join(",")}] with bottom ${comb.baselineY - HMRC_CELL_BASELINE_DY}`,
      ).toBe(true);
    },
  );

  it.each(sa103sCombs)(
    "$label: the template has cells at exactly these coordinates",
    async ({ comb }) => {
      const doc = await PDF.load(templates.sa103s);
      expect(
        combMatchesTemplate(pageRects(doc, comb.page), comb),
        `SA103S page ${comb.page} has no comb cells at x=[${comb.cellXs.join(",")}] with bottom ${comb.baselineY - HMRC_CELL_BASELINE_DY}`,
      ).toBe(true);
    },
  );

  it("would catch a shifted coordinate (the check is not vacuous)", async () => {
    // Guards the guard: nudge a baseline off its cell row and the matcher must reject it,
    // otherwise every assertion above would pass no matter what the config said.
    const doc = await PDF.load(templates.sa103s);
    const rects = pageRects(doc, 0);
    const good = SA103S_BOX_COMBS.turnover;
    expect(combMatchesTemplate(rects, good)).toBe(true);
    expect(
      combMatchesTemplate(rects, { ...good, baselineY: good.baselineY + 5 }),
    ).toBe(false);
    expect(
      combMatchesTemplate(rects, {
        ...good,
        cellXs: good.cellXs.map((x) => x + 5),
      }),
    ).toBe(false);
  });

  it("records the measured cell counts, which differ per field", () => {
    expect(SA103S_BOX_COMBS.turnover.cellXs).toHaveLength(6);
    expect(SA103S_BOX_COMBS.totalAllowableExpenses.cellXs).toHaveLength(7);
    expect(SA103S_BOX_COMBS.netProfit.cellXs).toHaveLength(7);
    expect(SA103S_BOX_COMBS.cisDeducted.cellXs).toHaveLength(7);
    expect(SA100_DOB_COMB.cellXs).toHaveLength(8); // DDMMYYYY
    expect(SA100_SORT_CODE_COMB.cellXs).toHaveLength(6);
    expect(SA100_ACCOUNT_NUMBER_COMB.cellXs).toHaveLength(8);
    expect(SA103S_UTR_COMB.cellXs).toHaveLength(10);
    // Ticks are single cells — one "X", nothing else.
    expect(SA100_SELF_EMPLOYMENT_YES_TICK.cellXs).toHaveLength(1);
    expect(SA100_SUPPLEMENTARY_PAGES_TICK.cellXs).toHaveLength(1);
  });
});

describe("free-text placements sit inside the template's own ruled boxes", () => {
  const sa100Fields = [
    { label: "SA100 box 4 bank name", field: SA100_BANK_NAME_FIELD },
    { label: "SA100 box 5 account holder", field: SA100_ACCOUNT_HOLDER_FIELD },
  ] as const;

  const sa103sFields = [
    { label: "SA103S your name", field: SA103S_NAME_FIELD },
    { label: "SA103S box 1 description", field: SA103S_DESCRIPTION_FIELD },
  ] as const;

  it.each(sa100Fields)("$label", async ({ field }) => {
    const doc = await PDF.load(templates.sa100);
    expect(
      measuredTextBox(pageRects(doc, field.page), field),
      `no ruled box at x=${field.x} containing baseline ${field.baselineY}`,
    ).not.toBeNull();
  });

  it.each(sa103sFields)("$label", async ({ field }) => {
    const doc = await PDF.load(templates.sa103s);
    expect(
      measuredTextBox(pageRects(doc, field.page), field),
      `no ruled box at x=${field.x} containing baseline ${field.baselineY}`,
    ).not.toBeNull();
  });

  it("the HMRC office address block sits between its label and the next one", async () => {
    // This block is the one placement with NO ruled box — HMRC prints it empty — so it is
    // pinned to the printed labels above and below it instead.
    const doc = await PDF.load(templates.sa100);
    const lines = doc
      .getPages()
      [SA100_HMRC_OFFICE_ADDRESS_FIELD.page].extractText().lines;
    const baselineOf = (needle: string): number | null => {
      for (const l of lines) {
        const text = l.spans
          .map((s) => s.chars.map((c) => c.char).join(""))
          .join("");
        if (text.includes(needle)) return l.spans[0].chars[0].baseline;
      }
      return null;
    };
    const label = baselineOf("HM Revenue and Customs office address");
    const below = baselineOf("Telephone Reference");
    expect(label).not.toBeNull();
    expect(below).not.toBeNull();
    const lastLine =
      SA100_HMRC_OFFICE_ADDRESS_FIELD.baselineY -
      (HMRC_OFFICE_ADDRESS.length - 1) *
        (SA100_HMRC_OFFICE_ADDRESS_FIELD.lineHeight ?? 12);
    expect(SA100_HMRC_OFFICE_ADDRESS_FIELD.baselineY).toBeLessThan(
      label as number,
    );
    expect(lastLine).toBeGreaterThan(below as number);
  });
});

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

describe("placeCombDigits — per-cell, right-aligned, no separator", () => {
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

      expect(placements).toHaveLength(String(value).length);
      expect(placements.length).toBeLessThanOrEqual(comb.cellXs.length);

      // Right-aligned: the units digit lands in the RIGHTMOST pound cell.
      const units = placements[placements.length - 1];
      expect(units.x).toBe(
        comb.cellXs[comb.cellXs.length - 1] + HMRC_CELL_DIGIT_DX,
      );

      const startCell = comb.cellXs.length - placements.length;
      placements.forEach((p, i) => {
        expect(p.x).toBe(comb.cellXs[startCell + i] + HMRC_CELL_DIGIT_DX);
        expect(p.y).toBe(comb.baselineY);
      });
    },
  );

  it("leaves leading cells empty when the value is shorter than the cell count", () => {
    const comb = SA103S_BOX_COMBS.cisDeducted; // 7 pound cells
    const placements = placeCombDigits(9600, comb); // 4 digits → last 4 cells only
    expect(placements).toHaveLength(4);
    expect(placements[0].x).toBe(comb.cellXs[3] + HMRC_CELL_DIGIT_DX);
  });

  it("throws (fail loud) when the value needs more cells than the box has", () => {
    const comb = SA103S_BOX_COMBS.turnover; // 6 pound cells
    expect(() => placeCombDigits(1_234_567, comb)).toThrow(/overflow/i);
  });
});

describe("fixed-width fields keep their leading zeros", () => {
  it("a sort code beginning 00 fills all six cells, zeros included", () => {
    const placements = placeCombChars("004455", SA100_SORT_CODE_COMB);
    expect(placements.map((p) => p.digit).join("")).toBe("004455");
    // Exactly one character per cell — nothing dropped, nothing shifted right.
    expect(placements).toHaveLength(SA100_SORT_CODE_COMB.cellXs.length);
    expect(placements[0].x).toBe(
      SA100_SORT_CODE_COMB.cellXs[0] + HMRC_CELL_DIGIT_DX,
    );
  });

  it("an account number beginning 0 fills all eight cells", () => {
    const placements = placeCombChars("01234567", SA100_ACCOUNT_NUMBER_COMB);
    expect(placements.map((p) => p.digit).join("")).toBe("01234567");
    expect(placements).toHaveLength(8);
  });

  it("would have been destroyed by a numeric round-trip (why these are strings)", () => {
    // Guards the design decision: placeCombDigits takes a number, so "004455" via that path
    // becomes 4455 and right-aligns two cells too far. This asserts the difference is real.
    expect(placeCombDigits(4455, SA100_SORT_CODE_COMB)).toHaveLength(4);
    expect(placeCombChars("004455", SA100_SORT_CODE_COMB)).toHaveLength(6);
  });
});

describe("dobCombDigits", () => {
  it("reorders ISO YYYY-MM-DD into the form's DDMMYYYY cells", () => {
    expect(dobCombDigits("1985-03-07")).toBe("07031985");
  });

  it("always produces exactly the 8 characters the comb has cells for", () => {
    expect(dobCombDigits("2000-01-01")).toHaveLength(
      SA100_DOB_COMB.cellXs.length,
    );
  });

  it("throws on anything that isn't a well-formed ISO date", () => {
    // A silently mis-parsed date of birth would be drawn looking perfectly plausible.
    expect(() => dobCombDigits("07/03/1985")).toThrow(/ISO/i);
    expect(() => dobCombDigits("1985-3-7")).toThrow(/ISO/i);
    expect(() => dobCombDigits("")).toThrow(/ISO/i);
  });
});

describe("sign-off gate", () => {
  it("is signed off, so the customer PDF carries the figures", () => {
    // Mirrors the HMRC_BOXES_SIGNED_OFF assertion in config/hmrc-boxes.test.ts. If this is
    // ever flipped back to false, the customer receives blank boxes again — which must be a
    // deliberate, visible change rather than a silent regression.
    expect(SA103S_PDF_LAYOUT_SIGNED_OFF).toBe(true);
  });
});
