import { describe, expect, it } from "vitest";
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

  it("refuses a MIME type outside the upload allowlist", () => {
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
