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
export async function prepareUniqueFiles(
  client: SupabaseClient,
  leadId: string,
  files: readonly UploadFile[],
): Promise<
  | { ok: true; files: HashedUpload[]; duplicates: DuplicateFile[] }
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
    const sources = [
      {
        table: "bank_statement_uploads",
        bucket: "bank-statements",
        columns:
          "id,files,account_label,uploaded_at,superseded_at,bankAccount:statement_accounts!bank_statement_uploads_bank_account_fkey(label),cardAccount:statement_accounts!bank_statement_uploads_card_account_fkey(label)",
      },
      {
        table: "cis_documents",
        bucket: "cis-statements",
        columns:
          "id,files,upload_token,created_at,submitted_at,statements_received_at,manifest_locked",
      },
    ];
    for (const source of sources) {
      const rows = (await history(
        client,
        source.table,
        source.columns,
        leadId,
      )) as unknown as {
        id: string;
        files?: {
          path: string;
          name: string;
          size?: number;
          receivedAt?: string;
          sourceType?: string;
          type?: string;
        }[];
        account_label?: string;
        bankAccount?: { label: string } | null;
        cardAccount?: { label: string } | null;
        uploaded_at?: string;
        submitted_at?: string;
        statements_received_at?: string;
        created_at?: string;
        upload_token?: string;
        superseded_at?: string | null;
        manifest_locked?: boolean;
      }[];
      for (const row of rows) {
        if (row.superseded_at) continue;
        let storedFiles = row.files ?? [];
        // Very old CIS records relied on bucket listing instead of a manifest.
        if (
          !storedFiles.length &&
          source.bucket === "cis-statements" &&
          row.upload_token &&
          !row.manifest_locked
        ) {
          const prefix = `${leadId}/${row.upload_token}`;
          storedFiles = [];
          for (let offset = 0; ; offset += 100) {
            const { data, error } = await client.storage
              .from(source.bucket)
              .list(prefix, {
                limit: 100,
                offset,
                sortBy: { column: "name", order: "asc" },
              });
            if (error || !data) throw new Error("Legacy files unavailable");
            storedFiles.push(
              ...data
                .filter((file) => file.id)
                .map((file) => ({
                  path: `${prefix}/${file.name}`,
                  name: file.name,
                  size: file.metadata?.size,
                  type: file.metadata?.mimetype ?? "",
                  receivedAt: file.created_at ?? undefined,
                })),
            );
            if (data.length < 100) break;
          }
        }
        // Preserve bucket-only legacy files before the first atomic append makes
        // the manifest authoritative. Compare-and-set cannot overwrite a parallel
        // uploader's manifest. New staged files live in nested folders and are
        // deliberately absent from this legacy flat listing.
        if (
          !row.files?.length &&
          storedFiles.length &&
          source.bucket === "cis-statements"
        ) {
          let update = client
            .from("cis_documents")
            .update({ files: storedFiles })
            .eq("lead_id", leadId)
            .eq("id", row.id);
          update =
            row.files == null
              ? update.is("files", null)
              : update.eq("files", "[]");
          const { error } = await update;
          if (error) throw new Error("Legacy manifest unavailable");
        }
        for (const file of storedFiles) {
          if (
            indexedPaths.has(`${source.bucket}:${file.path}`) ||
            (file.size != null && !sizes.has(file.size))
          )
            continue;
          const { data, error } = await client.storage
            .from(source.bucket)
            .download(file.path);
          if (error || !data) throw new Error("Stored file unavailable");
          let receivedAt = file.receivedAt ?? row.uploaded_at;
          if (!receivedAt && source.bucket === "cis-statements") {
            // The CIS row records the first arrival, not this particular file.
            const { data: info, error: infoError } = await client.storage
              .from(source.bucket)
              .info(file.path);
            if (infoError || !info) throw new Error("File receipt unavailable");
            receivedAt = info.lastModified ?? info.createdAt;
          }
          if (!receivedAt) throw new Error("File receipt unavailable");
          const entry: Fingerprint = {
            lead_id: leadId,
            sha256: await fingerprint(new Uint8Array(await data.arrayBuffer())),
            bucket: source.bucket,
            path: file.path,
            name: file.name,
            account_label:
              (file.sourceType === "credit_card"
                ? row.cardAccount?.label
                : row.bankAccount?.label) ??
              row.account_label ??
              (source.bucket === "cis-statements" ? "CIS statements" : null),
            received_at: receivedAt,
          };
          const { error: saveError } = await client
            .from("document_fingerprints")
            .upsert(entry, {
              onConflict: "lead_id,sha256",
              ignoreDuplicates: true,
            });
          if (saveError) throw new Error("Fingerprint unavailable");
        }
      }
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
    const unique: HashedUpload[] = [];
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
