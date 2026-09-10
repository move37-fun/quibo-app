/**
 * Tunable values for the tokenised CIS document upload flow.
 *
 * Single source of truth for the link TTL and the statement-file constraints, shared
 * by the client guard (components/cis-documents/CisUploadForm.tsx) and the server
 * re-validation (app/api/cis-documents/submit/route.ts + lib/cis-documents/store.ts),
 * so the two can never drift.
 */

/** Link validity window — how long a minted upload link stays usable. */
// 2026-07-20: widened 72h → 336h (14 days) so First-20 WhatsApp links survive a slow reply cycle.
// 2026-08-28: widened 336h → 2160h (90 days) for the Facebook lead-form automation, where
// the link is the ONLY route back into the journey and subbies reply slowly. Safe to widen
// only because revocation landed in the same change (cis_documents.revoked_at) — without an
// off-switch this would make every minted link a 90-day capability we could not withdraw.
export const UPLOAD_TOKEN_TTL_HOURS = 2160;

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

/** CIS statements are a PDF or a phone photo — nothing else is accepted. */
export const ALLOWED_STATEMENT_MIME = [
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
 * capped by the calendar (there are only twelve months), CIS statements are capped by
 * the calendar TIMES the number of contractors. 24 covers two contractors for a year.
 *
 * The count is not the real bound in any case — MAX_STATEMENT_TOTAL_MB is, and a CIS
 * statement is a single page (well under a megabyte), so 24 of them sit far below the
 * 90MB ceiling. Raise the count again if a subbie turns up with three contractors;
 * the aggregate check is what keeps the request inside the Workers body limit.
 */
export const MAX_STATEMENT_FILES = 24;

/**
 * Bank-statement flow cap. Aaron (accountant) needs a full tax year — 12 monthly
 * statements — so this is higher than the CIS cap. Kept separate so raising it never
 * loosens the CIS flow. The MAX_STATEMENT_TOTAL_MB ceiling still bounds the payload:
 * realistic monthly statements are a few MB each, so 12 sit well under 90MB.
 */
export const MAX_BANK_STATEMENT_FILES = 12;

/**
 * Credit-card-statement cap, on page 5 alongside bank statements (Rich, 2026-09-04:
 * "and c[redit] card if they use also/instead"). Same calendar bound as
 * MAX_BANK_STATEMENT_FILES — twelve monthly statements is a full tax year — kept as its
 * own constant rather than reusing that one so the two can move independently if a real
 * subbie ever needs more of one than the other.
 *
 * ⚠️ Raising this changes MAX_PIPELINE_STEPS_PER_BATCH's derivation in
 * config/auto-pipeline.ts, which must move in the SAME commit — that ceiling assumes a
 * batch holds at most MAX_BANK_STATEMENT_FILES + MAX_CARD_STATEMENT_FILES statements.
 */
export const MAX_CARD_STATEMENT_FILES = 12;

/**
 * Aggregate size ceiling per submission, in megabytes. Bounds the request below the
 * Cloudflare Workers request-body cap (~100MB) for BOTH flows: 8 × 15MB (CIS) and
 * 12 × 15MB (bank) both exceed it in the worst case, so the total-size check — not the
 * file count — is what keeps a submission inside the body limit.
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
