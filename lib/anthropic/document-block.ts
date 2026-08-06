/**
 * Turn stored statement bytes into one Anthropic content block.
 *
 * Pure: no network, no secrets, no SDK import — so it is cheap to test exhaustively
 * and the size rule below cannot drift from the code that enforces it.
 *
 * WHY THERE IS A CEILING AT ALL. A batch can hold 12 files of 15MB each (90MB
 * aggregate, config/uploads.ts), while the Messages API caps a request at 32MB — and
 * base64 inflates a payload by roughly a third, so a 15MB PDF crosses the wire as
 * ~20MB. A whole batch therefore cannot be one request, which is why the route sends
 * one document per request and chains the results afterwards.
 *
 * AN OVERSIZE FILE IS REFUSED, NEVER TRUNCATED OR SPLIT. A partial statement handed
 * to a completeness gate is the one input that could reconcile while genuinely missing
 * transactions: the arithmetic would close over the lines that survived. Failing loudly
 * is the only safe direction.
 */

import { ALLOWED_STATEMENT_MIME } from "@/config/uploads";

/**
 * Largest RAW file we will encode and send, in bytes.
 *
 * Set from the per-file upload cap (15MB) rather than derived from the 32MB request
 * cap, because the upload flow already refuses anything larger — so this is a
 * belt-and-braces restatement, not a second, looser limit. Encoded worst case is
 * ~20MB, comfortably inside 32MB with room for the prompt and schema.
 */
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

/** The two content-block shapes the API accepts for our three allowed MIME types. */
export type StatementBlock =
  | {
      type: "document";
      source: {
        type: "base64";
        media_type: "application/pdf";
        data: string;
      };
    }
  | {
      type: "image";
      source: {
        type: "base64";
        media_type: "image/jpeg" | "image/png";
        data: string;
      };
    };

export type BuildBlockResult =
  | { ok: true; block: StatementBlock }
  | { ok: false; error: string };

const ALLOWED: ReadonlySet<string> = new Set(ALLOWED_STATEMENT_MIME);

/**
 * Encode one stored file as a content block, or explain why it cannot be sent.
 *
 * Error strings are operator-facing diagnostics and never contain file contents.
 */
export function buildStatementBlock(
  bytes: Uint8Array,
  mime: string,
): BuildBlockResult {
  if (!ALLOWED.has(mime)) {
    return { ok: false, error: `Unsupported file type: ${mime}` };
  }

  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      error: `File too large to parse (${bytes.byteLength} bytes, limit ${MAX_DOCUMENT_BYTES}).`,
    };
  }

  // Buffer.from(...).toString("base64") emits one unbroken line. The API rejects a
  // payload containing newlines, so do not swap this for a wrapping encoder.
  const data = Buffer.from(bytes).toString("base64");

  if (mime === "application/pdf") {
    return {
      ok: true,
      block: {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data },
      },
    };
  }

  return {
    ok: true,
    block: {
      type: "image",
      source: {
        type: "base64",
        media_type: mime as "image/jpeg" | "image/png",
        data,
      },
    },
  };
}
