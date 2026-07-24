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
 * CIS import paths keep working; the tax-identity validators (UTR / NI) and the SA100
 * page TR 1 personal-details validators (name / DOB / address / postcode / phone /
 * employer ref) are CIS-specific and defined below.
 */

import { CIS_MAX_AGE_YEARS, CIS_MIN_AGE_YEARS } from "@/config/uploads";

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

// --- SA100 page TR 1 personal-details validators ---------------------------------
// Required identity fields for preparing the SA100/SA103S. Captured fresh (not reused
// from the marketing lead) and encrypted server-side. Same const-arrow style as above.

/** Full name and address are free text — reject only blank/whitespace-only input. */
export const isNonEmptyText = (s: string): boolean => s.trim().length > 0;

// UK postcode shape, tested WITHOUT the internal space (normalise first). Covers the
// standard formats (e.g. "M1 1AA", "SW1A 1AA", "EC1A 1BB") without HMRC's full district
// exclusion list — a shape guard, not a lookup.
export const POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/;

/** Strip whitespace and upper-case a postcode so "sw1a 1aa" validates and stores tidy. */
export const normalisePostcode = (s: string): string =>
  s.replace(/\s+/g, "").toUpperCase();

export const isValidPostcode = (s: string): boolean =>
  POSTCODE_RE.test(normalisePostcode(s));

// Minimal UK phone shape: an optional leading "+" then 9–13 digits, tested after common
// formatting (spaces, dots, dashes, parentheses) is stripped. Deliberately loose — it
// screens typos, not carrier validity. Covers "07…" (11 digits) and "+44 7…" (12).
export const UK_PHONE_RE = /^\+?\d{9,13}$/;

export const isValidUkPhone = (s: string): boolean =>
  UK_PHONE_RE.test(s.trim().replace(/[\s().-]/g, ""));

/**
 * Date of birth as an ISO calendar date ("YYYY-MM-DD", the value an <input type="date">
 * yields). Rejects malformed/rolled-over dates (e.g. 2020-02-30), future dates, and ages
 * outside the plausible CIS_MIN_AGE_YEARS..CIS_MAX_AGE_YEARS window (config/uploads.ts).
 */
export const isValidDob = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Reject non-calendar dates: build at UTC midnight and require an exact round-trip.
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    return false;
  }
  const now = new Date();
  if (dob.getTime() > now.getTime()) return false; // not born yet
  // Whole years elapsed, decrementing if this year's birthday hasn't passed.
  let age = now.getUTCFullYear() - year;
  const monthDelta = now.getUTCMonth() - (month - 1);
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < day)) age--;
  return age >= CIS_MIN_AGE_YEARS && age <= CIS_MAX_AGE_YEARS;
};

/**
 * Employer reference (SA100 front block) is OPTIONAL. Blank ⇒ valid (the subbie has
 * none). If present, HMRC employer/PAYE refs vary in shape, so only bound the length —
 * a loose sanity check, not a format rule.
 */
export const isValidEmployerRef = (s: string): boolean => {
  const trimmed = s.trim();
  return trimmed.length === 0 || trimmed.length <= 30;
};

// Generic, upload-agnostic file helpers — re-exported so CIS call sites (and the
// validation test) can keep importing them from this module.
export {
  type FileLike,
  isAllowedMime,
  sanitiseFilename,
  type UploadFile,
  validateStatementFiles,
} from "@/lib/uploads/files";
