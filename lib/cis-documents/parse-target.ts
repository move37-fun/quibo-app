/**
 * "Which files can be parsed for this CIS submission, and whose are they?"
 *
 * One module rather than route-local code, because the parse route and the lead page's
 * CIS card must agree on what an INDEX means — the route addresses a file by index, and a
 * card offering a different order would parse the wrong document under the right name.
 *
 * TWO SOURCES OF TRUTH, IN ORDER. `cis_documents.files` (added 1 Sep 2026) is preferred:
 * it is stable, ordered, and carries the MIME type. An EMPTY array means the row predates
 * that column, and the bucket listing is then authoritative — per that migration's own
 * note. No backfill is possible from the database alone, because sizes and types live only
 * on the storage objects.
 *
 * ⚠️ A listed object carries NO MIME type (`StoredFile` is `{name, path}`), so those files
 * come back with `type: ""`. The caller resolves it from the signed-URL response's
 * content-type and lets `buildStatementBlock` refuse anything unsupported — deliberately
 * no extension-guessing here, which would invent a fact about a customer's document.
 */

import { getAdminSupabase } from "@/lib/admin/data";
import { listCisFiles } from "@/lib/admin/files";

/** One parseable file. `type` is "" when it came from a bucket listing. */
export interface CisParseFileTarget {
  path: string;
  name: string;
  type: string;
}

export interface CisParseTarget {
  documentId: string;
  leadId: string | null;
  uploadToken: string;
  files: CisParseFileTarget[];
}

/**
 * `read_failed` is kept distinct from `not_found` for the same reason the parsed-rows read
 * returns null rather than []: answering 404 during a database blip is a confident lie
 * about a submission that exists.
 */
export type CisParseTargetResult =
  | { ok: true; target: CisParseTarget }
  | { ok: false; reason: "not_found" | "read_failed" };

/** Stored jsonb file entry — mirrors bank_statement_uploads.files. */
interface StoredFileEntry {
  name?: unknown;
  type?: unknown;
  path?: unknown;
}

export async function getCisParseTarget(
  documentId: string,
): Promise<CisParseTargetResult> {
  let row: Record<string, unknown> | null;
  try {
    const { data, error } = await getAdminSupabase()
      .from("cis_documents")
      .select("id, lead_id, upload_token, files, manifest_locked")
      .eq("id", documentId)
      .maybeSingle();
    if (error) {
      console.error("[cis-parse] cis_documents read failed", error.message);
      return { ok: false, reason: "read_failed" };
    }
    row = (data as Record<string, unknown> | null) ?? null;
  } catch (err) {
    console.error(
      "[cis-parse] unexpected failure reading cis_documents",
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false, reason: "read_failed" };
  }

  if (!row) return { ok: false, reason: "not_found" };

  const leadId = (row.lead_id as string | null) ?? null;
  const uploadToken = String(row.upload_token ?? "");
  const stored = Array.isArray(row.files)
    ? (row.files as StoredFileEntry[])
    : [];

  if (stored.length > 0 || row.manifest_locked === true) {
    return {
      ok: true,
      target: {
        documentId: String(row.id),
        leadId,
        uploadToken,
        files: stored.map((f, i) => ({
          path: typeof f.path === "string" ? f.path : "",
          name: typeof f.name === "string" ? f.name : `File ${i + 1}`,
          type: typeof f.type === "string" ? f.type : "",
        })),
      },
    };
  }

  // Pre-1-Sep row: the bucket is authoritative. Needs both halves of the prefix, so a
  // row with no lead id simply has no listable files.
  const listed =
    leadId && uploadToken ? await listCisFiles(leadId, uploadToken) : [];

  return {
    ok: true,
    target: {
      documentId: String(row.id),
      leadId,
      uploadToken,
      files: listed.map((f) => ({ path: f.path, name: f.name, type: "" })),
    },
  };
}
