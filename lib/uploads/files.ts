/**
 * Shared, upload-agnostic file helpers.
 *
 * Plain, framework-agnostic TS (no "use client" / "server-only") so client forms and
 * server routes import the exact same rules — validation cannot drift. Used by both the
 * CIS document flow (lib/cis-documents/*) and the bank-statement upload flow
 * (lib/bank-statements/*); neither the filename sanitiser nor the size/MIME checks are
 * specific to CIS, so they live here rather than in one feature's module.
 *
 * The client guard is a courtesy; the server always re-validates and is authoritative.
 */

import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
  MAX_STATEMENT_TOTAL_MB,
} from "@/config/uploads";

const MIME_SET: ReadonlySet<string> = new Set(ALLOWED_STATEMENT_MIME);

export const isAllowedMime = (mime: string): boolean => MIME_SET.has(mime);

/**
 * Make a storage-safe object name from a user-supplied filename. Drops any directory
 * components, then collapses anything outside [A-Za-z0-9._-] (control chars, spaces,
 * path tricks like "..") to a single dash, so the value can never escape the
 * `{lead_id}/{batch}/` prefix. Bounds the length; falls back to a generic name if
 * nothing usable remains.
 */
export function sanitiseFilename(name: string): string {
  const segments = name.split(/[\\/]/); // drop any directory components
  const base = (segments.at(-1) ?? name)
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
 * Which real-world account a bank-statement-flow file came from. The upload form's zone
 * the file was dropped in IS its family — chosen over a per-file client tag because it is
 * one decision per submission rather than N, and because a batch still carries only one
 * `accountLabel`/period for the whole thing, which cannot describe a mixed batch on its own.
 *
 * Named (and valued) to MATCH `StatementSourceType` in lib/bank-statements/parsed-store.ts
 * — the column Task 7 added on `parsed_statements` for exactly this discriminator — rather
 * than re-declaring an equivalent type under a different name. Not imported from there:
 * that module is a downstream parse-layer concern and this one is upload-agnostic (the CIS
 * flow shares it too), so re-declaring the same literal union here avoids a bad-direction
 * dependency while keeping the two names and values identical for whoever wires the parse
 * step to read this field (a later task).
 *
 * Optional on `UploadFile` because the CIS document flow shares this module and has no
 * such distinction — only the bank-statement store reads this field.
 */
export type StatementSourceType = "bank" | "credit_card";

/**
 * A file to store, decoupled from the browser `File` type so the stores stay portable
 * (the server route reads bytes off the multipart body into this shape).
 */
export interface UploadFile {
  name: string;
  type: string;
  size: number;
  bytes: Uint8Array;
  /** See StatementSourceType. Bank-statement-flow only; absent files default to "bank". */
  sourceType?: StatementSourceType;
}

/**
 * Validate a set of statement files against config/uploads.ts. Returns a friendly,
 * non-sensitive error string, or null when every file passes. Works on the browser
 * `File` type and on any { name, size, type } shape. Wording is deliberately generic
 * ("statement") so it reads correctly for both CIS and bank-statement uploads.
 *
 * `maxFiles` defaults to the CIS cap (MAX_STATEMENT_FILES); the bank-statement flow
 * passes MAX_BANK_STATEMENT_FILES so it can accept a full tax year without loosening
 * CIS. Per-file and total-size limits are shared by both flows and not parameterised.
 */
export function validateStatementFiles(
  files: readonly FileLike[],
  maxFiles: number = MAX_STATEMENT_FILES,
): string | null {
  if (files.length === 0) return "Please attach at least one statement.";
  if (files.length > maxFiles) {
    return `Please attach no more than ${maxFiles} files.`;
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

/**
 * Check ONLY the aggregate size ceiling, across a combined set of files that may have
 * already been validated in SEPARATE calls to `validateStatementFiles` (one per
 * StatementSourceType — see lib/bank-statements/store.ts's validatePayload).
 *
 * Why this exists as its own function rather than trusting the per-family calls: each
 * call to `validateStatementFiles` sums only the array IT was handed, so two families
 * can each sit comfortably under MAX_STATEMENT_TOTAL_MB while their COMBINED bytes —
 * what actually crosses the wire in one POST — exceed it. A batch with 90MB of bank
 * files and 90MB of card files would pass both per-family calls and still blow past
 * the ~100MB Cloudflare Workers request-body cap this ceiling exists to stay under,
 * failing the whole request at the edge with no useful error reaching the client.
 * Callers that validate more than one family must call this too, over the UNION of
 * every family's files, in addition to (not instead of) the per-family calls above.
 */
export function validateCombinedTotalSize(
  files: readonly FileLike[],
): string | null {
  const totalBytes = MAX_STATEMENT_TOTAL_MB * 1024 * 1024;
  const sum = files.reduce((acc, file) => acc + file.size, 0);
  if (sum > totalBytes) {
    return `Your files add up to too much — keep the total under ${MAX_STATEMENT_TOTAL_MB}MB.`;
  }
  return null;
}

/**
 * A file size for display: "18 KB", "2.4 MB".
 *
 * Shared so the pre-submit list (what you are about to send) and CaseDocuments
 * (what you have already sent) cannot drift — the two sit inches apart on the
 * dashboard, and two roundings of the same number reads as a bug.
 *
 * Rounded, not exact: this is reassurance that the right file was attached, never
 * an audit figure. Uses 1024, matching the MB limits enforced above, so a file the
 * validator calls 15MB is not displayed as 15.7MB.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
