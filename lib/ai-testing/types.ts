export const PROMPT_KINDS = [
  "bank_parse",
  "card_parse",
  "cis_parse",
  "merchant_category",
] as const;

export type PromptKind = (typeof PROMPT_KINDS)[number];
export type PromptStatus = "draft" | "published";
export type TestRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface PromptVersion {
  id: string;
  kind: PromptKind;
  version: number;
  status: PromptStatus;
  isActive: boolean;
  promptText: string;
  contentSha256: string;
  changeNote: string | null;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

/** Stored in ai_test_runs.manifest before any model call. */
export interface TestRunDocument {
  documentId: string;
  batchId: string;
  documentType: "bank" | "credit_card" | "cis";
  fileIndex: number;
  sha256: string;
  storageBucket: "bank-statements" | "cis-statements";
  storagePath: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TestRunSettings {
  model: string;
  maxTokens: number;
  effort: "high" | "medium" | "low";
  thinking?: "disabled";
}

export interface TestRunRecord {
  id: string;
  testLeadId: string;
  status: TestRunStatus;
  manifest: TestRunDocument[];
  promptVersionIds: Partial<Record<PromptKind, string>>;
  settingsSnapshot: Partial<Record<PromptKind, TestRunSettings>>;
  schemaHashes: Partial<Record<PromptKind, string>>;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  note: string | null;
  stepResults: Record<string, unknown>[];
  requestSnapshots: Record<string, unknown>[];
  errors: Record<string, unknown>[];
}
