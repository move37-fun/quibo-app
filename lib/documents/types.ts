/** Supported parsing families. Format (PDF/image) is separate from document type. */
export type DocumentType = "cis" | "bank" | "credit_card";
export type DocumentBucket = "cis-statements" | "bank-statements";
export type DocumentSort =
  | "name"
  | "lead_name"
  | "document_type"
  | "size_bytes"
  | "uploaded_at";

/** One private stored file with immutable identity and its current processing index. */
export interface DocumentRecord {
  id: string;
  leadId: string | null;
  batchId: string;
  documentType: DocumentType;
  fileIndex: number;
  storageBucket: DocumentBucket;
  storagePath: string;
  name: string;
  mimeType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  uploadedAt: string;
  removedAt: string | null;
}

/** Receipt/account metadata; mixed statement types share one processing batch. */
export interface DocumentBatch {
  id: string;
  leadId: string | null;
  uploadLinkId: string | null;
  intakeKind: "cis" | "statement";
  sessionId: string | null;
  accountLabel: string | null;
  bankAccountId: string | null;
  cardAccountId: string | null;
  consent: boolean | null;
  consentAt: string | null;
  uploadedAt: string;
  supersededAt: string | null;
  manifestLocked: boolean;
  removalVersion: number;
}

/** Credentials never cross the admin document-table serialization boundary. */
export interface UploadLink {
  id: string;
  leadId: string | null;
  uploadToken: string;
  tokenExpiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  identityClaimed: boolean;
  consentAt: string | null;
  statementsReceivedAt: string | null;
  cisSkippedAt: string | null;
}
