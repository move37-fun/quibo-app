/**
 * How long we keep what — and, the half this file exists for, WHICH THING each period
 * applies to.
 *
 * WHY THE DISTINCTION IS THE POINT. Aaron passed the point-of-entry wording on
 * 2026-08-10 with one reservation, and it was the right one: "you are telling them we
 * keep records which I think sounds like it includes the source documentation. We need
 * to make sure it's clear." The draft said we keep "the records behind your claim" for
 * six years, and to a subcontractor that reads as their bank statements and their CIS
 * documents. On the one screen where somebody hands over their UTR and National
 * Insurance number, an imprecise retention promise is the worst kind of imprecision:
 * you cannot retrospectively tell someone what you were going to do with data they
 * have already given you. So the periods below are declared PER CATEGORY, and there is
 * deliberately no single "how long we keep your data" figure to reach for.
 *
 * WHY A CONFIG MODULE RATHER THAN PROSE. Two customer-facing surfaces state this — the
 * identity screen (components/file-help/PrepareReturnForm.tsx, which is where Art. 13
 * requires it: at the time of collection, not behind a link) and app/privacy. A figure
 * written out twice is a figure that drifts, and this one is a promise to a data
 * subject.
 *
 * ⛔ SAY NOTHING ABOUT A PAID STORAGE TIER on either surface. Keeping source documents
 * for the customer is a later product; promising it at sign-up recreates exactly the
 * problem Aaron flagged.
 */

/**
 * The HMRC enquiry window for a return, in years — how long we must be able to show
 * our workings. Signed off by Aaron on 2026-08-11.
 */
export const RETURN_RECORD_RETENTION_YEARS = 6;

/** Short-lived delivery copy of the filled PDF, including identity and bank details. */
export const PREPARED_RETURN_PDF_RETENTION_DAYS = 30;
/** The editable filing details use the same short retention window. */
export const FILING_DRAFT_RETENTION_DAYS = PREPARED_RETURN_PDF_RETENTION_DAYS;

/**
 * The same period in the words the copy uses. DERIVED rather than written out again, so
 * the prose and the number cannot disagree; the table covers the range a statutory
 * enquiry window could plausibly be moved to.
 */
export const RETURN_RECORD_RETENTION_PERIOD = `${
  ["zero", "one", "two", "three", "four", "five", "six", "seven"][
    RETURN_RECORD_RETENTION_YEARS
  ]
} years`;

/** The three things a subbie hands us, kept apart because their clocks differ. */
export type RetainedRecordKind =
  /** OUR figures and workings — what went in each box, and how we got there. */
  | "our_workings"
  /** THEIR CIS deduction statements: the proof of tax already taken off them. */
  | "cis_statements"
  /** THEIR bank statements and receipts — the ones we promise nothing about. */
  | "customer_source_documents";

export interface RetentionRule {
  kind: RetainedRecordKind;
  /**
   * Years we keep it, or **null** where we make NO retention commitment at all.
   * `null` is not "unknown" and not "forever" — it is the launch position that the
   * customer is their own record-keeper for this category, and the copy must say so.
   */
  years: number | null;
  /** Who decided this, and when. The load-bearing half of the entry. */
  decidedBy: string;
}

/**
 * The complete set. A category added without an entry here is a category no surface
 * tells the customer about, which is the failure this list exists to prevent.
 */
export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    kind: "our_workings",
    years: RETURN_RECORD_RETENTION_YEARS,
    decidedBy:
      "Aaron, 2026-08-11. The HMRC enquiry window, so it is how long we need to be able to show how a figure was reached.",
  },
  {
    kind: "cis_statements",
    years: RETURN_RECORD_RETENTION_YEARS,
    decidedBy:
      'Rich, 2026-08-14. Approved the carve-out outright: "Yes we can keep as cost nearly 0." They are the evidence of the deductions the whole claim rests on.',
  },
  {
    kind: "customer_source_documents",
    years: null,
    decidedBy:
      'Rich, 2026-08-14. Handed the sequencing question back ("at present we just do whats easy"), and download-only is the easier build, so NO six-year promise about bank statements and receipts is made on day one. The live risk that creates is a subbie binning a statement because they assumed we held it, so every surface must tell them plainly to keep their own copies.',
  },
] as const;

/**
 * The rule for one category. Throws on an unknown kind rather than returning a
 * default: silently falling back to "six years" is precisely the over-promise this
 * module exists to prevent.
 */
export function retentionRuleFor(kind: RetainedRecordKind): RetentionRule {
  const rule = RETENTION_RULES.find((r) => r.kind === kind);
  if (!rule) {
    throw new Error(`No retention rule declared for "${kind}".`);
  }
  return rule;
}

/**
 * Whether we promise to keep this category at all. The customer-facing surfaces branch
 * on THIS rather than on a hardcoded `kind === "customer_source_documents"`, so if the
 * paid storage tier ever lands, one edit here moves every screen at once.
 */
export function isRetainedForCustomer(kind: RetainedRecordKind): boolean {
  return retentionRuleFor(kind).years !== null;
}
