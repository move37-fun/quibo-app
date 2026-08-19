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
 * SA110 "Tax calculation summary" (TC 1–2). OPTIONAL supplementary pages — appended only when
 * SA110_BOXES_SIGNED_OFF is true (config/sa110-boxes.ts), which it is not yet.
 */
export const SA110_TEMPLATE_PATH = "/hmrc/SA110-2026.pdf";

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
 * boxes: a cell holding the pre-printed `£`, then N individual whole-pound cells, then a `•`
 * and two cells holding the pre-printed pence `0 0`. We only fill the whole-pound cells
 * (right-aligned), one digit per cell — never the £ or pence cells. `cellXs` is the left-edge
 * x of each POUND cell, left→right, so different boxes can have different cell counts
 * (measured per box — box 9 has 5, boxes 20/21/25/28/31/38 have 6).
 *
 * THE LEADING `£` CELL IS NOT A POUND CELL and must never appear in `cellXs`. HMRC draws its
 * `£` inside the row's first 13.7pt cell, inset ~3.7pt from that cell's left edge — the same
 * inset we use for our own digits (HMRC_CELL_DIGIT_DX). On SA103S box 21's row the printed
 * glyphs measure `£`@69.7 with the row's cells at x 65.9, 81.5 … , and the pence `0`s at
 * 185.9/201.5 over cells 182.2/197.8. So counting the `£` cell as a digit cell silently lets
 * an over-long figure print a digit ON TOP of the `£` instead of failing loud. HMRC's own
 * sizing corroborates the reading: box 9 (turnover) has ONE FEWER pound cell than the rest —
 * 5, i.e. max £99,999 — which is exactly the form's "turnover was below £90,000" heading.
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
 * Comb geometry for the seven SA103S money figures. SA103S-2026 is a FLAT PDF (no interactive
 * fields), so each figure is drawn per-digit onto the page's printed comb cells. Keyed by
 * Sa103sBoxKey so it stays aligned with SA103S_BOX_MAP (config/hmrc-boxes.ts), which links
 * each key to its box number (9/20/21/25/28/31/38).
 *
 * Geometry was MEASURED from the official template (public/hmrc/SA103S-2026.pdf): the cell
 * x-grid is the form's own vector cell rectangles read out of the page content stream, and each
 * `baselineY` is that row's cell bottom plus HMRC_CELL_BASELINE_DY — which reproduces the
 * pre-printed `£` baseline exactly, so drawn digits share the printed baseline.
 *
 * Values are the measured decimals, NOT rounded to whole points: the earlier integer x-grid
 * sat up to 1pt off the true cell edges (worst on box 20), which pushed digits off centre.
 * Each row's LEADING `£` cell is excluded (see Sa103sBoxComb) — box 9 has 5 pound cells and
 * the rest have 6. Do not assume they match, and neither the baselines nor the two pages'
 * x-grids are shared.
 */
export const SA103S_BOX_COMBS: Record<Sa103sBoxKey, Sa103sBoxComb> = {
  // box 9 — turnover (SES 1, left column): 5 pound cells (£ cell 65.9 excluded, pence
  // 166.6/182.2); measured cell bottom 318.1. Max £99,999, matching the <£90k short-form rule.
  turnover: {
    page: 0,
    baselineY: 322.5,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9],
  },
  // box 10 — any other business income not included in box 9 (SES 1, RIGHT column, in the
  // "Business income" block beside box 9): FIVE pound cells (£ cell 324.8 excluded, pence
  // 425.4/441); measured cell bottom 330.6.
  //
  // FIVE, NOT SIX — do not assume it matches the expense boxes below it, and note the x-grid
  // differs too: the income rows start at 324.8 while the expense rows start at 324.3.
  //
  // IDENTIFIED BY CROSS-REFERENCE, like boxes 24.1 and 25. The printed label "10 Any other
  // business income not included in box 9" sits at baseline ~351.5, and THIS row carries that
  // label's own pre-printed £ and 0 0 marks — both read out of the page content stream.
  //
  // ⚠️ THE NEIGHBOUR THAT MATTERS IS BOX 10.1, one row below at 295.8 with only FOUR pound
  // cells: the trading income allowance. It is not merely a different box — completing it puts
  // box 28 on the form's ALTERNATIVE formula ("box 21 + box 26 + box 27 minus box 10.1"), so a
  // figure landing there would silently rewrite the sum rather than just sit in the wrong cell.
  otherBusinessIncome: {
    page: 0,
    baselineY: 335.0,
    cellXs: [340.4, 356, 371.6, 387.2, 402.8],
  },
  // box 20 — total allowable expenses (SES 1, right column, foot): 6 pound cells (£ cell
  // 324.3 excluded), bottom 37.3. NB this column's x-grid is ~0.5pt left of box 38's on
  // SES 2 — measured per box, not shared.
  totalAllowableExpenses: {
    page: 0,
    baselineY: 41.7,
    cellXs: [339.8, 355.4, 371, 386.6, 402.2, 417.8],
  },
  // box 21 — net profit (SES 2, left column, head): 6 pound cells (£ cell 65.9 excluded);
  // measured cell bottom 743.8.
  netProfit: {
    page: 1,
    baselineY: 748.2,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 24.1 — zero-emission car allowance (SES 2, LEFT column, directly ABOVE box 25 in the
  // same "Tax allowances for certain buildings, vehicles and equipment" block): 6 pound cells
  // (£ cell 65.9 excluded, pence 182.2/197.8); measured cell bottom 579.7. Same left-column
  // x-grid as boxes 21/25/28/31.
  //
  // IDENTIFIED BY CROSS-REFERENCE, NOT BY COUNTING ROWS, exactly as box 25 was. The form's
  // printed label "24.1 Zero-emission car allowance" sits at baseline ~600.0, and THIS row
  // carries that label's own pre-printed £ and 0 0 marks — both read out of the page content
  // stream. The same read reproduces box 25's existing 542.1 exactly, which is the
  // corroboration that the method identified the right row rather than a plausible one.
  //
  // BEWARE BOTH NEIGHBOURS. Box 24 ("Allowance for small balance of unrelieved expenditure")
  // is 42pt above on the SAME x-grid, so a y-only mismatch lands there silently; box 26
  // (total balancing charges) is 25pt above in the RIGHT column. A figure in either
  // reconciles against every other box on the form, because box 28 subtracts boxes 22 to
  // 25.2 as one term.
  zeroEmissionCarAllowance: {
    page: 1,
    baselineY: 584.1,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 25 — other capital allowances (SES 2, LEFT column, in the "Tax allowances for certain
  // buildings, vehicles and equipment (capital allowances)" block): 6 pound cells (£ cell 65.9
  // excluded, pence 182.2/197.8); measured cell bottom 537.7. Same left-column x-grid as boxes
  // 21/28/31, which is the corroboration that the row was identified correctly.
  //
  // IDENTIFIED BY CROSS-REFERENCE, NOT BY COUNTING ROWS. The form's printed label "25 Other
  // capital allowances" sits at baseline 561.1 in the left column, and every single-line label
  // on this page sits exactly 19.0pt above its own money row (23 → 687.1/668.1, 24 → 645.1/626.1,
  // 24.1 → 603.1/584.1), which puts box 25's digits on 542.1. Beware the neighbour: box 26's
  // money row is 559.1, only 3pt away, but it is in the RIGHT column (x 324.8 on) — so a row
  // matched by y alone could land a car's allowance in the balancing-charges box.
  capitalAllowances: {
    page: 1,
    baselineY: 542.1,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 28 — net business profit for tax purposes (SES 2, left column, "Calculating your
  // taxable profits"): measured cell bottom 368.0. Same left-column x-grid as box 21.
  netBusinessProfit: {
    page: 1,
    baselineY: 372.4,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 31 — total taxable profits from this business (SES 2, left column, "Total taxable
  // profits or net business loss"): measured cell bottom 256.1. Same x-grid again.
  totalTaxableProfits: {
    page: 1,
    baselineY: 260.5,
    cellXs: [81.5, 97.1, 112.7, 128.3, 143.9, 159.5],
  },
  // box 38 — CIS deducted (SES 2, right column, foot): 6 pound cells (£ cell 324.8 excluded);
  // measured bottom 73.7.
  cisDeducted: {
    page: 1,
    baselineY: 78.1,
    cellXs: [340.4, 356, 371.6, 387.2, 402.8, 418.4],
  },
};

/**
 * The SA103S money boxes whose COORDINATES have been signed off.
 *
 * WHY THIS EXISTS BESIDE THE GLOBAL FLAG. `SA103S_PDF_LAYOUT_SIGNED_OFF` is already `true`, so
 * a newly added box would inherit a sign-off that never looked at it — the coordinates would
 * ship pre-approved by an approval given for six other boxes in August 2026. A per-box list
 * makes adding one a deliberate act, and removing one a one-line rollback.
 *
 * A box NOT in this list can never be drawn, because `prepareSa103sReturn` REFUSES to prepare
 * a return carrying a value for it — the refusal is the mechanism, not a second filter in the
 * filler. That refusal is the point: silently omitting box 25 while box 28 still subtracts it
 * produces a form that does not reconcile against itself, which is worse than either printing
 * it or refusing.
 *
 * KNOW THE BLAST RADIUS BEFORE PULLING THE LEVER. The refusal lives in `prepareSa103sReturn`,
 * which BOTH output formats share, so removing a key here does not only stop the PDF being
 * drawn — it also 400s the ONLINE handover (`POST /api/prepared-return?format=boxes`), which
 * needs no coordinates at all. That over-refusal is the safe direction and is deliberate: a
 * handover missing box 25 while its box 28 still subtracts one is the same non-reconciling
 * return, just typed in rather than posted. It is stated here because "the PDF coordinates
 * aren't signed off" does not, on its face, sound like it should close a surface that draws
 * nothing — and a session that discovers that only from a failing route may "fix" it by
 * exempting the handover.
 *
 * Box 25 IS in the list: its comb above was measured from the template in the same way as the
 * other six, and lib/filing/sa103s-pdf.test.ts re-derives it from the template's own cells.
 */
export const SA103S_LAYOUT_SIGNED_OFF_BOXES: readonly Sa103sBoxKey[] = [
  "turnover",
  "otherBusinessIncome",
  "totalAllowableExpenses",
  "netProfit",
  "capitalAllowances",
  "zeroEmissionCarAllowance",
  "netBusinessProfit",
  "totalTaxableProfits",
  "cisDeducted",
];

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
 * CONFIRMED. Aaron checked the generated return field by field against his own on 3 and 5 Aug
 * 2026 and SA103S_PDF_LAYOUT_SIGNED_OFF is already true, so there is nothing outstanding here.
 * Note what his review could NOT see, in case it is raised again: the SA100 identity values are
 * filled through HMRC's AcroForm fields and then flattened, which puts them in a Form XObject
 * appearance stream that text extraction does not recurse into, and every comb is drawn one
 * character per cell. Read the rendered page, not extracted text, before concluding a box is
 * blank.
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
 * CONFIRMED BY AARON, 5 Aug 2026 — this was the one value in this file his own test return did
 * not corroborate, because his TaxCalc output leaves the block empty. Asked directly, he kept
 * ours: "your wording is fine, keep it. Self Assessment, HM Revenue and Customs, BX9 1AS,
 * United Kingdom is the correct postal address for SA returns, and printing it is more useful
 * than leaving it blank because it tells the subcontractor where to post the return."
 *
 * Why his was blank, in his words: "My own copy only left it blank because that block is
 * pre-printed on HMRC-issued forms." We generate from the gov.uk download, which has no such
 * pre-print — so filling it is not a departure from his return, it is the same outcome by a
 * different route. Do not "tidy" this back to empty by comparing against his PDF again.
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
 * The nine TR2 questions ("What makes up your tax return"), in the order the form prints them.
 * Each asks whether a kind of income or gain applies, and a "Yes" means HMRC expects the
 * matching SUPPLEMENTARY PAGES with the return.
 *
 * This list is the SINGLE SOURCE OF TRUTH for the question set: `SA100_TR2_NO_TICKS` is keyed
 * by these keys (so a question with no measured cell is a compile error), `FilingSupplementaryPages`
 * in lib/filing/sa103s-return.ts is `Record<Sa100Tr2QuestionKey, boolean>` (so an unanswered
 * question is a compile error), and PrepareReturnForm renders one control per entry (so a new
 * question cannot be added to the form and silently left unasked).
 *
 * `label` is the form's own short heading for the question, not a paraphrase — it is what the
 * subbie sees in the form and what the refusal message names back to them, so it has to match
 * the paper they are looking at.
 */
export type Sa100Tr2QuestionKey =
  | "employment"
  | "selfEmployment"
  | "partnership"
  | "ukProperty"
  | "foreign"
  | "trusts"
  | "capitalGains"
  | "residence"
  | "additionalInformation";

export interface Sa100Tr2Question {
  key: Sa100Tr2QuestionKey;
  /** The question's number as printed on TR2, "1" through "9". */
  number: string;
  /** The question's heading as printed on TR2. */
  label: string;
}

export const SA100_TR2_QUESTIONS: readonly Sa100Tr2Question[] = [
  { key: "employment", number: "1", label: "Employment" },
  { key: "selfEmployment", number: "2", label: "Self-employment" },
  { key: "partnership", number: "3", label: "Partnership" },
  { key: "ukProperty", number: "4", label: "UK property" },
  { key: "foreign", number: "5", label: "Foreign" },
  { key: "trusts", number: "6", label: "Trusts etc" },
  { key: "capitalGains", number: "7", label: "Capital Gains Tax summary" },
  {
    key: "residence",
    number: "8",
    // The form's full printed heading. Verified against the rendered TR 2 page rather than
    // taken from shorthand — a shortened "Residence and foreign income (FIG)" reads as a
    // different, narrower question than the one HMRC actually asks.
    label: "Residence and foreign income and gains (FIG) regime etc",
  },
  {
    key: "additionalInformation",
    number: "9",
    label: "Additional information",
  },
];

/**
 * The eight questions whose answer we DRAW — Q1 and Q3–Q9. Q2 is excluded because its answer is
 * structural rather than drawn from this map: see `SA100_SELF_EMPLOYMENT_YES_TICK`.
 */
export type Sa100Tr2DrawnQuestionKey = Exclude<
  Sa100Tr2QuestionKey,
  "selfEmployment"
>;

/**
 * TR2 questions 1 and 3–9 — the "No" cell of each, keyed by question.
 *
 * ⚠️ THE GEOMETRY HERE IS MEASURED AND CORRECT; WHAT CHANGED IS WHERE THE ANSWER COMES FROM.
 * This used to be a flat array that lib/filing/sa103s-pdf.ts iterated, drawing an X in every
 * cell unconditionally — a blanket "No" given on the subbie's behalf, per Aaron's 5 Aug 2026
 * instruction ("the form requires an X in Yes or No for every one of them … tick 'No' on each
 * question that doesn't apply"). That shipped in PR #213 with its own hazard recorded: a subbie
 * with a PAYE job alongside CIS work truthfully answers YES to Q1 and needs SA102 Employment
 * pages this flow does not produce, so we printed a false declaration on a return they sign,
 * and it rendered perfectly.
 *
 * Aaron overruled it on 6 Aug 2026, answering the question put to him directly: "We need to ask
 * the client and anything other than a no at this stage we cannot proceed. (We can add these
 * later)." So the questions are now ASKED (PrepareReturnForm), a "Yes" to anything but Q2 is
 * REFUSED at app/api/prepared-return, and this map only says WHERE a "No" goes. The filler
 * draws a cell only for a question answered No — never by iterating this map — so a Yes that
 * somehow reached the filler leaves the row BLANK rather than contradicting the subbie.
 *
 * There are deliberately no "Yes" cells here. A Yes never reaches the page: it stops the return
 * upstream, and a return we cannot produce needs no coordinate.
 *
 * GEOMETRY. Every question on TR2 answers on a shared per-column grid, so only the row's y
 * differs. Left column (Q1, Q3–Q6): Yes 89.4 / No 140.4 / Number 210.7. Right column (Q7–Q9):
 * Yes 348.4 / No 399.3. Q9's row measures 0.1pt left of its neighbours (348.3 / 399.2) — that is
 * the template's own value, not a rounding slip, so it is recorded as measured.
 *
 * Q2's own row (bottom 461.9) is absent by construction: it is answered YES by
 * SA100_SELF_EMPLOYMENT_YES_TICK, and a test asserts no entry here shares its baseline, so the
 * two can never both be drawn.
 */
export const SA100_TR2_NO_TICKS: Readonly<
  Record<Sa100Tr2DrawnQuestionKey, HmrcCombField>
> = {
  employment: { page: 3, baselineY: 622.4, cellXs: [140.4] }, // Q1
  partnership: { page: 3, baselineY: 390.4, cellXs: [140.4] }, // Q3
  ukProperty: { page: 3, baselineY: 290.8, cellXs: [140.4] }, // Q4
  foreign: { page: 3, baselineY: 140.0, cellXs: [140.4] }, // Q5
  trusts: { page: 3, baselineY: 43.5, cellXs: [140.4] }, // Q6
  capitalGains: { page: 3, baselineY: 627.8, cellXs: [399.3] }, // Q7
  residence: { page: 3, baselineY: 369.6, cellXs: [399.3] }, // Q8
  additionalInformation: { page: 3, baselineY: 255.3, cellXs: [399.2] }, // Q9
};

/**
 * The further question BELOW Q9 — "Do you need to get and fill in separate supplementary
 * pages?" — answered YES. Measured cell bottom 139.3, baseline 143.7; the Yes cell sits at
 * x 348.4, sharing the right column's grid with Q7–Q9.
 *
 * PR #213 deliberately left this BLANK: Aaron's instruction named "Q1 and Q3 to 9" and never
 * mentioned it, and answering it either way is a statement about the COMPLETENESS of the
 * return, so it waited for him rather than being pattern-matched from its neighbours. He
 * answered on 6 Aug 2026: "If we include the sa103 yes needs to be ticked."
 *
 * UNCONDITIONAL, like the Q2 tick and for the same reason: `PreparedSa100.sa103sEnclosed` is
 * typed `true`, so this route always encloses the SA103S. It is a fact about the pack we build,
 * not an answer we are giving on the subbie's behalf.
 */
export const SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK: HmrcCombField = {
  page: 3,
  baselineY: 143.7,
  cellXs: [348.4],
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
 * A pair of single-cell tick boxes for one Yes/No question. Held as a PAIR so "exactly one X"
 * is structural: a caller picks a side, and there is no way to reach one cell without having
 * seen the other. SA103S 5Q and 6Q both print "you must put 'X' in one box", so a question
 * left unanswered is an incomplete return — see FilingTradingPeriod, which makes the answer
 * a required field rather than an optional one.
 */
export interface HmrcYesNoTick {
  yes: HmrcCombField;
  no: HmrcCombField;
}

/**
 * SES 1 box 5Q — "Did this business start after 5 April 2025? — you must put 'X' in one box".
 * The two cells sit on one row (measured cell bottom 406.9) with the printed "Yes"/"No" labels
 * to the RIGHT of each box, at x 85.0 and beyond 139: box first, then its label.
 *
 * Answering Yes means SES 1 box 5 (the date the business started) must also be filled.
 */
export const SA103S_BUSINESS_STARTED_TICKS: HmrcYesNoTick = {
  yes: { page: 0, baselineY: 411.3, cellXs: [65.9] },
  no: { page: 0, baselineY: 411.3, cellXs: [120.3] },
};

/**
 * SES 1 box 6Q — "Did this business cease before 6 April 2026? — you must put 'X' in one box",
 * the same shape in the right-hand column (measured cell bottom 561.8, labels at x 343.9 on).
 *
 * Answering Yes means SES 1 box 6 (final date of trading) must also be filled.
 */
export const SA103S_BUSINESS_CEASED_TICKS: HmrcYesNoTick = {
  yes: { page: 0, baselineY: 566.2, cellXs: [324.8] },
  no: { page: 0, baselineY: 566.2, cellXs: [379.1] },
};

/**
 * SES 1 boxes 5 and 6 — the DD MM YYYY dates that a "Yes" to 5Q / 6Q requires ("enter the date
 * the business started" / "enter the final date of trading"). Both share the right column's
 * 8-cell date grid — note the wider gaps after the day and month pairs, which is why this is a
 * measured list and not a pitch × count. Measured cell bottoms 608.8 and 512.3.
 *
 * Drawn ONLY when the corresponding answer is Yes; a No leaves the row untouched.
 */
export const SA103S_BUSINESS_STARTED_DATE_COMB: HmrcCombField = {
  page: 0,
  baselineY: 613.2,
  cellXs: [324.8, 340.4, 363.1, 378.7, 401.4, 416.9, 432.5, 448.1],
};
export const SA103S_BUSINESS_CEASED_DATE_COMB: HmrcCombField = {
  page: 0,
  baselineY: 516.7,
  cellXs: [324.8, 340.4, 363.1, 378.7, 401.4, 416.9, 432.5, 448.1],
};

/**
 * SES 1 box 7 — "Date your books or accounts are made up to". Measured cell bottom 454.2, and
 * it shares the right column's 8-cell DD MM YYYY grid with boxes 5 and 6 exactly.
 *
 * ANSWERED BY AARON, 5 Aug 2026, and it is derived rather than asked: "fill it automatically as
 * 05/04/2026. On the cash basis with tax-year reporting it's 5 April for these returns (31 March
 * to 5 April are treated the same), so no need to ask the subcontractor." The value itself comes
 * from `accountingDateFor` in lib/filing/sa103s-return.ts, which also handles his exception — a
 * business that ceased in the year makes its accounts up to the box 6 date, not to 5 April.
 */
export const SA103S_ACCOUNTING_DATE_COMB: HmrcCombField = {
  page: 0,
  baselineY: 458.6,
  cellXs: [324.8, 340.4, 363.1, 378.7, 401.4, 416.9, 432.5, 448.1],
};

/**
 * SES 1 box 2 — "Postcode of your business address". Measured cell bottom 565.1.
 *
 * EIGHT cells in TWO GROUPS OF FOUR: the x-pitch is 15.6pt within a group and there is a 22.7pt
 * gap between cell 4 (112.7) and cell 5 (135.4). That grouping is why the value is not simply
 * right-aligned like every other comb here — a UK postcode is an outcode of 2–4 characters plus
 * an incode of exactly 3, and right-aligning "NE11AA" across all eight cells would straddle the
 * gap and print the outcode's last character inside the incode group. `postcodeCombChars` in
 * lib/filing/sa103s-pdf.ts pads each group instead, so the outcode sits left-aligned in cells
 * 1–4 and the incode in cells 5–7, exactly as the form's own grouping implies.
 *
 * Added at Aaron's request, 5 Aug 2026: "SA103S box 2 (postcode of the business address) is
 * blank — please add that as a question too."
 */
export const SA103S_BUSINESS_POSTCODE_COMB: HmrcCombField = {
  page: 0,
  baselineY: 569.5,
  cellXs: [65.9, 81.5, 97.1, 112.7, 135.4, 151.0, 166.6, 182.2],
};

/* ---------------------------------------------------------------------------------------- */
/* SA110 "Tax calculation summary" (TC 1) — optional, gated on SA110_BOXES_SIGNED_OFF        */
/* ---------------------------------------------------------------------------------------- */

/**
 * One SA110 money box. UNLIKE the SA103S combs, these boxes carry EDITABLE PENCE CELLS — HMRC
 * pre-prints `0 0` on SA103S but leaves SA110's pence blank — so pounds and pence are two combs
 * on a shared baseline rather than one whole-pound grid.
 *
 * Each row measures 11 cells: the leading `£` cell, EIGHT pound cells, then two pence cells
 * after the decimal-point gap. Only the eight pound cells are listed in `pounds`, for exactly the
 * reason recorded on Sa103sBoxComb — the first 13.7pt cell holds the pre-printed `£`, and
 * including it would let a large figure print a digit on top of that glyph instead of throwing.
 */
export interface Sa110MoneyComb {
  pounds: HmrcCombField;
  pence: HmrcCombField;
}

/**
 * TC 1 identity header. Name and UTR share a baseline (the name box bottoms out at 703.8, the
 * same row as the UTR comb), matching the SA103S header's shape. Without these the supplementary
 * pages reach HMRC unattributed.
 */
export const SA110_NAME_FIELD: HmrcTextField = {
  page: 0,
  x: 63.1,
  baselineY: 708.2,
  maxWidth: 216.4,
};
export const SA110_UTR_COMB: HmrcCombField = {
  page: 0,
  baselineY: 708.2,
  cellXs: [
    330.5, 346.1, 361.7, 377.3, 392.8, 415.5, 431.1, 446.7, 462.3, 477.9,
  ],
};

/**
 * TC 1 box 1 — "Total tax … due before any payments on account". Measured cell bottom 550.5.
 * Left column: `£` cell 63.1 excluded, eight pound cells, pence after the 22.7pt point gap.
 *
 * Filled ONLY when the tax due exceeds the CIS already deducted. See the form's own rule quoted
 * on SA110_BOX_MAP: a positive result goes in box 1, a negative one in box 2 — never both.
 */
export const SA110_TOTAL_TAX_DUE_COMB: Sa110MoneyComb = {
  pounds: {
    page: 0,
    baselineY: 554.9,
    cellXs: [78.7, 94.3, 109.9, 125.5, 141.1, 156.7, 172.2, 187.8],
  },
  pence: { page: 0, baselineY: 554.9, cellXs: [210.5, 226.1] },
};

/** TC 1 box 2 — "Total tax … overpaid". Measured cell bottom 488.0, same left-column grid. */
export const SA110_TOTAL_TAX_OVERPAID_COMB: Sa110MoneyComb = {
  pounds: {
    page: 0,
    baselineY: 492.4,
    cellXs: [78.7, 94.3, 109.9, 125.5, 141.1, 156.7, 172.2, 187.8],
  },
  pence: { page: 0, baselineY: 492.4, cellXs: [210.5, 226.1] },
};

/**
 * TC 1 box 4 — "Class 4 NICs due". Measured cell bottom 575.5, in the RIGHT column, whose grid
 * is its own (`£` cell 330.5 excluded). Note this row sits ABOVE box 1's: box 1's label runs to
 * three lines and box 4's to one, so the right column's first money row is higher up the page.
 */
export const SA110_CLASS4_NIC_COMB: Sa110MoneyComb = {
  pounds: {
    page: 0,
    baselineY: 579.9,
    cellXs: [346.1, 361.7, 377.3, 392.8, 408.4, 424.0, 439.6, 455.2],
  },
  pence: { page: 0, baselineY: 579.9, cellXs: [477.9, 493.5] },
};

/**
 * Sign-off gate for every coordinate overlay in this file — the SA103S figures, header, 5Q/6Q
 * ticks and trading dates, and the flat SA100 fields (date of birth, office address, the box 2
 * / box 21 ticks, the repayment boxes). Mirrors HMRC_BOXES_SIGNED_OFF / RATES_SIGNED_OFF.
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
