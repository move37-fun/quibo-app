// HARD BOUNDARY — Aaron-owned tax-correctness artifact (PDF form PLACEMENT).
// This file says WHERE each figure is written onto the official HMRC PDFs. A figure in the
// wrong box/field is a wrong return, so the placement is regulated content — exactly like
// the box mapping in config/hmrc-boxes.ts. The SA103S coordinate overlay therefore stays
// behind SA103S_PDF_LAYOUT_SIGNED_OFF (below) until Aaron signs it off, mirroring the
// HMRC_BOXES_SIGNED_OFF / RATES_SIGNED_OFF gate. This file does NOT compute any figure —
// values come only from computeSa103sBoxes (config/hmrc-boxes.ts); it just positions them.

import type { Sa103sBoxKey } from "@/config/hmrc-boxes";

/**
 * The HMRC form YEAR these templates + coordinates are valid for. Box positions can shift
 * between form years, so the layout is version-tied the way DECLARATION_VERSION ties the
 * declaration copy and SA103S_FORM_VERSION ties the box map. Bump when a new form year is
 * committed to public/hmrc/ and re-verified.
 */
export const SA_PDF_TEMPLATE_VERSION = "2025-26";

/**
 * ASSETS paths of the committed official templates (served from public/hmrc via the
 * Cloudflare ASSETS binding; see public/hmrc/README.md). Read at request time — never
 * inlined into the Worker bundle.
 */
export const SA100_TEMPLATE_PATH = "/hmrc/SA100-2026.pdf";
export const SA103S_TEMPLATE_PATH = "/hmrc/SA103S-2026.pdf";

/**
 * SA100 AcroForm text-field names → the personal-detail values we fill. These are HMRC's
 * OWN interactive field names, read straight off the official SA100-2026 PDF (it exposes
 * exactly `Name`, `UTR`, `NINO`, `Ref`). Writing a value into a field by its own name is
 * not a placement judgement — the field already exists and is labelled by HMRC — so this
 * part is NOT gated.
 *
 * `Name` is the *Issue address* block, not a one-line name field: its widget rect is
 * [305.75, 626.61, 495.51, 712.88] — 190pt wide × 86pt tall, sitting directly under the
 * form's printed "Issue address" label — and its field flags are 4096, i.e. MULTILINE. So
 * the taxpayer's name AND address both belong in it, one per line, which is how HMRC issues
 * the form. That also means SA100 box 2 ("Your name and address — if it is different from
 * what is on the front of this form") correctly stays BLANK: we put the correct details on
 * the front, so there is nothing to correct underneath.
 */
export interface Sa100FieldNames {
  fullName: string;
  utr: string;
  nino: string;
}
export const SA100_FIELD_NAMES: Sa100FieldNames = {
  fullName: "Name",
  utr: "UTR",
  nino: "NINO",
};

/**
 * First page of the actual return inside SA100-2026.pdf.
 *
 * The gov.uk download is 10 pages, but pages 0 and 1 are NOT part of the return: page 0 is
 * the "Important information to include on your tax return before sending it to us."
 * guidance sheet and page 1 is its blank back. The return proper starts at page 2
 * ("Tax Return 2026 … Page TR 1") and runs to page 9 (TR 8). HMRC does not want that
 * guidance sheet posted back, so it is dropped from the generated PDF.
 *
 * IMPORTANT: every SA100 coordinate in this file is expressed in ORIGINAL template page
 * indices (TR1 = 2, TR2 = 3, TR6 = 7, TR8 = 9). The filler therefore draws first and trims
 * afterwards — do not renumber these to post-trim indices.
 */
export const SA100_RETURN_FIRST_PAGE = 2;

/**
 * Per-box COMB geometry for one SA103S money field. HMRC money boxes are per-digit comb
 * boxes: a `£`, then N individual whole-pound cells, then a `•` and two PRE-PRINTED pence
 * cells. We only fill the whole-pound cells (right-aligned), one digit per cell — never the
 * £ or pence. `cellXs` is the left-edge x of each pound cell, left→right, so different boxes
 * can have different cell counts (measured per box — box 9 has 6, boxes 20/21/38 have 7).
 */
export interface Sa103sBoxComb {
  /** 0-based page index within the SA103S PDF (0 = page SES 1, 1 = page SES 2). */
  page: number;
  /**
   * Text baseline for the digits, in points from the page bottom (PDF origin bottom-left,
   * matching LibPDF `drawText`). This is the field's OWN pre-printed `£` baseline, measured
   * per box from the template, so the drawn digits sit on the same baseline as the printed
   * `£` / `• 0 0` glyphs. Baselines differ per box — do not assume one shared value.
   */
  baselineY: number;
  /** Left-edge x (points) of each whole-pound cell, left→right. Length = pound-cell count. */
  cellXs: number[];
}

/** X offset (points) from a cell's left edge to where its character is drawn (centres it). */
export const HMRC_CELL_DIGIT_DX = 3.4;
/** Font size (points) for overlaid comb characters — sized to sit inside one cell. */
export const HMRC_CELL_DIGIT_SIZE = 11;

/**
 * Offset (points) from a comb cell's BOTTOM edge up to the text baseline used inside it.
 *
 * HMRC draws one comb grid across both forms — every cell on SA100-2026 and SA103S-2026
 * measures 13.7pt wide × 16.5pt tall on a 15.6pt pitch — and a cell's printed `£` baseline
 * sits a fixed 4.4pt above the cell's bottom edge. That relationship is exact for all four
 * money boxes whose baselines were originally measured by hand:
 *
 *   box 9  cell bottom 318.1 + 4.4 = 322.5 = baselineY   ✓
 *   box 20 cell bottom  37.3 + 4.4 =  41.7 = baselineY   ✓
 *   box 21 cell bottom 743.8 + 4.4 = 748.2 = baselineY   ✓
 *   box 38 cell bottom  73.7 + 4.4 =  78.1 = baselineY   ✓
 *
 * So every `baselineY` in this file is derivable from the template's own vector cell
 * rectangle rather than guessed, and the tests re-derive it from the template to prove it.
 * That is what makes the non-money placements below (which have no printed `£` to sit on)
 * verifiable in CI instead of eyeballed.
 */
export const HMRC_CELL_BASELINE_DY = 4.4;

/**
 * A comb of single-character cells on either official form — money digits, a date's
 * DD MM YYYY, a sort code, an account number. `cellXs` is the left-edge x of each cell,
 * left→right; `baselineY` is the shared text baseline (points from the page bottom, PDF
 * origin bottom-left, matching LibPDF `drawText`).
 */
export interface HmrcCombField {
  /** 0-based page index within that form's ORIGINAL template. */
  page: number;
  baselineY: number;
  cellXs: number[];
}

/**
 * A free-text overlay onto a flat (non-comb) region of a form: one or more lines drawn from
 * an absolute left edge and baseline. Used where HMRC prints a plain ruled box rather than
 * per-character cells.
 */
export interface HmrcTextField {
  /** 0-based page index within that form's ORIGINAL template. */
  page: number;
  /** Left edge (points) for the text. */
  x: number;
  /** Baseline of the FIRST line (points from the page bottom). */
  baselineY: number;
  /** Distance between successive baselines when more than one line is drawn. */
  lineHeight?: number;
  /** Wrap width (points); omitted where the value is always short. */
  maxWidth?: number;
  /** Font size (points); defaults to HMRC_CELL_DIGIT_SIZE at the call site. */
  size?: number;
}

/**
 * DRAFT comb geometry for the four SA103S figures — UNSIGNED, do NOT treat as final.
 * SA103S-2026 is a FLAT PDF (no interactive fields), so each figure is drawn per-digit onto
 * the page's printed comb cells. Keyed by Sa103sBoxKey so it stays aligned with
 * SA103S_BOX_MAP (config/hmrc-boxes.ts), which links each key to its box number (9/20/21/38).
 *
 * Geometry was MEASURED from the official template (public/hmrc/SA103S-2026.pdf): the cell
 * x-grid is the form's own vector cell rectangles read out of the page content stream, and each
 * `baselineY` is that row's cell bottom plus HMRC_CELL_BASELINE_DY — which reproduces the
 * pre-printed `£` baseline exactly, so drawn digits share the printed baseline.
 *
 * Values are the measured decimals, NOT rounded to whole points: the earlier integer x-grid
 * sat up to 1pt off the true cell edges (worst on box 20), which pushed digits off centre.
 * Box 9 has 6 pound cells; boxes 20/21/38 have 7 — do not assume they match, and neither the
 * baselines nor the two pages' x-grids are shared.
 */
export const SA103S_BOX_COMBS: Record<Sa103sBoxKey, Sa103sBoxComb> = {
  // box 9 — turnover (SES 1, left column): 6 pound cells; measured cell bottom 318.1.
  turnover: {
    page: 0,
    baselineY: 322.5,
    cellXs: [65.9, 81.5, 97.1, 112.7, 128.3, 143.9],
  },
  // box 20 — total allowable expenses (SES 1, right column, foot): 7 pound cells, bottom 37.3.
  // NB this column's x-grid is ~0.5pt left of box 38's on SES 2 — measured per box, not shared.
  totalAllowableExpenses: {
    page: 0,
    baselineY: 41.7,
    cellXs: [324.3, 339.8, 355.4, 371, 386.6, 402.2, 417.8],
  },
  // box 21 — net profit (SES 2, left column, head): 7 pound cells; measured cell bottom 743.8.
  netProfit: {
    page: 1,
    baselineY: 748.2,
    cellXs: [65.9, 81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 38 — CIS deducted (SES 2, right column, foot): 7 pound cells; measured bottom 73.7.
  cisDeducted: {
    page: 1,
    baselineY: 78.1,
    cellXs: [324.8, 340.4, 356, 371.6, 387.2, 402.8, 418.4],
  },
};

/**
 * DRAFT placements for the SA100 fields HMRC leaves flat (no AcroForm field of their own).
 * Same regulated status as SA103S_BOX_COMBS — a value in the wrong box is a wrong return —
 * so these are gated by SA103S_PDF_LAYOUT_SIGNED_OFF too.
 *
 * Provenance: every x/cell grid below is the template's OWN vector cell rectangle, read out
 * of the page content stream; every `baselineY` is that rectangle's bottom edge plus
 * HMRC_CELL_BASELINE_DY (see the proof above). Page indices are ORIGINAL template indices
 * (TR1 = 2, TR2 = 3, TR6 = 7, TR8 = 9) — see SA100_RETURN_FIRST_PAGE.
 *
 * TODO(aaron): confirm each value lands in the right box, then flip
 * SA103S_PDF_LAYOUT_SIGNED_OFF.
 */

/** Box 1 — date of birth, TR1. Eight cells as DD MM YYYY (note the group gaps in the x-grid,
 * which is why this is a measured list and not a pitch × count). Measured cell bottom 135.2. */
export const SA100_DOB_COMB: HmrcCombField = {
  page: 2,
  baselineY: 139.6,
  cellXs: [65.9, 81.5, 104.2, 119.8, 142.5, 158.1, 173.7, 189.3],
};

/**
 * "HM Revenue and Customs office address", TR1 left column. HMRC prints this block EMPTY on
 * the gov.uk download (there is no ruled box and no field — the content stream has no
 * rectangle in the region), so the address is drawn as plain lines under the printed label,
 * whose own baseline is 668.0. The free space runs down to the "Telephone Reference" label
 * at 536.1, so four 12pt lines from 652 sit comfortably inside it.
 */
export const SA100_HMRC_OFFICE_ADDRESS_FIELD: HmrcTextField = {
  page: 2,
  x: 42.8,
  baselineY: 652,
  lineHeight: 12,
  maxWidth: 240,
};

/**
 * Where a paper Self Assessment return is posted. Printed into the "HM Revenue and Customs
 * office address" block above so the subbie can see where it goes.
 *
 * TODO(aaron): CONFIRM OR REMOVE — this value is the one thing in this file that Aaron's own
 * test return ("Test pdf of tax return", 31 Jul 2026) does NOT corroborate: his TaxCalc output
 * leaves that block empty. His checklist asked for it to be filled, so it is filled here with
 * the standard Self Assessment postal address, but the wording is OUR choice, not his. Every
 * other placement in this file matches his return field for field.
 */
export const HMRC_OFFICE_ADDRESS: readonly string[] = [
  "Self Assessment",
  "HM Revenue and Customs",
  "BX9 1AS",
  "United Kingdom",
];

/**
 * TR2 question 2 ("Self-employment"). Each question on TR2 is answered on a shared cell grid
 * — `Yes □  No □  Number □` — whose cells sit at x 89.4 / 140.4 / 210.7 for every question;
 * only the row's y differs. Question 2's row was identified by its position between question
 * 2's number badge (y 597.5) and question 3's (y 441.4); measured cell bottom 461.9.
 *
 * We tick YES (this flow exists only for self-employed subcontractors filing an SA103S) and
 * put 1 in Number, because exactly one SA103S is enclosed — the form asks you to "say how
 * many businesses you had in the 'Number' box". The NO cell is deliberately never touched.
 */
export const SA100_SELF_EMPLOYMENT_YES_TICK: HmrcCombField = {
  page: 3,
  baselineY: 466.3,
  cellXs: [89.4],
};
export const SA100_SELF_EMPLOYMENT_COUNT_CELL: HmrcCombField = {
  page: 3,
  baselineY: 466.3,
  cellXs: [210.7],
};

/**
 * TR8 box 21 — "If you're enclosing separate supplementary pages, put 'X' in the box".
 * Always ticked: this flow always encloses the SA103S (`PreparedSa100.sa103sEnclosed` is
 * typed `true`). Single cell at x 65.9; measured cell bottom 618.2.
 *
 * Box 20 (provisional figures) and the box 22 signature/date are deliberately NOT filled —
 * the subbie signs and dates the return themselves, which is the software-not-agent line.
 */
export const SA100_SUPPLEMENTARY_PAGES_TICK: HmrcCombField = {
  page: 9,
  baselineY: 622.6,
  cellXs: [65.9],
};

/**
 * TR6 repayment boxes 4–7 — where a refund is paid. OPTIONAL end to end: when the subbie
 * gives no bank details these stay blank and HMRC repays another way, so nothing here may
 * assume a value exists. Boxes 8–14 (building-society reference, nominee) are not filled.
 *
 * Sort code is 6 cells in three pairs — the gaps in the x-grid line up with the form's
 * printed "— —" separators at x 99.1 — and the account number is a flat 8. Both are filled
 * as fixed-width strings so a leading zero can never be dropped.
 */
export const SA100_BANK_NAME_FIELD: HmrcTextField = {
  page: 7,
  x: 65.9,
  baselineY: 319.4,
  maxWidth: 216.4,
};
export const SA100_ACCOUNT_HOLDER_FIELD: HmrcTextField = {
  page: 7,
  x: 65.9,
  baselineY: 274.4,
  maxWidth: 216.4,
};
export const SA100_SORT_CODE_COMB: HmrcCombField = {
  page: 7,
  baselineY: 212.7,
  cellXs: [65.9, 81.5, 112.7, 128.3, 159.5, 175.1],
};
export const SA100_ACCOUNT_NUMBER_COMB: HmrcCombField = {
  page: 7,
  baselineY: 167.9,
  cellXs: [65.9, 81.5, 97.1, 112.7, 128.3, 143.9, 159.5, 175.1],
};

/**
 * SA103S page-1 header block — "Your name", "Your Unique Taxpayer Reference (UTR)" and
 * box 1 "Description of business". SA103S is a FLAT PDF (zero AcroForm fields), so even the
 * identity block is a coordinate overlay. Without these the supplementary pages arrive at
 * HMRC unattributed, which is what Aaron flagged.
 *
 * Name/UTR share a baseline (both boxes bottom out at 688.7). The name and description boxes
 * are two rows tall (33.5pt); their single-line values go on the UPPER row.
 */
export const SA103S_NAME_FIELD: HmrcTextField = {
  page: 0,
  x: 65.9,
  baselineY: 693.1,
  maxWidth: 216.4,
};
export const SA103S_UTR_COMB: HmrcCombField = {
  page: 0,
  baselineY: 693.1,
  cellXs: [324.8, 340.4, 356, 371.6, 387.2, 409.9, 425.4, 441, 456.6, 472.2],
};
export const SA103S_DESCRIPTION_FIELD: HmrcTextField = {
  page: 0,
  x: 65.9,
  baselineY: 624.4,
  maxWidth: 216.4,
};

/**
 * Sign-off gate for every coordinate overlay in this file — the SA103S figures and header, and
 * the flat SA100 fields (date of birth, office address, the box 2 / box 21 ticks, the
 * repayment boxes). Mirrors HMRC_BOXES_SIGNED_OFF / RATES_SIGNED_OFF.
 *
 * While `false`:
 *  - the CUSTOMER-facing PDF (POST /api/prepared-return?format=pdf) draws NO overlay. The
 *    subbie receives the official forms with only HMRC's own named AcroForm fields filled and
 *    completes the rest by hand, so no UNVERIFIED placement is ever presented as final.
 *  - the staging PREVIEW (app/api/file-help/preview?format=pdf, sample data, no PII) DOES
 *    render the overlay with a "DRAFT — layout pending sign-off" stamp, because that preview
 *    is exactly the tool Aaron uses to sign the coordinates off.
 *
 * NOW `true` (Gabriel, 3 Aug 2026): the overlay ships to customers. Every coordinate in this
 * file is re-derived from the templates' own vector cell rectangles by
 * lib/filing/sa103s-pdf.test.ts, so a typo or a new-form-year template swap fails CI rather
 * than mis-placing a figure — that machine check is what this gate now rests on, alongside
 * Aaron's test return. Flipping it back to `false` is the safe response to any doubt.
 */
export const SA103S_PDF_LAYOUT_SIGNED_OFF = true;
