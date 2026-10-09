import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";

/** The editable inputs, never the computed figures or payment state. */
export const FILING_DRAFT_KEYS = [
  "region",
  "fullName",
  "dateOfBirth",
  "addressLine1",
  "addressLine2",
  "town",
  "postcode",
  "businessPostcode",
  "businessDescription",
  "startedInYear",
  "ceasedInYear",
  "startDate",
  "ceaseDate",
  "bankName",
  "accountHolder",
  "sortCode",
  "accountNumber",
  ...SA100_TR2_QUESTIONS.map(({ key }) => key),
] as const;

export type FilingDraftValues = Record<
  (typeof FILING_DRAFT_KEYS)[number],
  string
>;

/** Reject arbitrary JSON, unknown fields and oversized sensitive strings. */
export function parseFilingDraftValues(
  input: unknown,
): FilingDraftValues | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  // Legacy clients may still send these keys; discard them before validation.
  const values = { ...(input as Record<string, unknown>) };
  delete values.utr;
  delete values.nino;
  const keys = new Set<string>(FILING_DRAFT_KEYS);
  if (
    Object.keys(values).length !== keys.size ||
    Object.keys(values).some((key) => !keys.has(key))
  ) {
    return null;
  }
  for (const key of keys) {
    if (typeof values[key] !== "string" || values[key].length > 120)
      return null;
  }
  return values as FilingDraftValues;
}
