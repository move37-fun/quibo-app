import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { CommittedUpload } from "@/lib/uploads/duplicates";
import type {
  DocumentBucket,
  DocumentRecord,
  DocumentSort,
  DocumentType,
} from "./types";

export interface VerifiedCustomerUpload {
  flow: "customer_session" | "customer_token" | "customer_verified";
  leadId: string;
  bucket: DocumentBucket;
  batchId: string;
  uploadToken?: string | null;
  files: readonly {
    name: string;
    path: string;
    type: string;
    size: number;
    sha256: string;
    sourceType?: "bank" | "credit_card";
  }[];
  metadata: {
    consentAt: string;
    sessionId?: string | null;
    accountLabel?: string | null;
    bankAccountId?: string | null;
    cardAccountId?: string | null;
  };
}

/** App-proven customer uploads enter one atomic canonical metadata transaction. */
export async function commitDocumentUpload(
  client: SupabaseClient,
  input: VerifiedCustomerUpload,
): Promise<CommittedUpload> {
  const { data, error } = await client.rpc("commit_canonical_document_upload", {
    p_flow: input.flow,
    p_lead_id: input.leadId,
    p_bucket: input.bucket,
    p_batch_id: input.batchId,
    p_upload_token: input.uploadToken ?? null,
    p_files: input.files,
    p_metadata: {
      consent_at: input.metadata.consentAt,
      ...(input.metadata.sessionId !== undefined
        ? { session_id: input.metadata.sessionId }
        : {}),
      ...(input.metadata.accountLabel !== undefined
        ? { account_label: input.metadata.accountLabel }
        : {}),
      ...(input.metadata.bankAccountId !== undefined
        ? { bank_account_id: input.metadata.bankAccountId }
        : {}),
      ...(input.metadata.cardAccountId !== undefined
        ? { card_account_id: input.metadata.cardAccountId }
        : {}),
    },
  });
  if (
    error ||
    !data ||
    typeof data.id !== "string" ||
    typeof data.acceptedCount !== "number" ||
    !Array.isArray(data.acceptedPaths) ||
    !Array.isArray(data.duplicates)
  ) {
    throw new Error("Could not save upload");
  }
  return data as CommittedUpload;
}

export interface DocumentPageInput {
  leadId?: string;
  type?: DocumentType;
  search?: string;
  sort?: DocumentSort;
  ascending?: boolean;
  offset: number;
  limit: number;
}
export interface DocumentStore {
  getById(id: string): Promise<DocumentRecord | null>;
  listForLead(leadId: string): Promise<DocumentRecord[]>;
  listPage(
    input: DocumentPageInput,
  ): Promise<{ rows: DocumentRecord[]; total: number }>;
}

const columns =
  "id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,mime_type,size_bytes,sha256,uploaded_at,removed_at";

/** Distinguishes an unreadable inventory from a healthy empty inventory. */
export class DocumentReadError extends Error {
  constructor() {
    super("Could not read documents");
    this.name = "DocumentReadError";
  }
}
function validatePage(input: DocumentPageInput) {
  if (
    !Number.isSafeInteger(input.offset) ||
    input.offset < 0 ||
    !Number.isSafeInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 500 ||
    (input.search !== undefined &&
      (typeof input.search !== "string" || input.search.length > 80)) ||
    (input.sort !== undefined &&
      ![
        "name",
        "lead_name",
        "document_type",
        "size_bytes",
        "uploaded_at",
      ].includes(input.sort)) ||
    (input.type !== undefined &&
      !["cis", "bank", "credit_card"].includes(input.type))
  ) {
    throw new Error("Invalid document page");
  }
}

/** Database columns are translated once, without exposing credentials or parsed contents. */
function record(row: Record<string, unknown>): DocumentRecord {
  return {
    id: String(row.id),
    leadId: row.lead_id ? String(row.lead_id) : null,
    batchId: String(row.batch_id),
    documentType: row.document_type as DocumentType,
    fileIndex: Number(row.file_index),
    storageBucket: row.storage_bucket as DocumentRecord["storageBucket"],
    storagePath: String(row.storage_path),
    name: String(row.name),
    mimeType: row.mime_type == null ? null : String(row.mime_type),
    sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
    sha256: row.sha256 == null ? null : String(row.sha256),
    uploadedAt: String(row.uploaded_at),
    removedAt: row.removed_at == null ? null : String(row.removed_at),
  };
}

/** In-memory adapter uses the same filtering/paging contract for isolated previews. */
export class MemoryDocumentStore implements DocumentStore {
  constructor(
    private readonly records: readonly DocumentRecord[] = [],
    private readonly leadNames: Readonly<Record<string, string>> = {},
  ) {}
  async getById(id: string) {
    return this.records.find((row) => row.id === id && !row.removedAt) ?? null;
  }
  async listPage(input: DocumentPageInput) {
    validatePage(input);
    const rows = this.records
      .filter(
        (row) =>
          !row.removedAt &&
          (!input.leadId || row.leadId === input.leadId) &&
          (!input.type || row.documentType === input.type) &&
          (!input.search ||
            `${row.name} ${this.leadNames[row.leadId ?? ""] ?? ""}`
              .toLowerCase()
              .includes(input.search.toLowerCase())),
      )
      .sort((a, b) => {
        const value = (row: DocumentRecord) =>
          input.sort === "name"
            ? row.name
            : input.sort === "lead_name"
              ? (this.leadNames[row.leadId ?? ""] ?? "")
              : input.sort === "document_type"
                ? row.documentType
                : input.sort === "size_bytes"
                  ? (row.sizeBytes ?? 0)
                  : row.uploadedAt;
        const left = value(a),
          right = value(b);
        const order =
          typeof left === "number" && typeof right === "number"
            ? left - right
            : String(left).localeCompare(String(right));
        return order * (input.ascending ? 1 : -1) || a.id.localeCompare(b.id);
      });
    return {
      rows: rows.slice(input.offset, input.offset + input.limit),
      total: rows.length,
    };
  }
  async listForLead(leadId: string) {
    return this.records.filter(
      (row) => row.leadId === leadId && !row.removedAt,
    );
  }
}

/** Canonical file reads never fall back silently when a database query fails. */
export class SupabaseDocumentStore implements DocumentStore {
  constructor(private readonly client: SupabaseClient) {}
  async getById(id: string) {
    try {
      const { data, error } = await this.client
        .from("documents")
        .select(columns)
        .eq("id", id)
        .is("removed_at", null)
        .maybeSingle();
      if (error) throw new DocumentReadError();
      return data ? record(data) : null;
    } catch {
      throw new DocumentReadError();
    }
  }
  async listPage(input: DocumentPageInput) {
    validatePage(input);
    try {
      if (input.search || input.sort) {
        // Search and sort occur before pagination, including lead names. The RPC
        // binds literal search text and whitelists sort columns server-side.
        const { data, error } = await this.client.rpc("list_documents_page", {
          p_lead_id: input.leadId ?? null,
          p_type: input.type ?? null,
          p_search: input.search ?? "",
          p_sort: input.sort ?? "uploaded_at",
          p_ascending: input.ascending ?? false,
          p_offset: input.offset,
          p_limit: input.limit,
        });
        if (
          error ||
          !data ||
          !Array.isArray(data.rows) ||
          typeof data.total !== "number"
        )
          throw new DocumentReadError();
        return { rows: data.rows.map(record), total: data.total };
      }
      let query = this.client
        .from("documents")
        .select(columns, { count: "exact" })
        .is("removed_at", null);
      if (input.leadId) query = query.eq("lead_id", input.leadId);
      if (input.type) query = query.eq("document_type", input.type);
      const { data, error, count } = await query
        .order("uploaded_at", { ascending: false })
        .order("id", { ascending: true })
        .range(input.offset, input.offset + input.limit - 1);
      if (error || count === null) throw new DocumentReadError();
      return { rows: (data ?? []).map(record), total: count };
    } catch {
      throw new DocumentReadError();
    }
  }
  async listForLead(leadId: string) {
    const rows: DocumentRecord[] = [];
    let offset = 0;
    // Explicit pages prevent PostgREST's row cap from silently hiding older files.
    for (;;) {
      const page = await this.listPage({ leadId, offset, limit: 500 });
      rows.push(...page.rows);
      offset += page.rows.length;
      if (offset >= page.total) return rows;
      if (page.rows.length === 0) throw new DocumentReadError();
    }
  }
}
export function getDocumentStore(): DocumentStore {
  const client = getServiceSupabase();
  return client ? new SupabaseDocumentStore(client) : new MemoryDocumentStore();
}
