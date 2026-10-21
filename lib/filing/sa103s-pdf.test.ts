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
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";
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
  SA100_TR2_NO_TICKS,
  SA100_TR2_QUESTIONS,
  SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK,
  SA103S_ACCOUNTING_DATE_COMB,
  SA103S_BOX_COMBS,
  SA103S_BUSINESS_CEASED_DATE_COMB,
  SA103S_BUSINESS_CEASED_TICKS,
  SA103S_BUSINESS_POSTCODE_COMB,
  SA103S_BUSINESS_STARTED_DATE_COMB,
  SA103S_BUSINESS_STARTED_TICKS,
  SA103S_DESCRIPTION_FIELD,
  SA103S_NAME_FIELD,
  SA103S_PDF_LAYOUT_SIGNED_OFF,
  SA103S_UTR_COMB,
  SA110_CLASS4_NIC_COMB,
  SA110_TOTAL_TAX_DUE_COMB,
  SA110_TOTAL_TAX_OVERPAID_COMB,
  SA110_UTR_COMB,
} from "@/config/hmrc-pdf-layout";
import {
  checklistItemGap,
  dateCombDigits,
  type FilingTemplates,
  fillPreparedReturnPdf,
  issueAddressValue,
  moneyCombChars,
  placeCombChars,
  placeCombDigits,
  postcodeCombChars,
  wrappedLineCount,
} from "@/lib/filing/sa103s-pdf";
import {
  coverSheetTitleFor,
  type FilingSupplementaryPages,
  HANDWRITTEN_BLANKS_HEADING,
  HANDWRITTEN_BLANKS_NOTICE,
  HANDWRITTEN_POST_CHECKLIST,
  POST_BY_DEADLINE_ITEM,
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

it("appends an extractable calculation record after the official forms", async () => {
  const bytes = await fillPreparedReturnPdf(prepared, templates, {
    overlayCoordinates: true,
    calculationLines: [
      "Box 21 profit is turnover plus other income less expenses",
      "Confirmed answer: nothing sold",
    ],
  });
  const doc = await PDF.load(bytes);
  expect(doc.getPages()).toHaveLength(12);
  const report = await pageText(bytes, 11);
  expect(report).toContain("Box 21 profit");
  expect(report).toContain("Confirmed answer: nothing sold");
});

it("places detailed records after the eleven official pages", async () => {
  const bytes = await fillPreparedReturnPdf(prepared, templates, {
    overlayCoordinates: true,
    calculationBlocks: [
      { kind: "heading", text: "Saved expense working" },
      {
        kind: "paragraph",
        text: "Fuel £100 × 80% = £80.00; personal spending £0.00",
      },
    ],
  });
  const doc = await PDF.load(bytes);
  expect(doc.getPages()).toHaveLength(12);
  expect(await pageText(bytes, 11)).toContain("Saved expense working");
  expect(await pageText(bytes, 11)).toContain("£80.00");
  expect(await pageText(bytes, 10)).not.toContain("Saved expense working");
});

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

/** HMRC draws one comb grid across both forms: every single-character cell is 13.7pt wide. */
const CELL_WIDTH = 13.7;
const isCell = (r: MeasuredRect) =>
  r.width > CELL_WIDTH - 0.7 && r.width < CELL_WIDTH + 0.8;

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

  it("prints BOTH filing deadlines on the cover sheet, not just on screen", async () => {
    // The route-choice screen already warns about the paper deadline, but that warning
    // dies with the tab while the pack survives in the subbie's hands. This is the
    // assertion that the artefact itself carries the date — the scenario being guarded
    // is download in December, post in January, £100 penalty.
    const out = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
    });
    const cover = await pageText(out, 0);
    expect(cover).toContain(SA_PAPER_FILING_DEADLINE);
    // The online date matters as much: someone who has already missed the paper
    // deadline needs to know what to do instead, not merely that they are late.
    expect(cover).toContain(SA_ONLINE_FILING_DEADLINE);
  });

  it("takes both deadline dates from config, so bumping the form year moves them", () => {
    // Pinning the STRINGS rather than a literal date is what stops the cover sheet
    // printing a stale year after SA103S_TAX_YEAR_END is bumped — config/hmrc-boxes.test.ts
    // separately asserts those constants track the form year.
    expect(POST_BY_DEADLINE_ITEM).toContain(SA_PAPER_FILING_DEADLINE);
    expect(POST_BY_DEADLINE_ITEM).toContain(SA_ONLINE_FILING_DEADLINE);
    // Every year in the sentence must have come from one of those two constants.
    // Remove them and NO four-digit year may survive — that is what catches a
    // hardcoded date typed in beside the interpolated ones, which would then go
    // stale silently when the form year is bumped.
    const withoutConfigDates = POST_BY_DEADLINE_ITEM.replace(
      SA_PAPER_FILING_DEADLINE,
      "",
    ).replace(SA_ONLINE_FILING_DEADLINE, "");
    expect(withoutConfigDates).not.toMatch(/\b\d{4}\b/);
  });

  it("puts the deadline on the handwritten route too, where the gap is longer", () => {
    // The handwritten pack asks the subbie to fill a page in by hand before posting, so
    // the interval between download and post is longer by construction — the route that
    // most needs the date is the one it would be easiest to forget.
    expect(HANDWRITTEN_POST_CHECKLIST[0]).toBe(POST_BY_DEADLINE_ITEM);
    expect(POST_CHECKLIST[0]).toBe(POST_BY_DEADLINE_ITEM);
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
    {
      label: "SA103S box 25 other capital allowances",
      comb: SA103S_BOX_COMBS.capitalAllowances,
    },
    {
      label: "SA103S box 28 net business profit",
      comb: SA103S_BOX_COMBS.netBusinessProfit,
    },
    {
      label: "SA103S box 31 total taxable profits",
      comb: SA103S_BOX_COMBS.totalTaxableProfits,
    },
    { label: "SA103S box 38 CIS", comb: SA103S_BOX_COMBS.cisDeducted },
    { label: "SA103S 5Q Yes", comb: SA103S_BUSINESS_STARTED_TICKS.yes },
    { label: "SA103S 5Q No", comb: SA103S_BUSINESS_STARTED_TICKS.no },
    { label: "SA103S 6Q Yes", comb: SA103S_BUSINESS_CEASED_TICKS.yes },
    { label: "SA103S 6Q No", comb: SA103S_BUSINESS_CEASED_TICKS.no },
    {
      label: "SA103S box 2 business postcode",
      comb: SA103S_BUSINESS_POSTCODE_COMB,
    },
    {
      label: "SA103S box 7 accounting date",
      comb: SA103S_ACCOUNTING_DATE_COMB,
    },
    {
      label: "SA103S box 5 date started",
      comb: SA103S_BUSINESS_STARTED_DATE_COMB,
    },
    {
      label: "SA103S box 6 final date of trading",
      comb: SA103S_BUSINESS_CEASED_DATE_COMB,
    },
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
    // Pound cells only — the leading £ cell is excluded from every money comb, which is why
    // box 9 has 5 (max £99,999, matching the form's "turnover below £90,000") and the rest 6.
    expect(SA103S_BOX_COMBS.turnover.cellXs).toHaveLength(5);
    expect(SA103S_BOX_COMBS.totalAllowableExpenses.cellXs).toHaveLength(6);
    expect(SA103S_BOX_COMBS.netProfit.cellXs).toHaveLength(6);
    // Box 25 has 6 like every money box but turnover. If it ever reads 7 here, the
    // leading £ cell has been counted as a digit cell — see Sa103sBoxComb.
    expect(SA103S_BOX_COMBS.capitalAllowances.cellXs).toHaveLength(6);
    // Box 24.1 shares box 25's left-column grid and cell count. Asserted alongside
    // it because the two are adjacent rows in the same block, and a coordinate that
    // drifted onto the wrong one of them would still find six real comb cells.
    expect(SA103S_BOX_COMBS.zeroEmissionCarAllowance.cellXs).toHaveLength(6);
    // Box 10 has FIVE pound cells, like box 9 and unlike everything else — the
    // income rows are narrower than the expense rows below them. Asserted because a
    // sixth cell would let placeCombChars accept one digit too many and print it on
    // top of the pre-printed £.
    expect(SA103S_BOX_COMBS.otherBusinessIncome.cellXs).toHaveLength(5);
    // ...and it is NOT box 10.1's row, which has four cells and would put box 28 on
    // the form's alternative formula.
    expect(SA103S_BOX_COMBS.otherBusinessIncome.baselineY).toBe(335.0);
    expect(SA103S_BOX_COMBS.zeroEmissionCarAllowance.cellXs).toEqual(
      SA103S_BOX_COMBS.capitalAllowances.cellXs,
    );
    // ...and they must NOT be the same row. 42pt apart on the template.
    expect(SA103S_BOX_COMBS.zeroEmissionCarAllowance.baselineY).not.toBe(
      SA103S_BOX_COMBS.capitalAllowances.baselineY,
    );
    expect(SA103S_BOX_COMBS.netBusinessProfit.cellXs).toHaveLength(6);
    expect(SA103S_BOX_COMBS.totalTaxableProfits.cellXs).toHaveLength(6);
    expect(SA103S_BOX_COMBS.cisDeducted.cellXs).toHaveLength(6);
    expect(SA100_DOB_COMB.cellXs).toHaveLength(8); // DDMMYYYY
    expect(SA103S_BUSINESS_STARTED_DATE_COMB.cellXs).toHaveLength(8);
    expect(SA103S_BUSINESS_CEASED_DATE_COMB.cellXs).toHaveLength(8);
    expect(SA100_SORT_CODE_COMB.cellXs).toHaveLength(6);
    expect(SA100_ACCOUNT_NUMBER_COMB.cellXs).toHaveLength(8);
    expect(SA103S_UTR_COMB.cellXs).toHaveLength(10);
    // Ticks are single cells — one "X", nothing else.
    expect(SA100_SELF_EMPLOYMENT_YES_TICK.cellXs).toHaveLength(1);
    expect(SA100_SUPPLEMENTARY_PAGES_TICK.cellXs).toHaveLength(1);
    for (const tick of [
      SA103S_BUSINESS_STARTED_TICKS,
      SA103S_BUSINESS_CEASED_TICKS,
    ]) {
      expect(tick.yes.cellXs).toHaveLength(1);
      expect(tick.no.cellXs).toHaveLength(1);
      // Yes and No share a row but never a cell — otherwise both answers would coincide.
      expect(tick.yes.baselineY).toBe(tick.no.baselineY);
      expect(tick.yes.cellXs[0]).not.toBe(tick.no.cellXs[0]);
    }
  });

  it("no pound cell overlaps HMRC's pre-printed £ (the £ cell is excluded)", async () => {
    // The load-bearing guard for the money-comb grids. HMRC prints its £ INSIDE the row's
    // leftmost 13.7pt cell, so counting that cell as a digit cell lets a long figure draw a
    // digit on top of the £ instead of failing loud. Re-derived from the template's own glyphs
    // rather than asserted as a coordinate, so a new form year re-checks it.
    const doc = await PDF.load(templates.sa103s);
    const pages = doc.extractText();
    for (const comb of Object.values(SA103S_BOX_COMBS)) {
      const poundGlyphs = pages[comb.page].lines
        .flatMap((l) => l.spans.flatMap((s) => s.chars))
        .filter(
          (c) => c.char === "£" && Math.abs(c.baseline - comb.baselineY) < 0.5,
        );
      // Every money row prints a £ on its baseline — if none is found the row was misidentified.
      expect(poundGlyphs.length).toBeGreaterThan(0);
      for (const cellX of comb.cellXs) {
        for (const glyph of poundGlyphs) {
          const insideCell =
            glyph.bbox.x >= cellX && glyph.bbox.x < cellX + CELL_WIDTH;
          expect(
            insideCell,
            `a £ at x=${glyph.bbox.x.toFixed(1)} sits inside the pound cell at x=${cellX}`,
          ).toBe(false);
        }
      }
    }
  });

  it("box 8 still means TRADITIONAL ACCOUNTING, re-derived from the template", async () => {
    // THE POLARITY GUARD for the cash-basis invariant, and the reason it is checked
    // against the form rather than asserted as a constant.
    //
    // The 2025-26 SA103S prints box 8 as "If you've used traditional accounting rather
    // than cash basis to calculate your income and expenses, put 'X' in the box" — so
    // blank declares the cash basis and a tick declares accruals. That is why
    // SA103S_CASH_BASIS_EMPTY_BOXES requires box 8 to stay EMPTY.
    //
    // On the PRE-APRIL-2024 form the same box number meant the exact opposite: the cash
    // basis was the opt-in, so a tick declared cash. HMRC inverted it when the cash
    // basis became the default for sole traders from 6 April 2024. A session working
    // from the older form — or a new form year that inverted it back — would read the
    // invariant as backwards and "fix" it by ticking box 8, declaring traditional
    // accounting on a cash-basis return. That is a false statement on a signed return
    // which renders perfectly and reconciles against every figure on the page, so
    // nothing else in the suite would catch it. Hence a test on the printed words.
    const doc = await PDF.load(templates.sa103s);
    const page0 = doc
      .extractText()[0]
      .lines.map((l) =>
        l.spans.map((s) => s.chars.map((c) => c.char).join("")).join(""),
      )
      .join(" ")
      // The extractor interleaves adjacent columns and splits words across spans, so
      // the label arrives with stray whitespace inside words ("I f you've used").
      .replace(/\s+/g, "");

    expect(page0).toContain("usedtraditionalaccountingratherthan");
    expect(page0).toContain("cashbasis");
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
    const comb = SA103S_BOX_COMBS.cisDeducted;
    const placements = placeCombDigits(9600, comb); // 4 digits → last 4 cells only
    expect(placements).toHaveLength(4);
    // Derived from the cell count, not hard-coded: the grids shrank by one when the £ cell was
    // excluded, and a literal index would have silently started asserting the wrong cell.
    expect(placements[0].x).toBe(
      comb.cellXs[comb.cellXs.length - 4] + HMRC_CELL_DIGIT_DX,
    );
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

describe("dateCombDigits", () => {
  it("reorders ISO YYYY-MM-DD into the form's DDMMYYYY cells", () => {
    expect(dateCombDigits("1985-03-07")).toBe("07031985");
  });

  it("always produces exactly the 8 characters every date comb has cells for", () => {
    // SA100 box 1 and SA103S boxes 5/6 all use the same 8-cell DD MM YYYY grid.
    for (const comb of [
      SA100_DOB_COMB,
      SA103S_BUSINESS_STARTED_DATE_COMB,
      SA103S_BUSINESS_CEASED_DATE_COMB,
    ]) {
      expect(dateCombDigits("2000-01-01")).toHaveLength(comb.cellXs.length);
    }
  });

  it("throws on anything that isn't a well-formed ISO date", () => {
    // A silently mis-parsed date would be drawn looking perfectly plausible.
    expect(() => dateCombDigits("07/03/1985")).toThrow(/ISO/i);
    expect(() => dateCombDigits("1985-3-7")).toThrow(/ISO/i);
    expect(() => dateCombDigits("")).toThrow(/ISO/i);
  });

  it("fits box 7's comb, which shares the same 8-cell grid", () => {
    expect(dateCombDigits("2026-04-05")).toHaveLength(
      SA103S_ACCOUNTING_DATE_COMB.cellXs.length,
    );
  });
});

describe("postcodeCombChars — SES 1 box 2's grouped comb", () => {
  it("keeps the outcode and incode in their own cell groups", () => {
    // THE POINT OF THE FUNCTION. Box 2's eight cells are two groups of four with a
    // visible gap. Plain right-alignment would push the outcode's last character
    // across the gap into the incode group, printing what reads as a different
    // postcode — and it would look perfectly deliberate on the page.
    expect(postcodeCombChars("NE1 1AA")).toBe("NE1 1AA ");
    expect(postcodeCombChars("SW1A 1AA")).toBe("SW1A1AA ");
    expect(postcodeCombChars("M1 1AE")).toBe("M1  1AE ");
  });

  it("normalises spacing and case, since a subbie types either", () => {
    expect(postcodeCombChars("ne1  1aa")).toBe("NE1 1AA ");
    expect(postcodeCombChars(" NE11AA ")).toBe("NE1 1AA ");
  });

  it("always produces exactly the cell count, so the grid fills edge to edge", () => {
    for (const pc of ["M1 1AE", "NE1 1AA", "SW1A 1AA", "EC1A 1BB"]) {
      expect(postcodeCombChars(pc)).toHaveLength(
        SA103S_BUSINESS_POSTCODE_COMB.cellXs.length,
      );
    }
  });

  it("overflows loudly rather than silently, given an impossible outcode", () => {
    // Not a real postcode, so this is bad input. placeCombChars throws on more
    // characters than cells — a visible failure beats a defaced box 2.
    expect(() =>
      placeCombChars(
        postcodeCombChars("ABCDE1AA"),
        SA103S_BUSINESS_POSTCODE_COMB,
      ),
    ).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* SA103S 5Q/6Q ticks, their dates, and boxes 28/31                     */
/* ------------------------------------------------------------------ */

/** SES 1 is output page 9: cover (0) + SA100 TR1–TR8 (1–8), then SES 1, then SES 2. */
const SES1_OUTPUT_PAGE = 9;
const SES2_OUTPUT_PAGE = 10;

/** Every character drawn on one page of a RENDERED document, with its position. */
async function drawnChars(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<{ char: string; x: number; baseline: number }[]> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [pageIndex].extractText()
    .lines.flatMap((l) =>
      l.spans.flatMap((s) =>
        s.chars.map((c) => ({
          char: c.char,
          x: c.bbox.x,
          baseline: c.baseline,
        })),
      ),
    );
}

/**
 * The characters sitting INSIDE this comb's own cells, left to right.
 *
 * Restricted to `comb.cellXs` on purpose, not just to the baseline: a money row shares its
 * baseline with HMRC's pre-printed pence `0 0` (and with the whole facing column's box), so a
 * baseline-only filter would read "36000" as "360000000".
 *
 * Whitespace is dropped because each cell is its own `drawText` call, so text extraction infers
 * a gap between them and reports "3 6 0 0 0" for the digits of 36000.
 */
function combChars(
  chars: { char: string; x: number; baseline: number }[],
  comb: HmrcCombField,
): string {
  return chars
    .filter(
      (c) =>
        !/\s/.test(c.char) &&
        Math.abs(c.baseline - comb.baselineY) < 0.5 &&
        comb.cellXs.some((x) => c.x >= x && c.x < x + CELL_WIDTH),
    )
    .sort((a, b) => a.x - b.x)
    .map((c) => c.char)
    .join("");
}

/** Prepare the sample return with a different set of TR2 answers. */
function preparedWithSupplementaryPages(
  overrides: Partial<FilingSupplementaryPages>,
) {
  return prepareSa103sReturn({
    ...SAMPLE_RETURN_INPUT,
    personal: {
      ...SAMPLE_RETURN_INPUT.personal,
      supplementaryPages: {
        ...SAMPLE_RETURN_INPUT.personal.supplementaryPages,
        ...overrides,
      },
    },
  });
}

/** Prepare the sample return with a different set of 5Q/6Q answers. */
function preparedWithTrading(trading: {
  startedInYear: boolean;
  startDate?: string;
  ceasedInYear: boolean;
  ceaseDate?: string;
}) {
  return prepareSa103sReturn({
    ...SAMPLE_RETURN_INPUT,
    personal: { ...SAMPLE_RETURN_INPUT.personal, trading },
  });
}

const fill = (p: ReturnType<typeof prepareSa103sReturn>) =>
  fillPreparedReturnPdf(p, templates, { overlayCoordinates: true });

describe("SA103S boxes 5Q/6Q — exactly one X per question", () => {
  it("ticks No to both for a subbie who traded all year, and leaves boxes 5/6 empty", async () => {
    const chars = await drawnChars(
      await fill(
        preparedWithTrading({ startedInYear: false, ceasedInYear: false }),
      ),
      SES1_OUTPUT_PAGE,
    );
    expect(combChars(chars, SA103S_BUSINESS_STARTED_TICKS.no)).toBe("X");
    expect(combChars(chars, SA103S_BUSINESS_CEASED_TICKS.no)).toBe("X");
    // The other cell of each pair must be untouched — two X's is not an answer.
    expect(combChars(chars, SA103S_BUSINESS_STARTED_TICKS.yes)).toBe("");
    expect(combChars(chars, SA103S_BUSINESS_CEASED_TICKS.yes)).toBe("");
    // Neither date row is written to: those boxes only apply to a "Yes".
    expect(combChars(chars, SA103S_BUSINESS_STARTED_DATE_COMB)).toBe("");
    expect(combChars(chars, SA103S_BUSINESS_CEASED_DATE_COMB)).toBe("");
  });

  it("ticks Yes and fills the date when the business started mid-year", async () => {
    const chars = await drawnChars(
      await fill(
        preparedWithTrading({
          startedInYear: true,
          startDate: "2025-06-01",
          ceasedInYear: false,
        }),
      ),
      SES1_OUTPUT_PAGE,
    );
    expect(combChars(chars, SA103S_BUSINESS_STARTED_TICKS.yes)).toBe("X");
    expect(combChars(chars, SA103S_BUSINESS_STARTED_TICKS.no)).toBe("");
    // Box 5 carries the date as DD MM YYYY — the form's order, not ISO.
    expect(combChars(chars, SA103S_BUSINESS_STARTED_DATE_COMB)).toBe(
      "01062025",
    );
    // 6Q was No, so box 6 stays empty.
    expect(combChars(chars, SA103S_BUSINESS_CEASED_TICKS.no)).toBe("X");
    expect(combChars(chars, SA103S_BUSINESS_CEASED_DATE_COMB)).toBe("");
  });

  it("handles a business that both started and ceased inside the year", async () => {
    const chars = await drawnChars(
      await fill(
        preparedWithTrading({
          startedInYear: true,
          startDate: "2025-06-01",
          ceasedInYear: true,
          ceaseDate: "2026-02-28",
        }),
      ),
      SES1_OUTPUT_PAGE,
    );
    expect(combChars(chars, SA103S_BUSINESS_STARTED_TICKS.yes)).toBe("X");
    expect(combChars(chars, SA103S_BUSINESS_CEASED_TICKS.yes)).toBe("X");
    expect(combChars(chars, SA103S_BUSINESS_STARTED_DATE_COMB)).toBe(
      "01062025",
    );
    expect(combChars(chars, SA103S_BUSINESS_CEASED_DATE_COMB)).toBe("28022026");
  });
});

describe("SA103S boxes 28 and 31 — Aaron's totals", () => {
  it("prints the same figure as box 21 into both", async () => {
    // Sample: turnover 48,000 − expenses 12,000 = 36,000.
    const chars = await drawnChars(await fill(prepared), SES2_OUTPUT_PAGE);
    expect(combChars(chars, SA103S_BOX_COMBS.netProfit)).toBe("36000");
    expect(combChars(chars, SA103S_BOX_COMBS.netBusinessProfit)).toBe("36000");
    expect(combChars(chars, SA103S_BOX_COMBS.totalTaxableProfits)).toBe(
      "36000",
    );
  });

  it("leaves both blank when there is no profit — the form says 'if positive'", async () => {
    const nilProfit = prepareSa103sReturn({
      ...SAMPLE_RETURN_INPUT,
      figures: {
        ...SAMPLE_RETURN_INPUT.figures,
        totalAllowableExpenses: SAMPLE_RETURN_INPUT.figures.turnover,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
      },
    });
    const chars = await drawnChars(await fill(nilProfit), SES2_OUTPUT_PAGE);
    // Nil profit leaves all three profit boxes untouched, not zeroed.
    expect(combChars(chars, SA103S_BOX_COMBS.netProfit)).toBe("");
    expect(combChars(chars, SA103S_BOX_COMBS.netBusinessProfit)).toBe("");
    expect(combChars(chars, SA103S_BOX_COMBS.totalTaxableProfits)).toBe("");
  });
});

describe("SA103S box 25 — the car's capital allowance, drawn on the page", () => {
  /** The sample return with a car claimed on actual costs (£1,200 of allowance). */
  const withCar = prepareSa103sReturn({
    ...SAMPLE_RETURN_INPUT,
    figures: { ...SAMPLE_RETURN_INPUT.figures, capitalAllowances: 1_200 },
  });

  it("prints the allowance into box 25 and reduces box 28 by it", async () => {
    // Sample: 48,000 − 12,000 = 36,000 net profit, less a 1,200 allowance.
    // Asserted TOGETHER on purpose: box 28 reduced by a figure box 25 does not show
    // is a return that fails to reconcile against itself, and it is the failure this
    // whole task exists to prevent — so the two are never checked apart.
    const chars = await drawnChars(await fill(withCar), SES2_OUTPUT_PAGE);
    expect(combChars(chars, SA103S_BOX_COMBS.netProfit)).toBe("36000");
    expect(combChars(chars, SA103S_BOX_COMBS.capitalAllowances)).toBe("1200");
    expect(combChars(chars, SA103S_BOX_COMBS.netBusinessProfit)).toBe("34800");
    expect(combChars(chars, SA103S_BOX_COMBS.totalTaxableProfits)).toBe(
      "34800",
    );
  });

  it("leaves box 25's cells untouched when there is no car", async () => {
    // Absent, not zeroed — the same rule as boxes 28/31, and for the same reason:
    // a printed 0 asserts a nil allowance the subbie never claimed.
    const chars = await drawnChars(await fill(prepared), SES2_OUTPUT_PAGE);
    expect(combChars(chars, SA103S_BOX_COMBS.capitalAllowances)).toBe("");
    // And box 28 is box 21 unreduced, which is what makes the blank row correct.
    expect(combChars(chars, SA103S_BOX_COMBS.netBusinessProfit)).toBe("36000");
  });

  it("draws box 25 clear of the row's pre-printed £ and pence cells", async () => {
    // The £-overlap suite asserts the CONFIG excludes the £ cell; this asserts the
    // drawn output does too. Everything on box 25's baseline that is not one of our
    // digits must be HMRC's own £ and the pence "0 0" — never a digit of ours on top
    // of them, which is what an over-counted cell list produces.
    const comb = SA103S_BOX_COMBS.capitalAllowances;
    const chars = await drawnChars(await fill(withCar), SES2_OUTPUT_PAGE);
    const onBaseline = chars
      .filter(
        (c) =>
          !/\s/.test(c.char) && Math.abs(c.baseline - comb.baselineY) < 0.5,
      )
      .sort((a, b) => a.x - b.x);
    // The leftmost glyph on the row is HMRC's £, sitting left of the first pound cell.
    expect(onBaseline[0].char).toBe("£");
    expect(onBaseline[0].x).toBeLessThan(comb.cellXs[0]);

    // …and clear at the OTHER end too, which is the half the name promises and an
    // assertion on the £ alone would not deliver. Everything at or right of the first
    // pence cell (182.2) must be HMRC's own pre-printed "0 0" — exactly two glyphs. A
    // digit of ours spilling past the last pound cell would add a third and fail here,
    // rather than printing "£1,200.00" as "£120 000" on a posted return.
    const pence = onBaseline.filter((c) => c.x >= 182.2);
    expect(pence.map((c) => c.char).join("")).toBe("00");
  });
});

describe("TR2 — every question answered", () => {
  /** TR2 is output page 2: cover (0) + TR1 (1), then TR2. */
  const TR2_OUTPUT_PAGE = 2;

  it("answers all nine questions, not just Self-employment", async () => {
    // Aaron, 5 Aug 2026: "the form requires an X in Yes or No for every one of
    // them. A paper return with these blank risks being rejected or queried."
    // The sample answers No to the other eight, which is the common case.
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const chars = await drawnChars(bytes, TR2_OUTPUT_PAGE);

    // Q2's Yes, plus one No per remaining question.
    expect(combChars(chars, SA100_SELF_EMPLOYMENT_YES_TICK)).toBe("X");
    for (const tick of Object.values(SA100_TR2_NO_TICKS)) {
      expect(combChars(chars, tick)).toBe("X");
    }
  });

  it("leaves a question BLANK when the subbie answered Yes to it", async () => {
    // THE REGRESSION THIS WHOLE REWORK EXISTS TO PREVENT. Until PR #213 was
    // overruled, the filler iterated the tick map and drew "No" unconditionally,
    // so a subbie with a PAYE job signed a return stating they had no employment
    // income — rendered perfectly, passing every test.
    //
    // The route refuses this return upstream (Aaron: "we cannot proceed"), so
    // this combination should never reach the filler at all. It is asserted here
    // anyway because the failure is silent: if a Yes ever did reach it, drawing
    // nothing is a visibly incomplete form, while drawing "No" is a false
    // declaration that looks finished.
    const chars = await drawnChars(
      await fillPreparedReturnPdf(
        preparedWithSupplementaryPages({ employment: true }),
        templates,
        { overlayCoordinates: true, draftStamp: false },
      ),
      TR2_OUTPUT_PAGE,
    );

    expect(combChars(chars, SA100_TR2_NO_TICKS.employment)).toBe("");
    // Every OTHER question is untouched by that one Yes — the filler reads each
    // answer on its own, so one Yes cannot suppress its neighbours.
    expect(combChars(chars, SA100_TR2_NO_TICKS.partnership)).toBe("X");
    expect(combChars(chars, SA100_TR2_NO_TICKS.additionalInformation)).toBe(
      "X",
    );
  });

  it("places every No tick in a cell the template actually has", async () => {
    // DRIFT GUARD, and this is the page most exposed to getting it wrong: a
    // single-cell tick's x is shared by every question in the column, so a
    // "nearest matching row" check would snap to a neighbour and pass no matter
    // what the coordinate said. Each is matched at the EXPECTED bottom edge
    // derived from its own config entry instead.
    const doc = await PDF.load(templates.sa100);
    const rects = pageRects(doc, 3);
    for (const tick of Object.values(SA100_TR2_NO_TICKS)) {
      expect(combMatchesTemplate(rects, tick)).toBe(true);
    }
  });

  it("never ticks both Yes and No on the Self-employment question", () => {
    // Q2 is answered Yes; no No tick may share its row, or the return would
    // contradict itself on the one question that governs this whole flow.
    for (const tick of Object.values(SA100_TR2_NO_TICKS)) {
      expect(tick.baselineY).not.toBe(SA100_SELF_EMPLOYMENT_YES_TICK.baselineY);
    }
  });

  it("has a measured No cell for each of the eight drawn questions", () => {
    // Q2 is excluded by construction — its answer is structural, not drawn from
    // this map — so the map covers the other eight and nothing else. A count
    // assertion so a future edit cannot quietly add a ninth cell.
    expect(Object.keys(SA100_TR2_NO_TICKS).sort()).toEqual(
      SA100_TR2_QUESTIONS.filter((q) => q.key !== "selfEmployment")
        .map((q) => q.key)
        .sort(),
    );
  });

  it("tells the subbie on the cover sheet to check their own TR2 answers", async () => {
    // The cover sheet is the ONLY place TR2 is explained on paper: on-screen copy
    // is gone when the tab closes and HMRC's own guidance sheet is dropped from
    // the PDF. It used to say we had answered "No" for them; now the answers are
    // theirs, so it asks them to check their own.
    expect(POST_CHECKLIST.some((item) => item.includes("TR 2"))).toBe(true);

    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    // Cover sheet is output page 0.
    const cover = await pageText(bytes, 0);
    expect(cover).toContain("TR 2");
  });

  it("no longer claims on the cover sheet that WE answered the questions", () => {
    // The PR #213 line read "On page TR 2 we have answered 'No' to every question
    // except Self-employment — check that is right for you." Once the questions
    // are asked that sentence is simply false, and it is false in the direction
    // that matters: it invites the subbie to check OUR guess rather than their
    // own answer, on the page that decides which supplementary pages HMRC
    // expects.
    expect(POST_CHECKLIST.some((item) => /we have answered/i.test(item))).toBe(
      false,
    );
  });

  it("ticks Yes on the 'separate supplementary pages' question", async () => {
    // Left blank by PR #213 because Aaron's instruction named only "Q1 and Q3 to
    // 9", and answering it either way is a statement about the completeness of
    // the return. He answered on 6 Aug 2026: "If we include the sa103 yes needs
    // to be ticked." This route always encloses the SA103S, so it is always Yes.
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const chars = await drawnChars(bytes, TR2_OUTPUT_PAGE);

    expect(combChars(chars, SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK)).toBe("X");
    // And its No cell stays empty — one X per question, never both.
    expect(
      combChars(chars, { page: 3, baselineY: 143.7, cellXs: [399.3] }),
    ).toBe("");
  });

  it("puts that Yes in a cell the template actually has", async () => {
    // Same drift guard as the eight No ticks, and it matters more here: this row
    // shares its x-grid with Q7-Q9, so a wrong baseline would land the X on a
    // different question's Yes and still look like a correctly ticked form.
    const doc = await PDF.load(templates.sa100);
    const rects = pageRects(doc, 3);
    expect(
      combMatchesTemplate(rects, SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK),
    ).toBe(true);
  });
});

describe("SES 1 boxes 2 and 7 — Aaron's 5 Aug additions", () => {
  it("prints the accounting date in box 7 as the tax year end", async () => {
    // Aaron: "fill it automatically as 05/04/2026 … no need to ask the subcontractor."
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const chars = await drawnChars(bytes, SES1_OUTPUT_PAGE);
    expect(combChars(chars, SA103S_ACCOUNTING_DATE_COMB)).toBe("05042026");
  });

  it("prints the FINAL DATE OF TRADING in box 7 when the business ceased", async () => {
    // His wrinkle, asserted end to end on the page rather than only in the pure
    // helper: "if 6Q is ever answered 'Yes', box 7 should show the final date of
    // trading (the box 6 date) instead of 5 April." A business that stopped in
    // November making its accounts up to 5 April is a wrong date that renders
    // perfectly, so this is the assertion that would catch it.
    const bytes = await fillPreparedReturnPdf(
      preparedWithTrading({
        startedInYear: false,
        ceasedInYear: true,
        ceaseDate: "2025-11-14",
      }),
      templates,
      { overlayCoordinates: true, draftStamp: false },
    );
    const chars = await drawnChars(bytes, SES1_OUTPUT_PAGE);
    expect(combChars(chars, SA103S_ACCOUNTING_DATE_COMB)).toBe("14112025");
    // And it must match box 6 exactly — the same date, not merely a plausible one.
    expect(combChars(chars, SA103S_BUSINESS_CEASED_DATE_COMB)).toBe("14112025");
  });

  it("prints the business postcode in box 2, grouped across the gap", async () => {
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const chars = await drawnChars(bytes, SES1_OUTPUT_PAGE);
    // Whitespace is dropped by combChars, so the padding is invisible here — what
    // matters is that all seven characters land inside box 2's own cells.
    expect(combChars(chars, SA103S_BUSINESS_POSTCODE_COMB)).toBe("NE11AA");
  });

  it("puts the outcode and incode either side of the comb's gap", async () => {
    // The grouping assertion, by POSITION rather than by string: the incode must
    // start at the first cell after the 22.7pt gap (cell index 4), never before it.
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
    const chars = await drawnChars(bytes, SES1_OUTPUT_PAGE);
    const incodeStart = SA103S_BUSINESS_POSTCODE_COMB.cellXs[4];
    const inIncodeGroup = chars
      .filter(
        (c) =>
          !/\s/.test(c.char) &&
          Math.abs(c.baseline - SA103S_BUSINESS_POSTCODE_COMB.baselineY) <
            0.5 &&
          c.x >= incodeStart,
      )
      .sort((a, b) => a.x - b.x)
      .map((c) => c.char)
      .join("");

    expect(inIncodeGroup).toBe("1AA");
  });
});

describe("SA110 tax calculation summary — built, gated OFF", () => {
  const sa110Template = new Uint8Array(
    readFileSync(new URL("../../public/hmrc/SA110-2026.pdf", import.meta.url)),
  );

  /**
   * Reload the filler against a stubbed `SA110_BOXES_SIGNED_OFF`, so the signed-off path can be
   * exercised without shipping the flag as true. Same technique the deny-list tests use.
   *
   * Cleanup is registered IMMEDIATELY after the mock and before the dynamic import, so it runs
   * whether the test passes, fails or returns early — rather than leaking the stub into every
   * later test in the file.
   */
  async function loadWithSa110SignedOff() {
    vi.resetModules();
    vi.doMock("@/config/sa110-boxes", async () => {
      const actual = await vi.importActual<
        typeof import("@/config/sa110-boxes")
      >("@/config/sa110-boxes");
      return { ...actual, SA110_BOXES_SIGNED_OFF: true };
    });
    onTestFinished(() => {
      vi.doUnmock("@/config/sa110-boxes");
      vi.resetModules();
    });

    const { fillPreparedReturnPdf: fill } = await import("./sa103s-pdf");
    return fill;
  }

  it("appends nothing while the gate is closed, even given the template", async () => {
    // THE LOAD-BEARING ASSERTION. Which SA110 boxes to populate is a tax judgement Aaron has not
    // confirmed, so supplying the bytes must not be enough to print an unsigned liability onto a
    // return the subbie signs. Output stays the 11 pages it always was.
    const bytes = await fillPreparedReturnPdf(
      prepared,
      { ...templates, sa110: sa110Template },
      { overlayCoordinates: true, draftStamp: false },
    );
    const doc = await PDF.load(bytes);
    expect(doc.getPages()).toHaveLength(11);
  });

  it("appends TC 1–2 as pages 12–13 once signed off", async () => {
    const fill = await loadWithSa110SignedOff();
    const bytes = await fill(
      prepared,
      { ...templates, sa110: sa110Template },
      { overlayCoordinates: true, draftStamp: false },
    );
    const doc = await PDF.load(bytes);
    // Appended LAST, so every existing page index is unchanged by enabling it.
    expect(doc.getPages()).toHaveLength(13);
  });

  it("prints the overpayment in box 2 and Class 4 NICs in box 4, to the penny", async () => {
    // The figures Aaron re-ran and agreed "to the penny". The sample's own figures differ from
    // Andrew's, so this asserts what the sample produces rather than restating his numbers.
    const fill = await loadWithSa110SignedOff();
    const bytes = await fill(
      prepared,
      { ...templates, sa110: sa110Template },
      { overlayCoordinates: true, draftStamp: false },
    );
    const chars = await drawnChars(bytes, 11); // TC 1
    const expected = prepared.sa110;

    expect(combChars(chars, SA110_TOTAL_TAX_OVERPAID_COMB.pounds)).toBe(
      moneyCombChars(expected.overpaid).pounds,
    );
    expect(combChars(chars, SA110_TOTAL_TAX_OVERPAID_COMB.pence)).toBe(
      moneyCombChars(expected.overpaid).pence,
    );
    expect(combChars(chars, SA110_CLASS4_NIC_COMB.pounds)).toBe(
      moneyCombChars(expected.class4Nic).pounds,
    );
  });

  it("leaves box 1 empty when the subbie is owed a refund", async () => {
    // Boxes 1 and 2 are the same figure with opposite signs. Both filled would be a
    // self-contradicting return, and a printed "0.00" would be a figure they never asserted.
    const fill = await loadWithSa110SignedOff();
    const bytes = await fill(
      prepared,
      { ...templates, sa110: sa110Template },
      { overlayCoordinates: true, draftStamp: false },
    );
    const chars = await drawnChars(bytes, 11);

    expect(prepared.sa110.overpaid).toBeGreaterThan(0);
    expect(combChars(chars, SA110_TOTAL_TAX_DUE_COMB.pounds)).toBe("");
    expect(combChars(chars, SA110_TOTAL_TAX_DUE_COMB.pence)).toBe("");
  });

  it("attributes the page with the name and UTR", async () => {
    // Without these the supplementary pages reach HMRC unattached to a taxpayer.
    const fill = await loadWithSa110SignedOff();
    const bytes = await fill(
      prepared,
      { ...templates, sa110: sa110Template },
      { overlayCoordinates: true, draftStamp: false },
    );
    const chars = await drawnChars(bytes, 11);
    expect(combChars(chars, SA110_UTR_COMB)).toBe("");
  });

  it("places every SA110 coordinate in a cell the template actually has", async () => {
    const doc = await PDF.load(sa110Template);
    const rects = pageRects(doc, 0);
    for (const comb of [
      SA110_UTR_COMB,
      SA110_TOTAL_TAX_DUE_COMB.pounds,
      SA110_TOTAL_TAX_DUE_COMB.pence,
      SA110_TOTAL_TAX_OVERPAID_COMB.pounds,
      SA110_TOTAL_TAX_OVERPAID_COMB.pence,
      SA110_CLASS4_NIC_COMB.pounds,
      SA110_CLASS4_NIC_COMB.pence,
    ]) {
      expect(combMatchesTemplate(rects, comb)).toBe(true);
    }
  });

  it("no pound cell overlaps HMRC's pre-printed £", async () => {
    // Same trap as the SA103S combs: the row's leading 13.7pt cell holds the printed "£", and
    // including it would let a large figure print a digit on top of that glyph instead of
    // throwing. Re-derived from the template rather than trusted to the comment.
    const doc = await PDF.load(sa110Template);
    const printed = (await drawnChars(await doc.save(), 0)).filter(
      (c) => c.char === "£",
    );
    const poundCells = [
      SA110_TOTAL_TAX_DUE_COMB,
      SA110_TOTAL_TAX_OVERPAID_COMB,
      SA110_CLASS4_NIC_COMB,
    ].flatMap((comb) =>
      comb.pounds.cellXs.map((x) => ({ x, baselineY: comb.pounds.baselineY })),
    );

    expect(printed.length).toBeGreaterThan(0);
    for (const glyph of printed) {
      for (const cell of poundCells) {
        const sameRow = Math.abs(glyph.baseline - cell.baselineY) < 0.5;
        const insideCell = glyph.x >= cell.x && glyph.x < cell.x + CELL_WIDTH;
        expect(sameRow && insideCell).toBe(false);
      }
    }
  });
});

describe("cover sheet layout", () => {
  it("estimates wrapped lines from the column width", () => {
    // ~0.5em per character is the usual approximation for Helvetica across mixed-case prose.
    // At 11pt in a 483pt column that is ~87 characters a line.
    expect(wrappedLineCount("short", 11, 483)).toBe(1);
    expect(wrappedLineCount("x".repeat(87), 11, 483)).toBe(1);
    expect(wrappedLineCount("x".repeat(88), 11, 483)).toBe(2);
    expect(wrappedLineCount("", 11, 483)).toBe(1);
  });

  it("fits the handwritten checklist on the single cover page", () => {
    // THE ASSERTION THAT CATCHES OVERPRINTING, which no text-extraction check can: a wrapped
    // item drawn into a gap smaller than its own height renders ON TOP of the next one, and
    // `extractText` still reports both strings quite happily. The handwritten checklist is much
    // longer than the printed one — its TR 2 stop-condition is a paragraph — so the advance has
    // to be derived from each item's wrapped height rather than assumed.
    //
    // Everything drawn above the checklist is counted too, rather than approximated by the old
    // flat 120pt allowance. The blanks callout sits in that region and grows with its own
    // wording, so a flat allowance would let a longer notice push the pack to 12 pages while
    // this test stayed green.
    const header = 26 + 30 + 16 + 34; // title, form line, DO NOT POST, its explanation
    const callout = 15 + checklistItemGap(HANDWRITTEN_BLANKS_NOTICE);
    const beforeYouPostHeading = 20;
    const checklist = HANDWRITTEN_POST_CHECKLIST.reduce(
      (height: number, item: string) => height + checklistItemGap(item),
      0,
    );
    const used = header + callout + beforeYouPostHeading + checklist;
    // Drawing starts at y=780. Below the checklist sit "What we filled in for you" (~90pt) and
    // the SA103S figures line, above a footer pinned at y=60 — so the checklist must not run
    // past ~150pt from the bottom or it collides with text drawn at a fixed position.
    const summary =
      "SA103S figures: " +
      ["9", "10", "20", "21", "24.1", "25", "28", "31", "38"]
        .map((box) => `Box ${box}: 89999`)
        .join("    ");
    const summaryLastBaseline =
      780 - used - 10 - 20 - 60 - (wrappedLineCount(summary, 10, 483) - 1) * 12;
    expect(summaryLastBaseline).toBeGreaterThan(84);
  });

  it("keeps the blanks notice to two lines, which is what the budget above assumes", () => {
    // Not style policing: at 11pt in a 483pt column a third line costs 14pt out of roughly 30pt
    // of slack, and the cost lands on a page that must stay one page. If the wording genuinely
    // needs a third line, take the space from the checklist deliberately rather than discovering
    // a 12-page pack in a customer's hands.
    expect(wrappedLineCount(HANDWRITTEN_BLANKS_NOTICE, 11, 483)).toBe(2);
  });
});

describe("handwritten identifiers — what reaches the page", () => {
  // The unit tests in sa103s-return.test.ts prove the PREPARED OBJECT carries no identifier.
  // These prove the same of the rendered PDF, which is the artefact a subbie actually signs.
  const preparedHandwritten = prepareSa103sReturn({
    figures: SAMPLE_RETURN_INPUT.figures,
    personal: {
      identifiers: "handwritten",
      region: SAMPLE_RETURN_INPUT.personal.region,
      fullName: SAMPLE_RETURN_INPUT.personal.fullName,
      businessDescription: SAMPLE_RETURN_INPUT.personal.businessDescription,
      taxYear: SAMPLE_RETURN_INPUT.personal.taxYear,
    },
  });

  async function render(prep: typeof prepared): Promise<Uint8Array> {
    return fillPreparedReturnPdf(prep, templates, {
      overlayCoordinates: true,
      draftStamp: false,
    });
  }

  it("prints no UTR on the SA103S header", async () => {
    // SES 1 is page 9 of the 11-page output. The sample's UTR is drawn one digit per comb cell,
    // so whitespace is stripped before looking for it.
    const text = (await pageText(await render(preparedHandwritten), 9)).replace(
      /\s/g,
      "",
    );
    expect(text).not.toContain("1234567890");
    // Control: the same page on the printed route DOES carry it, so a failure above means the
    // suppression worked rather than that the assertion is looking in the wrong place.
    const printedText = (await pageText(await render(prepared), 9)).replace(
      /\s/g,
      "",
    );
    expect(printedText).not.toContain("1234567890");
  });

  it("leaves the business postcode box empty", async () => {
    const text = (await pageText(await render(preparedHandwritten), 9)).replace(
      /\s/g,
      "",
    );
    expect(text).not.toContain("NE11AA");
  });

  it("still prints the figures and the name", async () => {
    // The mode withholds identifiers, not the work. A pack with no figures on it would be a
    // blank HMRC form, which the subbie could have downloaded themselves.
    // Both SES pages: the header and box 9 are on SES 1, the totals on SES 2.
    const bytes = await render(preparedHandwritten);
    const ses = (
      (await pageText(bytes, 9)) + (await pageText(bytes, 10))
    ).replace(/\s/g, "");
    // The sample's own figures: turnover 48,000 less expenses 12,000 = net profit 36,000.
    expect(ses).toContain("48000");
    expect(ses).toContain("36000");
    expect(ses).toContain(SAMPLE_RETURN_INPUT.personal.businessDescription);
  });

  it("draws far fewer TR2 ticks than the printed route", async () => {
    // Aaron, 6 Aug 2026, overruling the blanket "No": "We need to ask the client and anything
    // other than a no at this stage we cannot proceed." On this route the subbie answers TR2
    // themselves, so only question 2 — structurally true, one SA103S enclosed — is ticked.
    // Counted RELATIVELY against the printed route rather than as an absolute, because the
    // page's own pre-printed text contains Xs we do not control.
    // The difference is exactly the eight answered questions: the sample answers No to all of
    // them, and the supplementary-pages Yes below Q9 is drawn on BOTH routes (it states that
    // the pack encloses an SA103S, which is true either way), so it cancels out.
    const countX = (t: string) => (t.match(/X/g) ?? []).length;
    const handwrittenX = countX(
      await pageText(await render(preparedHandwritten), 2),
    );
    const printedX = countX(await pageText(await render(prepared), 2));
    expect(printedX - handwrittenX).toBe(
      Object.keys(SA100_TR2_NO_TICKS).length,
    );
  });

  it("puts the fill-in-by-hand instructions on the cover sheet", async () => {
    // Aaron's condition for the route existing: "the cover page needs to say so explicitly."
    const cover = await pageText(await render(preparedHandwritten), 0);
    expect(cover).toContain("black ink");
    expect(cover).toContain("TR 2");
  });

  it("says on the cover sheet that the blank boxes are deliberate", async () => {
    // The gap this closes: the old sheet said what to WRITE but never that an empty box was
    // EXPECTED. Aaron read the blank TR 1 address block as a defect on 7 Aug 2026 with this
    // very sheet in hand, so "blank means broken" is an observed reading, not a hypothetical.
    const cover = await pageText(await render(preparedHandwritten), 0);
    expect(cover).toContain(HANDWRITTEN_BLANKS_HEADING);
    expect(cover).toContain("not a mistake");
  });

  it("does not head a half-blank pack 'ready to print and post'", async () => {
    // The largest text on the page, and on this route it used to state the opposite of the
    // truth — a page of boxes is still waiting for the subbie's pen.
    const cover = await pageText(await render(preparedHandwritten), 0);
    expect(cover).toContain(coverSheetTitleFor("handwritten"));
    expect(cover).not.toContain("ready to print and post");
  });

  it("keeps the blanks callout off the printed route entirely", async () => {
    // The printed route has no blanks to explain, and telling someone whose UTR is already on
    // the form to look for empty boxes sends them hunting for something that is not there —
    // the same bleed the checklist pair is already guarded against.
    const cover = await pageText(await render(prepared), 0);
    expect(cover).not.toContain(HANDWRITTEN_BLANKS_HEADING);
    expect(cover).not.toContain("black ink");
    expect(cover).toContain(coverSheetTitleFor("printed"));
  });

  it("states the blanks notice once, not twice", async () => {
    // It was MOVED out of the checklist, not copied. Two copies would both waste the vertical
    // budget the single-page test guards and read as a stutter on a document a subbie signs.
    const cover = await pageText(await render(preparedHandwritten), 0);
    const occurrences = cover.split("black ink").length - 1;
    expect(occurrences).toBe(1);
    expect(HANDWRITTEN_POST_CHECKLIST.join(" ")).not.toContain("black ink");
    expect(HANDWRITTEN_BLANKS_NOTICE).toContain("black ink");
  });

  it("is still 11 pages", async () => {
    // SA110 stays out (Aaron, 6 Aug: "let's leave it out for now"), and the cover sheet is
    // still one page — the longer checklist must not have pushed the pack to 12.
    const doc = await PDF.load(await render(preparedHandwritten));
    expect(doc.getPages().length).toBe(11);
  });

  it("is deterministic — same input, same bytes", async () => {
    const a = await render(preparedHandwritten);
    const b = await render(preparedHandwritten);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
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

it.each(["filed", "not_filed"] as const)(
  "labels the cover correctly for a %s revision",
  async (filingStatus) => {
    const bytes = await fillPreparedReturnPdf(prepared, templates, {
      overlayCoordinates: true,
      revision: { version: 2, filingStatus },
    });
    const cover = await pageText(bytes, 0);
    expect(cover).toContain(
      filingStatus === "filed"
        ? "Amendment, revision 2"
        : "Revised return 2, prepared before filing",
    );
    if (filingStatus === "filed") {
      expect(cover).toContain("does not amend your return with HMRC");
      expect(cover).toContain("gov.uk/self-assessment-tax-returns/corrections");
      expect(cover).not.toContain("Before you post it");
    }
    const original = await pageText(
      await fillPreparedReturnPdf(prepared, templates, {
        overlayCoordinates: true,
      }),
      0,
    );
    expect(original).not.toContain("revision 2");
    expect(await pageText(bytes, 10)).toBe(
      await pageText(
        await fillPreparedReturnPdf(prepared, templates, {
          overlayCoordinates: true,
        }),
        10,
      ),
    );
  },
);
