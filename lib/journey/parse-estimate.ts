import { PARSE_SECONDS_PER_STATEMENT } from "@/config/case-status";

/**
 * How long the AI is likely to spend on a batch of this size, as a sentence.
 *
 * Aaron, 3 Jul 2026, reviewing the upload flow: as a customer he'd want "an
 * indication of how long". Half of that question is about our turnaround and
 * stays unanswered (`CASE_RESPONSE_TIME`); this is the half we can answer from
 * parses that already ran, so it is the half we answer.
 *
 * ⛔ ROUNDED UP, ALWAYS. `Math.ceil` on a rate already set at the 90th
 * percentile means the quoted figure is the slow end of what we have measured,
 * so beating it is the normal outcome. A figure a subbie watches expire is the
 * failure mode this whole line exists to avoid.
 *
 * Returns `null` for a batch of nothing, so the caller renders nothing rather
 * than "about 0 minutes".
 */
export function parseTimeEstimateCopy(total: number): string | null {
  if (!Number.isFinite(total) || total <= 0) return null;

  const minutes = Math.ceil((total * PARSE_SECONDS_PER_STATEMENT) / 60);
  const duration =
    minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
  const statements = total === 1 ? "1 statement" : `${total} statements`;

  // "Usually", not "will take": the per-file rows below stay the authority on
  // where the work has got to, and this line must never read as a deadline.
  return `Reading ${statements} usually takes ${duration}.`;
}
