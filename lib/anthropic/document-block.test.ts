import { describe, expect, it } from "vitest";
import {
  ALLOWED_STATEMENT_MIME,
  PARSABLE_STATEMENT_MIME,
} from "@/config/uploads";
import {
  buildStatementBlock,
  MAX_DOCUMENT_BYTES,
} from "@/lib/anthropic/document-block";

const bytes = (n: number): Uint8Array => new Uint8Array(n).fill(65);

describe("buildStatementBlock", () => {
  it("sends a PDF as a document block", () => {
    const result = buildStatementBlock(bytes(4), "application/pdf");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("document");
    expect(result.block.source.media_type).toBe("application/pdf");
    expect(result.block.source.type).toBe("base64");
  });

  it("sends a JPEG as an image block", () => {
    const result = buildStatementBlock(bytes(4), "image/jpeg");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("image");
    expect(result.block.source.media_type).toBe("image/jpeg");
  });

  // ⛔ THE POINT OF PARSABLE_STATEMENT_MIME, ASSERTED AGAINST BOTH LISTS AT ONCE.
  // Intake narrowed to PDF on 22 Sep 2026; the parser deliberately did not. Repointing
  // document-block.ts at ALLOWED_STATEMENT_MIME reads like removing a redundant second
  // list, and would make every photo already sitting in the buckets unparseable — a
  // document the subbie sent when we asked for it, reported back as one we could not
  // read. Naming both constants here is what makes that edit fail a test rather than
  // silently orphan stored files.
  it("still parses a media type intake no longer accepts", () => {
    expect(ALLOWED_STATEMENT_MIME).not.toContain("image/jpeg");
    expect(PARSABLE_STATEMENT_MIME).toContain("image/jpeg");
    expect(buildStatementBlock(bytes(4), "image/jpeg").ok).toBe(true);
  });

  it("sends a PNG as an image block", () => {
    const result = buildStatementBlock(bytes(4), "image/png");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.type).toBe("image");
  });

  it("base64-encodes the bytes without newlines", () => {
    // A newline in the payload is rejected by the API. Encode 200 bytes, which is
    // past the 76-char wrap point some encoders insert.
    const result = buildStatementBlock(bytes(200), "application/pdf");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.source.data).not.toContain("\n");
    expect(result.block.source.data).toBe(
      Buffer.from(bytes(200)).toString("base64"),
    );
  });

  // "parsable", not "upload": the two lists diverged on 22 Sep 2026, and this one
  // has always been about what the transport can encode.
  it("refuses a MIME type outside the parsable allowlist", () => {
    const result = buildStatementBlock(bytes(4), "text/html");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/type/i);
  });

  it("refuses a file whose encoded payload exceeds the ceiling, rather than truncating", () => {
    // The check is on RAW size (bytes.byteLength), not encoded. Raw ≤ 15MB implies
    // encoded ≤ ~20MB (base64 inflates by ~33%), which leaves headroom below 32MB.
    const tooBig = bytes(MAX_DOCUMENT_BYTES + 1);
    const result = buildStatementBlock(tooBig, "application/pdf");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/too large/i);
  });

  it("leaves headroom below the API's 32MB request cap", () => {
    // base64 inflates by ~33%, and the block is not the only thing in the request.
    // Encoded worst case must sit clear of 32MB.
    expect(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4).toBeLessThan(
      32 * 1024 * 1024,
    );
  });
});
