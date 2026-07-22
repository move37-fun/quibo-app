/**
 * Admin file access — private-bucket listing + short-lived signed URLs, all via
 * the service-role client (server-only). The two buckets are private (no public
 * access); a signed URL is the only way to read an object, and we keep it short.
 *
 * CIS files: bucket `cis-statements`, pathed `lead_id/token/filename` — enumerated
 * by listing storage (the cis_documents table has no file list). Bank files:
 * bucket `bank-statements`, paths carried in bank_statement_uploads.files jsonb.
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
}

/** List the CIS files uploaded under one lead/token folder in `cis-statements`. */
export async function listCisFiles(
  leadId: string,
  token: string,
): Promise<StoredFile[]> {
  const prefix = `${leadId}/${token}`;
  const { data, error } = await getAdminSupabase()
    .storage.from("cis-statements")
    .list(prefix, { limit: 100 });
  if (error || !data) return [];
  // Storage returns folder entries too; keep only real objects (they have an id).
  return data
    .filter((entry) => entry.id !== null && entry.name)
    .map((entry) => ({ name: entry.name, path: `${prefix}/${entry.name}` }));
}
