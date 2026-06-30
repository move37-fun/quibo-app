/**
 * Shared validators for the CIS document upload flow.
 *
 * Plain, framework-agnostic TS (no "use client" / "server-only") so the client form
 * (components/cis-documents/CisUploadForm.tsx) and the server route
 * (app/api/cis-documents/submit/route.ts) import the exact same rules — client and
 * server validation cannot drift. The client guard is a courtesy; the server always
 * re-validates and is authoritative.
 */

import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
  MAX_STATEMENT_TOTAL_MB,
} from "@/config/uploads";

// UTR: 10 digits.
// TODO(gabriel): confirm the UTR format / check-digit rule against current HMRC
// guidance before tightening beyond a length check.
export const UTR_RE = /^\d{10}$/;

// NINO: 2 letters, 6 digits, 1 suffix letter A–D (simplified per spec — does not reject
// the handful of disallowed prefixes/combinations HMRC also excludes).
export const NINO_RE = /^[A-Z]{2}\d{6}[A-D]$/;

/** Strip whitespace and upper-case a NINO so "ab 12 34 56 c" validates. */
export const normaliseNino = (s: string): string => s.replace(/\s+/g, "").toUpperCase();

export const isValidUtr = (s: string): boolean => UTR_RE.test(s.trim());

export const isValidNino = (s: string): boolean => NINO_RE.test(normaliseNino(s));

const MIME_SET: ReadonlySet<string> = new Set(ALLOWED_STATEMENT_MIME);

export const isAllowedMime = (mime: string): boolean => MIME_SET.has(mime);

/**
 * Make a storage-safe object name from a user-supplied filename. Drops any directory
 * components, then collapses anything outside [A-Za-z0-9._-] (control chars, spaces,
 * path tricks like "..") to a single dash, so the value can never escape the
 * `{lead_id}/{upload_token}/` prefix. Bounds the length; falls back to a generic name
 * if nothing usable remains.
 */
export function sanitiseFilename(name: string): string {
  const base = name
    .split(/[\\/]/) // drop any directory components
    .pop()!
    .replace(/[^A-Za-z0-9._-]+/g, "-") // control chars, spaces, anything exotic -> dash
    .replace(/^[.-]+/, "") // no leading dots/dashes (e.g. "..", ".hidden")
    .replace(/-+/g, "-")
    .slice(0, 120);
  return base.length > 0 ? base : "statement";
}

/** A minimal file shape — matches the browser `File` and any server equivalent. */
export interface FileLike {
  name: string;
  size: number;
  type: string;
}

/**
 * Validate a set of statement files against config/uploads.ts. Returns a friendly,
 * non-sensitive error string, or null when every file passes. Works on the browser
 * `File` type and on any { name, size, type } shape.
 */
export function validateStatementFiles(files: readonly FileLike[]): string | null {
  if (files.length === 0) return "Please attach at least one CIS statement.";
  if (files.length > MAX_STATEMENT_FILES) {
    return `Please attach no more than ${MAX_STATEMENT_FILES} files.`;
  }

  const perFileBytes = MAX_STATEMENT_FILE_MB * 1024 * 1024;
  const totalBytes = MAX_STATEMENT_TOTAL_MB * 1024 * 1024;
  let sum = 0;

  for (const file of files) {
    if (!isAllowedMime(file.type)) {
      return "Files must be a PDF, JPG or PNG.";
    }
    if (file.size > perFileBytes) {
      return `Each file must be ${MAX_STATEMENT_FILE_MB}MB or smaller.`;
    }
    sum += file.size;
  }

  if (sum > totalBytes) {
    return `Your files add up to too much — keep the total under ${MAX_STATEMENT_TOTAL_MB}MB.`;
  }
  return null;
}
