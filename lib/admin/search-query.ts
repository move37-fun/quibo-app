/**
 * Parsing for the admin command palette's search term. Pure — no I/O, no Supabase —
 * so the escaping rules below can be unit-tested without a database.
 *
 * The palette searches leads, contact enquiries and WhatsApp contacts from one input,
 * and every one of those queries ends up as an `ilike` pattern. Turning a raw string
 * typed by a human into a pattern is exactly where a search box leaks into the query
 * language, so it happens once, here, rather than at three call sites.
 */

import { isUuid } from "@/lib/admin/audit-fields";
import { normalizeE164 } from "@/lib/admin/phone";

/** Below this, results are noise — every lead matches "a". */
export const MIN_SEARCH_LENGTH = 2;
/** Above this, the term is not a search. Clamped rather than rejected. */
export const MAX_SEARCH_LENGTH = 80;

export interface ParsedSearchQuery {
  /** The normalised term, as typed. Safe to echo back in a URL or the UI. */
  term: string;
  /** `%…%` ilike pattern with the metacharacters neutralised. */
  like: string;
  /** Set when the whole term is a uuid, so pasting a lead id finds that lead. */
  uuid: string | null;
  /** Set when the term parses as a phone number, in E.164. */
  e164: string | null;
}

/**
 * Neutralise everything that would otherwise be read as a wildcard.
 *
 * Two different layers get a say, which is why this isn't a one-liner:
 *
 * - Postgres `LIKE` treats `%` and `_` as wildcards and `\` as their escape, so those
 *   three are backslash-escaped. A subbie searching "50%" means the characters "50%".
 * - PostgREST additionally accepts `*` as a friendlier spelling of `%` and rewrites it
 *   *before* Postgres sees the pattern, so a backslash can't protect it — `\*` is still
 *   rewritten. `*` is therefore dropped, which makes a term containing one match nothing
 *   rather than match everything. `*` is atext-valid in an email's local part (RFC 5322),
 *   so this isn't costless — but it fails safe: a term containing it just matches nothing,
 *   the same posture `escapeForIlike` in lib/live-questions/adopt.ts documents for its own
 *   two ilike callers.
 */
export function escapeLikeTerm(term: string): string {
  return term.replace(/\*/g, "").replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Parse a raw query-string value into everything the three searches need, or null when
 * there is nothing worth querying (missing, not a string, whitespace, too short).
 *
 * Returning null rather than an empty result set is deliberate: the caller then skips the
 * database entirely, so an empty palette costs no queries.
 */
export function parseSearchQuery(raw: unknown): ParsedSearchQuery | null {
  if (typeof raw !== "string") return null;
  // Collapse internal runs of whitespace so "john   smith" and "john smith" are one term.
  const term = raw.trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH_LENGTH);
  if (term.length < MIN_SEARCH_LENGTH) return null;

  return {
    term,
    like: `%${escapeLikeTerm(term)}%`,
    uuid: isUuid(term) ? term : null,
    // Lead mobiles are free-text ("07…", "+44 7…", spaced), so a bare national number
    // typed into the palette would never ilike-match a stored international one. The
    // E.164 form is searched alongside the literal term to cover both spellings.
    e164: normalizeE164(term),
  };
}
