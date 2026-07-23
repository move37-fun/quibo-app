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
 * part is NOT gated. (Address has no field on the SA100 and is intentionally left for the
 * subbie to complete; we do not overlay it.)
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

/** X offset (points) from a cell's left edge to where its digit is drawn (centres it). */
export const SA103S_CELL_DIGIT_DX = 3.4;
/** Font size (points) for the overlaid comb digits — sized to sit inside one cell. */
export const SA103S_CELL_DIGIT_SIZE = 11;

/**
 * DRAFT comb geometry for the four SA103S figures — UNSIGNED, do NOT treat as final.
 * SA103S-2026 is a FLAT PDF (no interactive fields), so each figure is drawn per-digit onto
 * the page's printed comb cells. Keyed by Sa103sBoxKey so it stays aligned with
 * SA103S_BOX_MAP (config/hmrc-boxes.ts), which links each key to its box number (9/20/21/38).
 *
 * Geometry was MEASURED from the official template (public/hmrc/SA103S-2026.pdf): the cell
 * x-grid comes from the form's vector cell rectangles; each box's pound-cell count was
 * confirmed by rendering a digit into every cell; and each `baselineY` is that field's own
 * pre-printed `£` text baseline (pypdf `tm[5]`), so drawn digits share the printed baseline.
 * Box 9 (turnover) has 6 pound cells; boxes 20/21/38 have 7 — do not assume they match, and
 * the baselines differ per box too. Still needs Aaron's visual sign-off before going live.
 * TODO(aaron): confirm each figure sits in the correct box + cells, then flip
 * SA103S_PDF_LAYOUT_SIGNED_OFF.
 */
export const SA103S_BOX_COMBS: Record<Sa103sBoxKey, Sa103sBoxComb> = {
  // box 9 — turnover (SES 1, left column): 6 pound cells; baseline = its printed £.
  turnover: { page: 0, baselineY: 322.5, cellXs: [66, 82, 97, 113, 128, 144] },
  // box 20 — total allowable expenses (SES 1, right column, foot): 7 pound cells.
  totalAllowableExpenses: {
    page: 0,
    baselineY: 41.7,
    cellXs: [325, 340, 356, 372, 387, 403, 418],
  },
  // box 21 — net profit (SES 2, left column, head): 7 pound cells.
  netProfit: {
    page: 1,
    baselineY: 748.2,
    cellXs: [66, 82, 97, 113, 128, 144, 160],
  },
  // box 38 — CIS deducted (SES 2, right column, foot): 7 pound cells.
  cisDeducted: {
    page: 1,
    baselineY: 78.1,
    cellXs: [325, 340, 356, 372, 387, 403, 418],
  },
};

/**
 * Sign-off gate for the SA103S coordinate overlay. Mirrors HMRC_BOXES_SIGNED_OFF /
 * RATES_SIGNED_OFF — default-closed, flipped in ONE deliberate line once Aaron has signed.
 *
 * While `false`:
 *  - the CUSTOMER-facing PDF (POST /api/prepared-return?format=pdf) does NOT overlay the
 *    SA103S figures. The subbie receives the filled SA100 + a BLANK SA103S to complete
 *    from the on-screen box guide, so no UNVERIFIED placement is ever presented as final.
 *  - the staging PREVIEW (app/api/file-help/preview?format=pdf, sample data, no PII) DOES
 *    render the draft overlay with a "DRAFT — layout pending sign-off" stamp, because that
 *    preview is exactly the tool Aaron uses to sign the coordinates off.
 *
 * Flip to `true` only after Aaron has visually confirmed SA103S_BOX_COMBS.
 */
export const SA103S_PDF_LAYOUT_SIGNED_OFF = false;
