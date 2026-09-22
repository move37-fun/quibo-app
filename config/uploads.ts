/**
 * Tunable values for the tokenised CIS document upload flow.
 *
 * Single source of truth for the link TTL and the statement-file constraints, shared
 * by the client guard (components/cis-documents/CisUploadForm.tsx) and the server
 * re-validation (app/api/cis-documents/submit/route.ts + lib/cis-documents/store.ts),
 * so the two can never drift.
 */

import {
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";

/** Link validity window — how long a minted upload link stays usable. */
// 2026-07-20: widened 72h → 336h (14 days) so First-20 WhatsApp links survive a slow reply cycle.
// 2026-08-28: widened 336h → 2160h (90 days) for the Facebook lead-form automation, where
// the link is the ONLY route back into the journey and subbies reply slowly. Safe to widen
// only because revocation landed in the same change (cis_documents.revoked_at) — without an
// off-switch this would make every minted link a 90-day capability we could not withdraw.
export const UPLOAD_TOKEN_TTL_HOURS = 2160;

/**
 * The same window in whole days, for the copy that has to state it.
 *
 * ⛔ DERIVED, NOT TYPED OUT, BECAUSE THE TYPED-OUT VERSION WENT WRONG TWICE. Every
 * expired-link screen used to say "these links only last a few days", which was true
 * at 72h and survived both widenings above untouched: by the time the window reached
 * 2160h the product was telling subbies their link had lasted a few days when it had
 * lasted three months. Both widenings are recorded in the comment above, and neither
 * prompted anyone to look at the sentence. Reading the number from here means the
 * next change to the TTL moves the copy with it.
 */
export const UPLOAD_TOKEN_TTL_DAYS = Math.round(UPLOAD_TOKEN_TTL_HOURS / 24);

/**
 * Plausible age bounds for a CIS subcontractor's date of birth (SA100 box 1). Used by the
 * shared DOB validator (lib/cis-documents/validation.ts) to reject a mistyped or nonsensical
 * date on both the client form and the server route. Tunable — a working subbie sits well
 * inside this window; the check only screens out obvious errors, not edge-case retirees.
 */
export const CIS_MIN_AGE_YEARS = 16;
export const CIS_MAX_AGE_YEARS = 100;

/** Per-file size cap, in megabytes. */
export const MAX_STATEMENT_FILE_MB = 15;

/**
 * What a NEW upload may be. PDF only — nothing else is accepted.
 *
 * ⚠️ NARROWED FROM PDF-OR-PHOTO ON 22 SEP 2026 (Gabriel: "Remove all references to
 * accepting photo uploads. Accept PDF documents only."). Every uploader's `accept`
 * attribute and the server-side re-validation in lib/uploads/files.ts both read this
 * one list, so the client hint and the server's refusal cannot drift.
 *
 * ⛔ THIS IS NOT THE LIST THE PARSER USES — see PARSABLE_STATEMENT_MIME below. Photos
 * uploaded before this narrowing are still sitting in the buckets, and a subbie who
 * sent one is entitled to have it read.
 */
export const ALLOWED_STATEMENT_MIME = ["application/pdf"] as const;

/**
 * What the parse transport can still READ, which is deliberately wider than what we
 * will now ACCEPT.
 *
 * ⛔ THE TWO LISTS MUST NOT BE COLLAPSED BACK INTO ONE. Narrowing intake is a decision
 * about the next upload; it says nothing about the documents already in
 * `cis-statements` and `bank-statements`. Pointing lib/anthropic/document-block.ts at
 * the intake list would make every photo a subbie already sent unparseable — the file
 * stays in the bucket, the pipeline refuses it as an unsupported type, and the failure
 * reads as "we could not read your document" for a document that was fine when it
 * arrived and that we asked them for.
 *
 * Drop a media type from here only once nothing stored carries it.
 */
export const PARSABLE_STATEMENT_MIME = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

/**
 * Maximum number of statement files per submission — the CIS document flow's cap.
 * Bank statements use MAX_BANK_STATEMENT_FILES instead (see below); the two are split
 * because they collect different things.
 *
 * RAISED FROM 8 to 24 on 2 Sep 2026: 8 rejected a full tax year outright, which is the
 * ordinary case, not an edge one — a subbie gets a CIS statement per month FROM EVERY
 * CONTRACTOR they work for. So 12 would only move the wall one contractor along, which
 * is why this is not simply matched to MAX_BANK_STATEMENT_FILES: bank statements are
 * capped by the calendar (a tax year spans thirteen monthly statements, because it
 * touches April twice), CIS statements are capped by the calendar TIMES the number of
 * contractors. 24 covers two contractors for a year.
 *
 * The count is not the real bound in any case — MAX_STATEMENT_TOTAL_MB is, and a CIS
 * statement is a single page (well under a megabyte), so 24 of them sit far below the
 * 90MB ceiling. Raise the count again if a subbie turns up with three contractors;
 * the aggregate check is what keeps the request inside the Workers body limit.
 */
export const MAX_STATEMENT_FILES = 24;

/**
 * Bank-statement flow cap. Aaron (accountant) needs a full tax year, so this is higher
 * than the CIS cap. Kept separate so raising it never loosens the CIS flow. The
 * MAX_STATEMENT_TOTAL_MB ceiling still bounds the payload: realistic monthly statements
 * are a few MB each, so a full year sits well under 90MB.
 *
 * ⚠️ THIRTEEN, NOT TWELVE, AND THAT IS NOT AN OFF-BY-ONE (Rich, 2026-09-11). A UK tax
 * year runs 6 April to 5 April, so it TOUCHES APRIL TWICE: a subbie whose statements
 * run calendar-month needs the April at each end to cover 6 April and 5 April, which is
 * thirteen documents for twelve months of trading. At twelve the thirteenth was refused
 * with "Please attach no more than 12 files", and the honest fix for a subbie reading
 * that is to drop one of the two Aprils, losing real transactions from the return.
 */
export const MAX_BANK_STATEMENT_FILES = 13;

/**
 * Credit-card-statement cap, on page 5 alongside bank statements (Rich, 2026-09-04:
 * "and c[redit] card if they use also/instead"). Same calendar bound as
 * MAX_BANK_STATEMENT_FILES, including the two-Aprils reason for thirteen written out
 * there, kept as its own constant rather than reusing that one so the two can move
 * independently if a real subbie ever needs more of one than the other. A card
 * statement is monthly and dated like a bank one, so the tax year splits its April
 * exactly the same way.
 *
 * ⚠️ Raising this changes MAX_PIPELINE_STEPS_PER_BATCH's derivation in
 * config/auto-pipeline.ts. That ceiling assumes a batch holds at most
 * MAX_BANK_STATEMENT_FILES + MAX_CARD_STATEMENT_FILES statements, and it DERIVES from
 * both constants rather than restating a number, so it follows on its own.
 */
export const MAX_CARD_STATEMENT_FILES = 13;

/**
 * How many accounts the statement form will stack on the page at once (Rich,
 * 2026-09-11: an "add account" button on the form, instead of a page after it).
 *
 * ⚠️ THIS IS NOT A UI PREFERENCE, IT IS THE PIPELINE'S CEILING WEARING A UI HAT. One
 * account is ONE BATCH and one POST, so N accounts is N batches, and
 * MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY (config/auto-pipeline.ts) is 3. The batch past
 * that ceiling still STORES: it is refused at its first pipeline hop, which fires an
 * ops alert (a billed SMS) and leaves it for the admin fallback to run by hand. Nothing
 * is lost, but nothing is automatic either.
 *
 * Before the add button, reaching a fourth account meant four deliberate round trips
 * through the success panel, so it effectively never happened. An inline button makes
 * it one click, which is exactly why the bound has to be stated here rather than left
 * to chance. Raise this ONLY together with MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY, and
 * with the per-lead parse spend that implies (each batch is up to
 * MAX_PIPELINE_STEPS_PER_BATCH paid model calls).
 *
 * It bounds ONE sitting, not a lead: the success panel still offers another round, and
 * the tokenised upload page can be revisited, both of which were already true.
 */
export const MAX_ACCOUNTS_PER_SUBMISSION = 3;

/**
 * Aggregate size ceiling per submission, in megabytes. Bounds the request below the
 * Cloudflare Workers request-body cap (~100MB) for BOTH flows: 8 × 15MB (CIS) and
 * 13 × 15MB (bank) both exceed it in the worst case, so the total-size check — not the
 * file count — is what keeps a submission inside the body limit. That is also why
 * raising the file counts is safe on its own: THIS is the real bound, and it did not
 * move.
 *
 * ⚠️ MUST be checked against the COMBINED bytes of every family in one submission, via
 * `validateCombinedTotalSize` (lib/uploads/files.ts) — NOT satisfied by calling
 * `validateStatementFiles` once per family. A mixed bank+card batch calls that function
 * TWICE (once per family, each against its own file-count cap), and each call sums
 * only the array it was handed: 90MB of bank files plus 90MB of card files each pass
 * their own call while the actual combined total — up to ~180MB — blows straight past
 * the ~100MB platform limit this constant exists to stay under. See
 * lib/bank-statements/store.ts's validatePayload and the submit route's pre-check,
 * which both call validateCombinedTotalSize in addition to the per-family calls.
 */
export const MAX_STATEMENT_TOTAL_MB = 90;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Render an ISO date as the long UK form a subbie reads: "6 April 2025". */
function ukLongDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * The tax-year window every uploaded document must cover, as customer-facing copy.
 *
 * ⛔ DERIVED, NOT TYPED OUT, FOR THE SAME REASON AS UPLOAD_TOKEN_TTL_DAYS ABOVE. This
 * sentence was hand-written in three separate components before 22 Sep 2026
 * (StatementUploadForm, CisStatementUploadForm, and twice in PrepareReturnForm), so
 * the form year could move in config/hmrc-boxes.ts while three screens went on naming
 * the old one. Reading SA103S_TAX_YEAR_START/END means the next form-year bump carries
 * the copy with it.
 *
 * ⚠️ An EN dash would be wrong here and a hyphen is not a range: this is prose, so it
 * reads "to". Use STATEMENT_PERIOD_RANGE below for a compact heading, which is the one
 * place a range mark is right.
 */
export const STATEMENT_PERIOD_LABEL = `${ukLongDate(SA103S_TAX_YEAR_START)} to ${ukLongDate(SA103S_TAX_YEAR_END)}`;

/**
 * The same window as a compact RANGE, for a heading rather than a sentence.
 *
 * ⚠️ EN DASH (–), NOT AN EM DASH AND NOT A HYPHEN. A date range takes an en dash; the
 * repo's `check:no-em-dash` guard deliberately leaves it alone for exactly this case.
 * Two constants rather than one because the two renderings are genuinely different
 * typography for one fact, and both must still move when the form year does.
 */
export const STATEMENT_PERIOD_RANGE = `${ukLongDate(SA103S_TAX_YEAR_START)} – ${ukLongDate(SA103S_TAX_YEAR_END)}`;
