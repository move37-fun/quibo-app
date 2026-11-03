/**
 * The per-file shape a parse runner receives — shared by the bank and CIS cards.
 *
 * ⚠️ This is a PRIVACY BOUNDARY, not just a convenience. A reconciled `FileParseStatus`
 * carries the whole transcribed statement, and props cross to the browser. Only the
 * operator-facing summary belongs here: the transcription has no use in this UI, and the
 * staff member who needs the figures can open the source document through FileLink, which
 * mints a 60s signed URL and writes a `file_opened` audit row.
 */

/** One file as a runner sees it. Never holds a transcription. */
export interface ParseFileView {
  /** Null when the stored entry carries no path — that file cannot be parsed. */
  path: string | null;
  name: string;
  status:
    | "no_file"
    | "unparsed"
    | "reconciled"
    | "failed"
    | "held"
    | "source_verification_pending"
    | "source_verification_failed"
    | "running_balances_verified";
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY name a transcribed figure — that is what makes a
   * failure actionable, and the staff member reading it is already entitled to the
   * source document.
   */
  detail: string | null;
}

/**
 * Outcome of parsing the one requested file, as BOTH parse routes respond and
 * `ParseRunner` consumes.
 *
 * The single source of truth for this shape — the bank and CIS routes each `satisfies`
 * it on their return, and the runner types its fetch response against it, so the three
 * cannot silently disagree (a renamed field on one route would otherwise still
 * typecheck everywhere else, with the mismatch only surfacing as `undefined` at
 * runtime). Kept here rather than in either route, because this file is already the
 * shared, client-safe home for `ParseFileView` and deliberately carries no
 * `server-only` import.
 */
export interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  /**
   * Whether the row was actually written. False means the document WAS transmitted but
   * nothing persisted, so a reload will show this file as outstanding. Reporting an
   * outcome without this flag would be a success claim with no row behind it.
   */
  stored: boolean;
}
