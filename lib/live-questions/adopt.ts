/**
 * Lead adoption by verified email — decides which tax cases a signed-in
 * customer is allowed to see.
 *
 * ---------------------------------------------------------------------------
 * Deliberate, accepted disclosure risk — not ours to redesign
 * ---------------------------------------------------------------------------
 * Binding is by magic-link-verified email match: on sign-in, every `leads` row
 * whose email matches the address the customer proved control of is offered
 * for adoption. `leads.email` is typed at capture and NEVER verified (see
 * .claude/rules/lead-capture.md) — one mistyped address at the calculator, a
 * real address belonging to someone else, and that person, on later signing
 * up, is shown a stranger's name, phone, figures and bank statements. Nothing
 * renders wrong; this is accepted, not a bug to fix here. Two rules follow:
 *
 * 1. `email` MUST come from the magic-link-verified session, never from a
 *    request body or a parameter a caller controls — exactly as
 *    `leads.consent_method` (lib/leads/consent-method.ts) is server-determined
 *    and never read from a request. This module does no such verification
 *    itself (it has no session to check); it trusts its caller completely.
 *    Callers MUST source `email` from the verified session (e.g. the Supabase
 *    auth user's own `email`) and must never accept it as a route parameter,
 *    header or body field a client could set to a stranger's address.
 * 2. `maskName` is a MITIGATION, not decoration. It cannot prevent a wrong
 *    match; its job is to convert a *silent* disclosure into a *deliberate*
 *    false claim by whoever clicks through a first-adoption interstitial
 *    ("we found a case for J**** S**********, plumber, captured June 2026 —
 *    is this you?").
 */

import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Neutral placeholder for a lead with no name on file (never throws). */
const NO_NAME_PLACEHOLDER = "(no name on file)";

/**
 * Mask a name for the first-adoption interstitial: each word keeps only its
 * first letter, with the rest replaced by stars.
 *
 * The star count is rounded UP to the nearest even number (remaining letters
 * after the first, e.g. "Sutherland"'s 9, becomes 10) so the exact remaining
 * letter count — specifically its parity — is never disclosed as a side
 * channel. Showing one extra star costs nothing and removes that one bit of
 * information a stranger could use to narrow down who this is.
 *
 * Pure: no I/O, so it is fully unit-testable without a database.
 */
export function maskName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return NO_NAME_PLACEHOLDER;

  return trimmed
    .split(/\s+/)
    .map((word) => {
      const remaining = word.length - 1;
      const stars = remaining + (remaining % 2); // round up to even
      return word[0] + "*".repeat(stars);
    })
    .join(" ");
}

/** A `leads` row a signed-in customer may adopt, with the name pre-masked. */
export interface AdoptableCase {
  leadId: string;
  taxYear: string | null;
  maskedName: string;
  capturedAt: string;
}

/** Raw shape of the columns selected from `leads`. */
interface LeadRow {
  id: string;
  tax_year: string | null;
  name: string;
  created_at: string;
}

/**
 * Escape Postgres LIKE/ILIKE metacharacters (`%`, `_`, `\`) so the email is
 * matched literally, never as a wildcard pattern. `ilike` (rather than `eq`)
 * is what makes the match case-folded — `leads.email` is typed at capture and
 * never normalised, so stored casing can differ from the verified address —
 * but an un-escaped pattern would let a verified address that happens to
 * contain `%`/`_` (both valid, if unusual, in an RFC 5321 local part) widen
 * the match to rows never actually captured under that address. Mirrors
 * escapeLikeTerm in lib/admin/search-query.ts, kept local rather than shared
 * because that helper also strips `*` for a human-typed search box — not a
 * concern here, where the value is a verified session's own email.
 */
function escapeForIlike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Find every `leads` row captured under `email`, mapped to the fields a
 * customer is allowed to see — the raw name never escapes this function.
 *
 * `email` MUST be the magic-link-verified address from the caller's session,
 * never a request body/query param a client could set (see module doc). This
 * function performs no such verification; it is a data lookup only.
 *
 * Returns `[]` — never throws — when Supabase is unconfigured or the query
 * errors, matching the rest of this codebase's read-path convention (see
 * lib/live-questions/store.ts `listAnswers`).
 */
export async function findAdoptableCases(
  email: string,
): Promise<readonly AdoptableCase[]> {
  const client = getServiceSupabase();
  if (!client) return [];

  const normalized = email.trim();
  if (!normalized) return [];

  const { data, error } = await client
    .from("leads")
    .select("id, tax_year, name, created_at")
    .ilike("email", escapeForIlike(normalized));

  if (error) {
    // Only the message — never a row, which carries a lead's name/figures.
    console.error("[live-questions] findAdoptableCases failed", error.message);
    return [];
  }

  return ((data ?? []) as LeadRow[]).map((row) => ({
    leadId: String(row.id),
    taxYear: row.tax_year,
    maskedName: maskName(row.name),
    capturedAt: row.created_at,
  }));
}
