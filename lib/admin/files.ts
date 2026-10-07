/**
 * Admin file access — private-bucket listing + short-lived signed URLs, all via
 * the service-role client (server-only). The two buckets are private (no public
 * access); a signed URL is the only way to read an object, and we keep it short.
 *
 * CIS files: bucket `cis-statements`, pathed `lead_id/token/filename`. Since 1 Sep 2026
 * `cis_documents` carries a `files` jsonb of its own (same shape as
 * bank_statement_uploads.files), so listing storage below remains the source of truth
 * only for rows written before that column — an empty array marks those; see
 * lib/cis-documents/parse-target.ts for the resolver that prefers the jsonb and falls
 * back to this listing. Bank files: bucket `bank-statements`, paths carried in
 * bank_statement_uploads.files jsonb.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";

/** Buckets an admin may read. A hard allowlist so the signed-URL route can't be pointed elsewhere. */
export const ADMIN_BUCKETS = ["cis-statements", "bank-statements"] as const;
export type AdminBucket = (typeof ADMIN_BUCKETS)[number];

export function isAdminBucket(value: string): value is AdminBucket {
  return (ADMIN_BUCKETS as readonly string[]).includes(value);
}

/** A short-lived signed URL for one object, or null on error. Default 60s. */
export async function createSignedUrl(
  bucket: AdminBucket,
  path: string,
  expiresIn = 60,
): Promise<string | null> {
  const { data, error } = await getAdminSupabase()
    .storage.from(bucket)
    .createSignedUrl(path, expiresIn);
  if (error || !data) return null;
  return data.signedUrl;
}

export interface StoredFile {
  name: string;
  path: string;
  size?: number;
  type?: string;
}

/** List the CIS files uploaded under one lead/token folder in `cis-statements`. */
export async function listCisFiles(
  leadId: string,
  token: string,
): Promise<StoredFile[]> {
  // New uploads have immutable nested paths. Only committed metadata may expose
  // them; bucket-only listing remains the fallback for historical flat uploads.
  const { data: row, error: manifestError } = await getAdminSupabase()
    .from("cis_documents")
    .select("files, manifest_locked")
    .eq("lead_id", leadId)
    .eq("upload_token", token)
    .maybeSingle();
  if (manifestError) return [];
  if (
    Array.isArray(row?.files) &&
    (row.files.length > 0 || row.manifest_locked)
  ) {
    return (
      row.files
        .filter(
          (file: StoredFile) =>
            typeof file.path === "string" && typeof file.name === "string",
        )
        // Keep display metadata; hashes and other upload fields stay server-side.
        .map((file: StoredFile) => ({
          name: file.name,
          path: file.path,
          size: typeof file.size === "number" ? file.size : undefined,
          type: typeof file.type === "string" ? file.type : undefined,
        }))
    );
  }
  const prefix = `${leadId}/${token}`;
  const { data, error } = await getAdminSupabase()
    .storage.from("cis-statements")
    .list(prefix, { limit: 100 });
  if (error || !data) return [];
  // Storage returns folder entries too; keep only real objects (they have an id).
  return (
    data
      .filter((entry) => entry.id !== null && entry.name)
      // Historical uploads have no manifest metadata; the storage object supplies it.
      .map((entry) => ({
        name: entry.name,
        path: `${prefix}/${entry.name}`,
        size:
          typeof entry.metadata?.size === "number"
            ? entry.metadata.size
            : undefined,
        type:
          typeof entry.metadata?.mimetype === "string"
            ? entry.metadata.mimetype
            : undefined,
      }))
  );
}
