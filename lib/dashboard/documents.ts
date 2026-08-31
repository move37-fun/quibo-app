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
 * and `cis_documents.upload_token` IS the WhatsApp upload link — leaking it to a client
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

/** One file inside a group, named for display and addressed by its index. */
export interface CaseDocumentFile {
  name: string;
  /** Bytes, or null for a CIS file (storage listing does not carry a size here). */
  sizeBytes: number | null;
  /** Position in the group's own ordering — what the download route indexes on. */
  index: number;
}

/** A bank-statement batch: one upload action, one account, one or more files. */
export interface CaseStatementGroup {
  id: string;
  accountLabel: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  uploadedAt: string | null;
  files: CaseDocumentFile[];
}

/** A claimed CIS submission. Its files are enumerated from storage, not from a row. */
export interface CaseCisGroup {
  id: string;
  submittedAt: string | null;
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
        .from("bank_statement_uploads")
        .select(
          "id, account_label, period_start, period_end, files, uploaded_at",
        )
        .eq("lead_id", leadId)
        .order("uploaded_at", { ascending: false }),
      // Claimed submissions only, matching loadCaseArtefacts: a minted-but-unused row
      // is a link we sent, not a document they returned — showing it would tell a
      // subbie they had already sent their CIS statements when they had not.
      client
        .from("cis_documents")
        .select("id, upload_token, submitted_at")
        .eq("lead_id", leadId)
        .not("submitted_at", "is", null)
        .order("submitted_at", { ascending: false }),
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
      const files = (row.files ?? []) as {
        name?: string;
        size?: number;
      }[];
      return {
        id: String(row.id),
        accountLabel: row.account_label ? String(row.account_label) : null,
        periodStart: row.period_start ? String(row.period_start) : null,
        periodEnd: row.period_end ? String(row.period_end) : null,
        uploadedAt: row.uploaded_at ? String(row.uploaded_at) : null,
        // Index is the array position, NOT a filtered one — the download route indexes
        // the same jsonb array, so dropping an entry here would point every later file
        // at the wrong object.
        files: files.map((file, index) => ({
          name: file.name ? String(file.name) : `Document ${index + 1}`,
          sizeBytes: typeof file.size === "number" ? file.size : null,
          index,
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
          files = stored.map((file, index) => ({
            name: file.name,
            sizeBytes: null,
            index,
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
      cis.push({
        id: String(row.id),
        submittedAt: row.submitted_at ? String(row.submitted_at) : null,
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
