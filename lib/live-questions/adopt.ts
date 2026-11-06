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
 *    and never read from a request.
 *
 *    THIS IS THE ONLY THING STANDING BETWEEN THIS FUNCTION AND CASE
 *    ENUMERATION, AND IT IS NOT ENFORCED HERE. `findAdoptableCases` takes a
 *    plain `string` and queries `leads` by whatever it is given — it has no
 *    session to check and performs no verification of its own; it trusts its
 *    caller completely. A caller that passes an attacker-supplied address
 *    (a route param, a query string, a request body field) turns this
 *    function into exactly the enumeration primitive it must never be. There
 *    is no branded type or runtime guard enforcing this — the same
 *    doc-comment-as-contract this repo already relies on for
 *    `consent_method` — so review every future caller for this, deliberately:
 *    `email` must be read off the authenticated session (e.g. the Supabase
 *    auth user's own verified `email`), never off anything the client sends.
 * 2. `maskName` is a MITIGATION, not decoration. It cannot prevent a wrong
 *    match; its job is to convert a *silent* disclosure into a *deliberate*
 *    false claim by whoever clicks through a first-adoption interstitial
 *    ("we found a case for J**** S*********, plumber, captured June 2026 —
 *    is this you?").
 */

import "server-only";
import { isTaxRegion, type TaxRegion } from "@/config/tax-rates";
import { requireAdPurchase } from "@/lib/billing/ad-access";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Neutral placeholder for a lead with no name on file (never throws). */
const NO_NAME_PLACEHOLDER = "(no name on file)";

/**
 * Mask a name for the first-adoption interstitial: each word keeps only its
 * first letter, with every remaining character of that word replaced by one
 * star (so "Sutherland", 10 letters, becomes "S" + 9 stars). A one-letter
 * word (an initial, e.g. "J" in "J Sutherland") therefore has no remaining
 * characters and comes through unmasked — deliberately: a single initial
 * carries no identifying information on its own, and masking it further
 * would gain nothing, so the plain rule is left to do that on its own.
 *
 * Pure: no I/O, so it is fully unit-testable without a database.
 */
export function maskName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return NO_NAME_PLACEHOLDER;

  return trimmed
    .split(/\s+/)
    .map((word) => word[0] + "*".repeat(word.length - 1))
    .join(" ");
}

/** A `leads` row a signed-in customer may adopt, with the name pre-masked. */
export interface AdoptableCase {
  leadId: string;
  taxYear: string | null;
  /**
   * Where HMRC treats them as resident, or null when never captured.
   *
   * Carried so recompute can REFUSE a region we hold no signed-off band table
   * for rather than silently computing rest-of-UK bands. Without it the
   * dashboard would hand a Scottish subbie a figure that reconciles against
   * every other box on the form, while the calculator was refusing to estimate
   * for them — see `isSupportedTaxRegion`.
   */
  taxRegion: TaxRegion | null;
  maskedName: string;
  capturedAt: string;
}

/** Raw shape of the columns selected from `leads`. */
interface LeadRow {
  id: string;
  tax_year: string | null;
  tax_region: string | null;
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
 * the match to rows never actually captured under that address.
 *
 * ⚠️ `*` IS DROPPED, NOT ESCAPED, AND THAT IS THE NON-OBVIOUS HALF. PostgREST
 * accepts `*` as a friendlier spelling of `%` and rewrites it BEFORE Postgres
 * sees the pattern, so `\*` is rewritten too and a backslash cannot protect it
 * — see escapeLikeTerm in lib/admin/search-query.ts, which documents the same
 * two layers. Dropping it makes a value containing `*` match nothing rather
 * than everything. `*` is atext-valid in an RFC 5322 local part, so an
 * address can legally contain one — but this fails safe, not dangerously:
 * `findLeadByEmail` reads the non-match as null and falls through to the
 * insert branch (a second lead, not a disclosure), and `findAdoptableCases`
 * returns an empty case list. Neither discloses anything.
 *
 * This function used to omit that strip, on the stated grounds that its only
 * caller passed a verified session's own email. ⛔ THAT REASONING IS VOID: the
 * second caller below takes an UNAUTHENTICATED request body, where
 * `*@*.*` becomes `ilike '%@%.%'` and, with `order created_at desc limit 1`,
 * resolves to the newest lead in the table — a stranger's.
 *
 * Exported for that second caller: `SupabaseLeadStore.findLeadByEmail`
 * (lib/leads/store.ts, Stage 2 "one lead per email") needs the identical
 * ilike/escape pair for the same reason — a POSTed email, matched
 * case-insensitively, must not be treated as a wildcard pattern either.
 *
 * It is now behaviourally identical to `escapeLikeTerm`, which means the two
 * should be consolidated into one shared helper. Deliberately NOT done in the
 * change that closed this hole: that one is a security fix and wants the
 * smallest reviewable diff. Do it as its own pass.
 */
export function escapeForIlike(value: string): string {
  return value.replace(/\*/g, "").replace(/[\\%_]/g, (char) => `\\${char}`);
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
    .select("id, tax_year, tax_region, name, created_at")
    .ilike("email", escapeForIlike(normalized));

  if (error) {
    // Only the message — never a row, which carries a lead's name/figures.
    console.error("[live-questions] findAdoptableCases failed", error.message);
    return [];
  }

  const accessible = await Promise.all(
    ((data ?? []) as LeadRow[]).map(async (row) => ({
      row,
      access: await requireAdPurchase(String(row.id)),
    })),
  );
  return accessible
    .filter(({ access }) => access === "allowed")
    .map(({ row }) => ({
      leadId: String(row.id),
      taxYear: row.tax_year,
      // Validated, never cast: the column is free-form text at the DB level, and
      // an unrecognised value must read as "not captured" rather than smuggle a
      // bogus region past `isSupportedTaxRegion`.
      taxRegion: isTaxRegion(row.tax_region) ? row.tax_region : null,
      maskedName: maskName(row.name),
      capturedAt: row.created_at,
    }));
}
