/**
 * Tunable values for the tokenised CIS document upload flow.
 *
 * Single source of truth for the link TTL and the statement-file constraints, shared
 * by the client guard (components/cis-documents/CisUploadForm.tsx) and the server
 * re-validation (app/api/cis-documents/submit/route.ts + lib/cis-documents/store.ts),
 * so the two can never drift.
 */

/** Link validity window — how long a minted upload link stays usable. */
export const UPLOAD_TOKEN_TTL_HOURS = 72;

/** Per-file size cap, in megabytes. */
export const MAX_STATEMENT_FILE_MB = 15;

/** CIS statements are a PDF or a phone photo — nothing else is accepted. */
export const ALLOWED_STATEMENT_MIME = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

/** Maximum number of statement files per submission. */
export const MAX_STATEMENT_FILES = 8;

/**
 * Aggregate size ceiling per submission, in megabytes. 8 × 15MB = 120MB could exceed
 * the Cloudflare Workers request-body cap (~100MB), so we bound the total below it.
 */
export const MAX_STATEMENT_TOTAL_MB = 90;
