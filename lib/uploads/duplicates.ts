import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DuplicateFile } from "./duplicate-types";
import type { UploadFile } from "./files";

type Fingerprint = {
  lead_id: string;
  sha256: string;
  bucket: string;
  path: string;
  name: string;
  account_label: string | null;
  received_at: string;
};

export type HashedUpload = UploadFile & { sha256: string };

/** Hash actual server-received bytes, never a client-provided fingerprint. */
async function fingerprint(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Pagination matters: a partial history would silently allow old duplicates. */
async function history(
  client: SupabaseClient,
  table: string,
  columns: string,
  leadId: string,
) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq("lead_id", leadId)
      .order(table === "document_fingerprints" ? "sha256" : "id")
      .range(offset, offset + 499);
    if (error || !data) throw new Error("Duplicate history unavailable");
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

/**
 * Called only after proving ownership. Lazily index older files before comparing
 * the incoming bytes. Size is only a download optimization, never the identity.
 * Fingerprints and storage paths stay server-side; only safe receipts leave.
 */
export async function prepareUniqueFiles<T extends UploadFile>(
  client: SupabaseClient,
  leadId: string,
  files: readonly T[],
): Promise<
  | { ok: true; files: (T & { sha256: string })[]; duplicates: DuplicateFile[] }
  | { ok: false; error: string }
> {
  try {
    const known = (await history(
      client,
      "document_fingerprints",
      "*",
      leadId,
    )) as unknown as Fingerprint[];
    const indexedPaths = new Set(
      known.map((row) => `${row.bucket}:${row.path}`),
    );
    const sizes = new Set(files.map((file) => file.bytes.byteLength));
    const documents = (await history(
      client,
      "documents",
      "id,storage_bucket,storage_path,name,size_bytes,sha256,uploaded_at,removed_at",
      leadId,
    )) as unknown as {
      storage_bucket: string;
      storage_path: string;
      name: string;
      size_bytes: number | null;
      sha256: string | null;
      uploaded_at: string;
      removed_at: string | null;
    }[];
    for (const document of documents) {
      if (
        document.removed_at ||
        indexedPaths.has(`${document.storage_bucket}:${document.storage_path}`)
      )
        continue;
      if (document.size_bytes != null && !sizes.has(document.size_bytes))
        continue;
      let sha256 = document.sha256;
      if (!sha256) {
        const { data, error } = await client.storage
          .from(document.storage_bucket)
          .download(document.storage_path);
        if (error || !data) throw new Error("Stored file unavailable");
        sha256 = await fingerprint(new Uint8Array(await data.arrayBuffer()));
      }
      const { error } = await client.from("document_fingerprints").upsert(
        {
          lead_id: leadId,
          sha256,
          bucket: document.storage_bucket,
          path: document.storage_path,
          name: document.name,
          account_label: null,
          received_at: document.uploaded_at,
        },
        { onConflict: "lead_id,sha256", ignoreDuplicates: true },
      );
      if (error) throw new Error("Fingerprint unavailable");
    }
    // Re-read after indexing: another upload may have won the same fingerprint.
    const fingerprints = (await history(
      client,
      "document_fingerprints",
      "*",
      leadId,
    )) as unknown as Fingerprint[];
    const seen = new Map<
      string,
      { name: string; accountLabel: string | null; receivedAt: string | null }
    >(
      fingerprints.map((row) => [
        row.sha256,
        {
          name: row.name,
          accountLabel: row.account_label,
          receivedAt: row.received_at,
        },
      ]),
    );
    const unique: (T & { sha256: string })[] = [];
    const duplicates: DuplicateFile[] = [];
    for (const file of files) {
      const sha256 = await fingerprint(file.bytes);
      const previous = seen.get(sha256);
      if (previous) {
        duplicates.push({
          name: file.name,
          originalName: previous.name,
          accountLabel: previous.accountLabel,
          receivedAt: previous.receivedAt,
        });
      } else {
        unique.push({ ...file, sha256 });
        seen.set(sha256, {
          name: file.name,
          accountLabel: null,
          receivedAt: null,
        });
      }
    }
    return { ok: true, files: unique, duplicates };
  } catch {
    // An unavailable history must not turn off duplicate prevention.
    return {
      ok: false,
      error:
        "We couldn’t check for files you’ve already uploaded. Please try again.",
    };
  }
}

/** Atomic database receipt, including concurrent duplicates discovered at commit. */
export interface CommittedUpload {
  id: string;
  acceptedCount: number;
  acceptedPaths: string[];
  duplicates: DuplicateFile[];
}

/** Remove newly staged objects rejected at commit; never touch existing files. */
export async function removeRejectedFiles(
  client: SupabaseClient,
  bucket: string,
  paths: string[],
  receipt: CommittedUpload,
) {
  const accepted = new Set(receipt.acceptedPaths);
  const rejected = paths.filter((path) => !accepted.has(path));
  if (rejected.length) {
    try {
      const { error } = await client.storage.from(bucket).remove(rejected);
      if (error) console.error("[uploads] duplicate object cleanup failed");
    } catch {
      console.error("[uploads] duplicate object cleanup failed");
    }
  }
}
