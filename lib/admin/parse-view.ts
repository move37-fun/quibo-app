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
  status: "no_file" | "unparsed" | "reconciled" | "failed";
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY name a transcribed figure — that is what makes a
   * failure actionable, and the staff member reading it is already entitled to the
   * source document.
   */
  detail: string | null;
}
