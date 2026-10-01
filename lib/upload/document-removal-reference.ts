import "server-only";
import { createHash } from "node:crypto";

/** Stable across CIS manifest reindexing; never exposes the storage path. */
export function documentRemovalReference(
  token: string,
  targetId: string,
  path: string,
): string {
  return createHash("sha256")
    .update(token)
    .update("\0remove\0")
    .update(targetId)
    .update("\0")
    .update(path)
    .digest("base64url");
}
