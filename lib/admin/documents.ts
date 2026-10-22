import "server-only";
import type { BankBatchParse } from "@/lib/admin/bank-parse-view";
import { getAdminSupabase } from "@/lib/admin/data";
import { summarizeBatchParse } from "@/lib/admin/lead-detail";
import type { ParseFileView } from "@/lib/admin/parse-view";
import type { DocumentPageInput } from "@/lib/documents/store";
import { getDocumentStore } from "@/lib/documents/store";
import type { DocumentRecord } from "@/lib/documents/types";
import { documentHasProcessingHold } from "@/lib/pipeline/processing-hold";

interface BatchMetadata {
  processingGroupId: string;
  account: string | null;
  leadName: string | null;
  taxYear: string | null;
  period?: string | null;
}
export interface DocumentTableRow extends DocumentRecord, BatchMetadata {
  parse: ParseFileView;
  parseReadFailed: boolean;
  categorization: string;
  bankParse: BankBatchParse | null;
  processingHold?: { id: string; reason: string; detectedAt: string };
}

/** Only narrow metadata is projected; parsed payloads never cross this boundary. */
export function projectDocumentRow(
  document: DocumentRecord,
  batch: BatchMetadata,
  attempt: Record<string, unknown> | null,
  readFailed: boolean,
  categorization: string,
  processingHold?: { id: string; reason: string; detectedAt: string },
): DocumentTableRow {
  return {
    ...document,
    ...batch,
    ...(processingHold ? { processingHold } : {}),
    parseReadFailed: readFailed,
    bankParse: null,
    parse: {
      path: document.storagePath,
      name: document.name,
      status:
        attempt?.outcome === "reconciled"
          ? "reconciled"
          : attempt?.outcome === "failed"
            ? "failed"
            : "unparsed",
      reconCode:
        typeof attempt?.recon_code === "string" ? attempt.recon_code : null,
      detail: typeof attempt?.detail === "string" ? attempt.detail : null,
    },
    categorization:
      document.documentType === "cis"
        ? "CIS statement (not expense categorisation)"
        : categorization,
  };
}

/** Read one canonical page, then derive parse and batch-labelled categorisation evidence. */
export async function loadAdminDocuments(
  input: DocumentPageInput,
): Promise<{ rows: DocumentTableRow[]; total: number }> {
  const page = await getDocumentStore().listPage(input);
  if (page.rows.length === 0) return { rows: [], total: page.total };
  const svc = getAdminSupabase();
  const leadIds = [
    ...new Set(
      page.rows
        .map((row) => row.leadId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const holdsRead = leadIds.length
    ? await svc
        .from("document_processing_holds")
        .select("id,document_id,lead_id,family,sha256,reason,detected_at")
        .in("lead_id", leadIds)
        .is("resolved_at", null)
    : { data: [], error: null };
  if (holdsRead.error || !holdsRead.data)
    throw new Error("Could not read processing holds");
  const batchIds = [...new Set(page.rows.map((document) => document.batchId))];
  const metadata = await svc
    .from("document_batches")
    .select("id,upload_link_id,account_label,lead:leads(name,tax_year)")
    .in("id", batchIds);
  if (metadata.error || metadata.data?.length !== batchIds.length)
    throw new Error("Could not read document metadata");
  const batchCache = new Map<
    string,
    Promise<{ parse: BankBatchParse; categorization: string }>
  >();
  const rows = await Promise.all(
    page.rows.map(async (document) => {
      const batch = metadata.data.find(
        (entry) => entry.id === document.batchId,
      );
      const processingId =
        document.documentType === "cis" ? batch?.upload_link_id : batch?.id;
      if (!batch || !processingId)
        throw new Error("Could not resolve document processing identity");
      const processingGroupId = String(processingId);
      const latest = await svc
        .from("document_parse_attempts")
        .select("outcome,recon_code,detail,parsed_at,parsed")
        .eq("document_id", document.id)
        .order("parsed_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      const row = projectDocumentRow(
        document,
        {
          processingGroupId,
          account: batch.account_label,
          leadName: (batch.lead as { name?: string } | null)?.name ?? null,
          taxYear:
            (batch.lead as { tax_year?: string } | null)?.tax_year ?? null,
          period: (() => {
            const parsed = latest.data?.parsed;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
              return null;
            const values = parsed as Record<string, unknown>;
            const start =
              typeof values.periodStart === "string"
                ? values.periodStart
                : null;
            const end =
              typeof values.periodEnd === "string" ? values.periodEnd : null;
            return start && end
              ? `${start} to ${end}`
              : end
                ? `Ending ${end}`
                : start
                  ? `From ${start}`
                  : null;
          })(),
        },
        latest.data,
        Boolean(latest.error),
        "Not categorised",
        (() => {
          const hold = holdsRead.data.find(
            (candidate) =>
              candidate.lead_id === document.leadId &&
              documentHasProcessingHold(
                {
                  id: document.id,
                  family: document.documentType,
                  sha256: document.sha256,
                },
                [candidate],
              ),
          );
          return hold
            ? { id: hold.id, reason: hold.reason, detectedAt: hold.detected_at }
            : undefined;
        })(),
      );
      if (document.documentType !== "cis") {
        if (!batchCache.has(document.batchId))
          batchCache.set(
            document.batchId,
            (async () => {
              // Fetch the complete processing manifest, not the current page/filter slice.
              const files = await svc
                .from("documents")
                .select(
                  "name,storage_path,mime_type,size_bytes,document_type,file_index",
                )
                .eq("batch_id", document.batchId)
                .is("removed_at", null)
                .order("file_index", { ascending: true });
              if (files.error || !files.data)
                throw new Error("Could not read document processing manifest");
              const manifest = files.data.map((file) => ({
                name: file.name,
                path: file.storage_path,
                type: file.mime_type ?? undefined,
                size: file.size_bytes ?? undefined,
                sourceType: file.document_type as "bank" | "credit_card",
              }));
              const parse = await summarizeBatchParse(
                processingGroupId,
                manifest,
                true,
              );
              return {
                parse,
                categorization: parse.proposalReadFailed
                  ? "Couldn't load categorisation"
                  : parse.alreadyCategorized
                    ? "Categorisation attempted (batch)"
                    : "Not categorised",
              };
            })(),
          );
        try {
          const summary = await batchCache.get(document.batchId);
          if (!summary)
            throw new Error("Could not read document processing state");
          row.bankParse = summary.parse;
          row.categorization = summary.categorization;
          row.parseReadFailed ||= summary.parse.readFailed;
          const file = summary.parse.files.find(
            (entry) => entry.path === document.storagePath,
          );
          // Held decisions and re-reconciliation stay under the existing processor's rules.
          if (file) row.parse = file;
        } catch {
          row.parseReadFailed = true;
          row.categorization = "Couldn't load categorisation";
        }
      }
      return row;
    }),
  );
  return { rows, total: page.total };
}

/** Lead views list every file, without depending on PostgREST's default row cap. */
export async function loadAllAdminDocumentsForLead(
  leadId: string,
): Promise<DocumentTableRow[]> {
  const rows: DocumentTableRow[] = [];
  for (;;) {
    const page = await loadAdminDocuments({
      leadId,
      offset: rows.length,
      limit: 500,
    });
    rows.push(...page.rows);
    if (rows.length >= page.total) return rows;
    if (!page.rows.length) throw new Error("Could not read all documents");
  }
}
