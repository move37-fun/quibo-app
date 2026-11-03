import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  ParsedCisStatement,
} from "@/lib/statement-parse/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { DocumentType } from "./types";

export interface ParseDocumentIdentity {
  id: string;
  batchId: string;
  leadId: string | null;
  documentType: DocumentType;
  fileIndex: number;
  storagePath: string;
  name: string;
  mimeType: string | null;
  sha256?: string | null;
  sizeBytes?: number | null;
}

const documentColumns =
  "id,batch_id,lead_id,document_type,file_index,storage_path,name,mime_type,sha256,size_bytes";
function document(row: Record<string, unknown>): ParseDocumentIdentity {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    leadId: typeof row.lead_id === "string" ? row.lead_id : null,
    documentType: row.document_type as DocumentType,
    fileIndex: Number(row.file_index),
    storagePath: String(row.storage_path),
    name: String(row.name),
    mimeType: typeof row.mime_type === "string" ? row.mime_type : null,
    sha256: typeof row.sha256 === "string" ? row.sha256 : null,
    sizeBytes: typeof row.size_bytes === "number" ? row.size_bytes : null,
  };
}

export async function findParseDocumentByPath(
  bucket: "cis-statements" | "bank-statements",
  path: string,
  client?: SupabaseClient,
): Promise<ParseDocumentIdentity | null> {
  const { data, error } = await service(client)
    .from("documents")
    .select(documentColumns)
    .eq("storage_bucket", bucket)
    .eq("storage_path", path)
    .is("removed_at", null)
    .maybeSingle();
  if (error) throw new Error("Could not resolve parse document");
  return data ? document(data) : null;
}

export async function listParseDocumentsForBatch(
  batchId: string,
  client?: SupabaseClient,
): Promise<ParseDocumentIdentity[]> {
  const { data, error } = await service(client)
    .from("documents")
    .select(documentColumns)
    .eq("batch_id", batchId)
    .is("removed_at", null)
    .order("file_index", { ascending: true });
  if (error) throw new Error("Could not read parse documents");
  return (data ?? []).map(document);
}

export async function listParseDocumentsForUploadLink(
  linkId: string,
  client?: SupabaseClient,
): Promise<ParseDocumentIdentity[]> {
  const { data: batches, error: batchError } = await service(client)
    .from("document_batches")
    .select("id")
    .eq("upload_link_id", linkId);
  if (batchError) throw new Error("Could not read CIS document batches");
  if (!batches?.length) return [];
  const { data, error } = await service(client)
    .from("documents")
    .select(documentColumns)
    .in(
      "batch_id",
      batches.map((batch) => batch.id),
    )
    .eq("document_type", "cis")
    .is("removed_at", null)
    .order("uploaded_at", { ascending: true })
    .order("file_index", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error("Could not read CIS parse documents");
  return (data ?? []).map(document);
}

type ParsedDocument =
  | ParsedBankStatement
  | ParsedCardStatement
  | ParsedCisStatement;

export interface ParseAttemptInput {
  documentId: string;
  documentType: DocumentType;
  leadId: string | null;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  parsed: ParsedDocument | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  promptSha256: string | null;
  schemaSha256: string | null;
  ruleVersion: string | null;
  testRunId?: string | null;
  bankParseExecutionId?: string;
}

export interface ParseAttempt extends ParseAttemptInput {
  id: string;
  parsedAt: string;
}

function service(client?: SupabaseClient): SupabaseClient {
  const resolved = client ?? getServiceSupabase();
  if (!resolved) throw new Error("Document parse store is unavailable");
  return resolved;
}

export async function recordDocumentParseAttempt(
  input: ParseAttemptInput,
  client?: SupabaseClient,
): Promise<string> {
  if (
    !input.documentId ||
    !input.model ||
    !["cis", "bank", "credit_card"].includes(input.documentType)
  ) {
    throw new Error("Invalid document parse attempt");
  }
  const { data, error } = await service(client)
    .from("document_parse_attempts")
    .insert({
      document_id: input.documentId,
      document_type: input.documentType,
      lead_id: input.leadId,
      outcome: input.outcome,
      recon_code: input.reconCode,
      detail: input.detail,
      parsed: input.parsed,
      model: input.model,
      usage: input.usage,
      prompt_sha256: input.promptSha256,
      schema_sha256: input.schemaSha256,
      rule_version: input.ruleVersion,
      test_run_id: input.testRunId ?? null,
      ...(input.bankParseExecutionId
        ? { bank_parse_execution_id: input.bankParseExecutionId }
        : {}),
    })
    .select("id")
    .single();
  if (error || !data?.id)
    throw new Error("Could not record document parse attempt");
  return data.id;
}

export async function listDocumentParseAttempts(
  input: { documentId: string; testRunId?: string },
  client?: SupabaseClient,
): Promise<ParseAttempt[]> {
  if (!input.documentId) throw new Error("Document ID is required");
  const base = service(client)
    .from("document_parse_attempts")
    .select(
      "id,document_id,document_type,lead_id,outcome,recon_code,detail,parsed,model,usage,parsed_at,prompt_sha256,schema_sha256,rule_version",
    )
    .eq("document_id", input.documentId);
  const { data, error } = await (input.testRunId
    ? base.eq("test_run_id", input.testRunId)
    : base
  )
    .order("parsed_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error("Could not read document parse attempts");
  return (data ?? []).map((row) => ({
    id: row.id,
    documentId: row.document_id,
    documentType: row.document_type as DocumentType,
    leadId: row.lead_id,
    outcome: row.outcome as ParseAttempt["outcome"],
    reconCode: row.recon_code,
    detail: row.detail,
    parsed: row.parsed as ParsedDocument | null,
    model: row.model,
    usage: row.usage as ParseAttempt["usage"],
    parsedAt: row.parsed_at,
    promptSha256: row.prompt_sha256,
    schemaSha256: row.schema_sha256,
    ruleVersion: row.rule_version,
  }));
}
