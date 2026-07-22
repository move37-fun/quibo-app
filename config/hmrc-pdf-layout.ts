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

/** A whole-page coordinate (PDF points, origin bottom-left) for one overlaid figure. */
export interface Sa103sBoxCoord {
  /** 0-based page index within the SA103S PDF (0 = page SES 1, 1 = page SES 2). */
  page: number;
  /** X in points from the left edge. */
  x: number;
  /** Y in points from the bottom edge (PDF origin is bottom-left). */
  y: number;
}

/**
 * DRAFT coordinate overlay map for the four SA103S figures — UNSIGNED, do NOT treat as
 * final. SA103S-2026 is a FLAT PDF (no interactive fields), so each figure is drawn at a
 * fixed coordinate onto the page. Keyed by Sa103sBoxKey so it stays aligned with
 * SA103S_BOX_MAP (config/hmrc-boxes.ts), which links each key to its box number (9/20/21/38).
 *
 * These values are a best-effort DRAFT produced by rendering the sample return and eyeing
 * the result; they still need Aaron's visual sign-off that each figure sits in the correct
 * box and comb.
 * TODO(aaron): confirm placement (and per-digit comb alignment) on the staging preview,
 * then flip SA103S_PDF_LAYOUT_SIGNED_OFF.
 */
export const SA103S_BOX_COORDS: Record<Sa103sBoxKey, Sa103sBoxCoord> = {
  turnover: { page: 0, x: 85, y: 323 }, // box 9  — turnover (page SES 1, left column)
  totalAllowableExpenses: { page: 0, x: 345, y: 42 }, // box 20 — total expenses (SES 1, right column, foot)
  netProfit: { page: 1, x: 85, y: 747 }, // box 21 — net profit (page SES 2, left column, head)
  cisDeducted: { page: 1, x: 345, y: 73 }, // box 38 — CIS deducted (SES 2, right column, foot)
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
 * Flip to `true` only after Aaron has visually confirmed SA103S_BOX_COORDS.
 */
export const SA103S_PDF_LAYOUT_SIGNED_OFF = false;
