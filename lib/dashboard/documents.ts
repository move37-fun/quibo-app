/**
 * What a signed-in customer has actually sent us, for display on their own dashboard.
 *
 * WHY THIS EXISTS: before it, no customer surface listed a single uploaded file.
 * `CaseStatementUpload` is deliberately always rendered and never gated on "have they
 * uploaded yet", so a subbie who had sent three batches saw a page identical to one who
 * had sent nothing — with no way to check whether the statements they photographed on a
 * building site actually arrived, or which months they had already covered.
 * `loadCaseArtefacts` answers only "documents exist" by design (it feeds the tokenised
 * page, where the less a leaked link discloses the better); this is the signed-in
 * equivalent, and it may name files because the caller has proved the case is theirs.
 *
 * ⛔ NO STORAGE PATH AND NO UPLOAD TOKEN MAY APPEAR IN THIS RETURN VALUE. Both are
 * credentials. A path plus a service-role signer is a read of someone's bank statement,
 * and `upload_links.upload_token` IS the WhatsApp upload link — leaking it to a client
 * payload would hand over a 14-day capability to file documents against the lead. Files
 * are therefore addressed by GROUP ID + INDEX, and the download route resolves the path
 * server-side. The index is meaningful because it selects from the same jsonb array that
 * `createSignedUrls`, `createSignedUrl` and `getBatch` all read, in the same order.
 *
 * Ownership is NOT checked here — the caller must already have established it (the page
 * derives the lead from `findAdoptableCases(profile.email)`). This function trusts its
 * `leadId` argument completely, which is why it is not exported to any route that takes
 * one from a request body.
 */

import "server-only";
import { listCisFiles } from "@/lib/admin/files";
import { getServiceSupabase } from "@/lib/supabase/server";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";

/** One file inside a group, named for display and addressed by its index. */
export interface CaseDocumentFile {
  name: string;
  /** Statement family, preserving the original array index for file access. */
  sourceType?: "bank" | "credit_card";
  /** Bytes, or null for a CIS file (storage listing does not carry a size here). */
  sizeBytes: number | null;
  /** Position in the group's own ordering — what the download route indexes on. */
  index: number;
  /** Opaque reference for a verified session to remove this exact file. */
  removeRef: string | null;
}

/** A bank-statement batch: one upload action, one account, one or more files. */
export interface CaseStatementGroup {
  id: string;
  accountLabel: string | null;
  uploadedAt: string | null;
  files: CaseDocumentFile[];
}

/**
 * CIS documents that have arrived on one upload-token row. Its files are enumerated
 * from storage, not from a row.
 *
 * `receivedAt` is deliberately NOT called `submittedAt`: documents reach this row two
 * ways, and only one of them is the identity-bearing submission. It answers "when did
 * CIS documents FIRST arrive here", so a subbie who uploaded in the calculator and then
 * completed the tokenised submission sees the date they actually sent their statements
 * rather than the later date they filled in the identity form.
 */
export interface CaseCisGroup {
  id: string;
  receivedAt: string | null;
  files: CaseDocumentFile[];
}

export interface CaseDocuments {
  statements: CaseStatementGroup[];
  cis: CaseCisGroup[];
  /**
   * True when a read failed, so the UI can say "we couldn't load this" instead of
   * "you haven't sent us anything".
   *
   * Same reasoning as loadCaseArtefacts returning null rather than zeros: to someone
   * who uploaded last week, an empty list reads as "Quibo has lost my bank statements".
   * A partial failure still shows what it could read, with the notice alongside.
   */
  readFailed: boolean;
}

const EMPTY: CaseDocuments = { statements: [], cis: [], readFailed: true };

/**
 * Everything this lead has sent, newest first.
 *
 * Never throws — a dashboard card must not be able to take the page down.
 */
export async function loadCaseDocuments(
  leadId: string,
): Promise<CaseDocuments> {
  const client = getServiceSupabase();
  if (!client) return EMPTY;

  try {
    const [batches, cisRows] = await Promise.all([
      client
        .from("document_batches")
        .select(
          "id, account_label, uploaded_at, documents(name,size_bytes,storage_path,document_type,file_index,removed_at)",
        )
        .eq("lead_id", leadId)
        .eq("intake_kind", "statement")
        .is("superseded_at", null)
        .order("uploaded_at", { ascending: false }),
      // Only received documents: a minted link alone is not an upload.
      client
        .from("upload_links")
        .select("id, upload_token, statements_received_at")
        .eq("lead_id", leadId)
        .not("statements_received_at", "is", null)
        .order("created_at", { ascending: false }),
    ]);

    let readFailed = Boolean(batches.error) || Boolean(cisRows.error);
    if (batches.error || cisRows.error) {
      // Messages only — never a row, never a path, never the token.
      console.error(
        "[dashboard] document listing failed",
        batches.error?.message ?? cisRows.error?.message,
      );
    }

    const statements: CaseStatementGroup[] = (batches.data ?? []).map((row) => {
      const files = (row.documents ?? []) as {
        name?: string;
        size_bytes?: number;
        storage_path?: string;
        document_type?: string;
        file_index?: number;
        removed_at?: string | null;
      }[];
      return {
        id: String(row.id),
        accountLabel: row.account_label ? String(row.account_label) : null,
        uploadedAt: row.uploaded_at ? String(row.uploaded_at) : null,
        // Index is the array position, NOT a filtered one — the download route indexes
        // the same jsonb array, so dropping an entry here would point every later file
        // at the wrong object.
        files: files
          .filter((file) => !file.removed_at)
          .sort((a, b) => (a.file_index ?? 0) - (b.file_index ?? 0))
          .map((file, index) => ({
            name: file.name ? String(file.name) : `Document ${index + 1}`,
            sourceType:
              file.document_type === "credit_card" ? "credit_card" : "bank",
            sizeBytes:
              typeof file.size_bytes === "number" ? file.size_bytes : null,
            index:
              typeof file.file_index === "number" ? file.file_index : index,
            removeRef: file.storage_path
              ? documentRemovalReference(
                  leadId,
                  String(row.id),
                  file.storage_path,
                )
              : null,
          })),
      };
    });

    // The token is used here and goes no further: `listCisFiles` needs it to build the
    // storage prefix, and only the file NAMES come back out.
    const cis: CaseCisGroup[] = [];
    for (const row of cisRows.data ?? []) {
      const token = row.upload_token ? String(row.upload_token) : "";
      let files: CaseDocumentFile[] = [];
      if (token) {
        try {
          const stored = await listCisFiles(leadId, token);
          if (stored.length === 0) continue;
          files = stored.map((file, index) => ({
            name: file.name,
            sizeBytes: null,
            index,
            removeRef: file.path
              ? documentRemovalReference(leadId, String(row.id), file.path)
              : null,
          }));
        } catch (err) {
          // A storage listing failure must not hide the submission itself — the row
          // proves they sent something, which is the more important fact.
          readFailed = true;
          console.error(
            "[dashboard] CIS file listing failed",
            err instanceof Error ? err.message : String(err),
          );
        }
      }
      const receivedAt = row.statements_received_at
        ? String(row.statements_received_at)
        : null;
      cis.push({
        id: String(row.id),
        receivedAt,
        files,
      });
    }

    return { statements, cis, readFailed };
  } catch (err) {
    console.error(
      "[dashboard] unexpected failure listing documents",
      err instanceof Error ? err.message : String(err),
    );
    return EMPTY;
  }
}
