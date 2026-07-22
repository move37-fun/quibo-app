/**
 * Shared validators for the CIS document upload flow.
 *
 * Plain, framework-agnostic TS (no "use client" / "server-only") so the client form
 * (components/cis-documents/CisUploadForm.tsx) and the server route
 * (app/api/cis-documents/submit/route.ts) import the exact same rules — client and
 * server validation cannot drift. The client guard is a courtesy; the server always
 * re-validates and is authoritative.
 *
 * The generic file helpers (filename sanitiser, size/MIME validation, the FileLike /
 * UploadFile shapes) live in lib/uploads/files.ts and are re-exported here so existing
 * CIS import paths keep working; only the tax-identity validators (UTR / NI) are
 * CIS-specific and defined below.
 */

// UTR: 10 digits.
// TODO(gabriel): confirm the UTR format / check-digit rule against current HMRC
// guidance before tightening beyond a length check.
export const UTR_RE = /^\d{10}$/;

// NINO: 2 letters, 6 digits, 1 suffix letter A–D (simplified per spec — does not reject
// the handful of disallowed prefixes/combinations HMRC also excludes).
export const NINO_RE = /^[A-Z]{2}\d{6}[A-D]$/;

/** Strip whitespace and upper-case a NINO so "ab 12 34 56 c" validates. */
export const normaliseNino = (s: string): string =>
  s.replace(/\s+/g, "").toUpperCase();

export const isValidUtr = (s: string): boolean => UTR_RE.test(s.trim());

export const isValidNino = (s: string): boolean =>
  NINO_RE.test(normaliseNino(s));

// Generic, upload-agnostic file helpers — re-exported so CIS call sites (and the
// validation test) can keep importing them from this module.
export {
  type FileLike,
  isAllowedMime,
  sanitiseFilename,
  type UploadFile,
  validateStatementFiles,
} from "@/lib/uploads/files";
