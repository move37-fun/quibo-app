/**
 * Maps a server-side recon code and one exact structural parser error to a
 * closed set of customer-facing reasons.
 *
 * ---------------------------------------------------------------------------
 * THIS IS THE WHOLE POINT: A CLOSED SET, DEFAULT-CLOSED.
 * ---------------------------------------------------------------------------
 * `reconCode` and `detail` never cross the privacy boundary in
 * lib/upload/parse-progress.ts — `detail` can quote transcribed statement
 * content, and the sibling `parsed_statements.detail` demonstrably holds a
 * balance. This module is the one place that turns a server-only code into
 * something safe to render, so a recon code added upstream reaches the
 * customer as the safe fallback sentence, never as itself: an UNRECOGNISED
 * code — including `null` — falls back to `generic` rather than being shown
 * raw. Widening `REASON_FOR` is safe; skipping the `?? "generic"` fallback is
 * the one change that would leak an internal code by default.
 */

export type ParseFailureReason =
  | "unreadable_pages"
  | "figures_missing"
  | "does_not_add_up"
  | "ai_response"
  | "payment_amount_missing"
  | "wrong_document"
  | "unsupported_currency"
  | "generic";

/**
 * The complete set of recon codes a failed file can carry, read off the
 * producers in lib/bank-statements/pipeline.ts and the gate unions in
 * lib/statement-parse/types.ts.
 *
 * ⚠️ `missing_balances` maps to `figures_missing`, not `unreadable_pages` —
 * its own definition is "cannot reconcile, not failed": the file WAS
 * transcribed, it simply does not print the balance the check needs (every
 * one of Gabriel's twelve card statements is this case).
 */
const REASON_FOR: Record<string, ParseFailureReason> = {
  missing_balances: "figures_missing",
  balance_mismatch: "does_not_add_up",
  declared_unreadable: "unreadable_pages",
  invalid_response: "ai_response",
  source_mismatch: "wrong_document",
  unsupported_currency: "unsupported_currency",
  file_unavailable: "generic",
  transport_failed: "generic",
};

export function failureReasonFor(
  reconCode: string | null,
  detail?: string | null,
): ParseFailureReason {
  // The parser emits this exact structural error when a purported transaction
  // has neither payment column. Match the whole message: operator details may
  // also contain transcribed data, which must never become customer copy.
  if (
    reconCode === "invalid_response" &&
    detail != null &&
    /^transactions\[\d+\] had neither moneyIn nor moneyOut$/.test(detail)
  )
    return "payment_amount_missing";
  if (!reconCode) return "generic";
  return REASON_FOR[reconCode] ?? "generic";
}
