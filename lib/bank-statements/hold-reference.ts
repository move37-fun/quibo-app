import "server-only";
import { createHash } from "node:crypto";

/** Opaque, deterministic handle for one file within one token journey. */
export function holdReference(
  token: string,
  batchId: string,
  fileIndex: number,
): string {
  return createHash("sha256")
    .update(token)
    .update("\0")
    .update(batchId)
    .update("\0")
    .update(String(fileIndex))
    .digest("base64url");
}
