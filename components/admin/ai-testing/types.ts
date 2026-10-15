import type { CorpusResult, CorpusStatus } from "@/lib/ai-corpus/types";
import type { PromptKind } from "@/lib/ai-testing/types";

export interface CorpusReportRow {
  id: string;
  scenario_id: string;
  fixture_version: string;
  case_id: string;
  run_id: string | null;
  status: CorpusStatus;
  created_at: string;
  updated_at: string;
  report: CorpusResult;
}

export interface TestCaseSummary {
  id: string;
  name: string;
  taxYear: string;
  createdAt: string;
  documentCount?: number;
  latestRunStatus?: string | null;
  latestPromptVersionIds?: Partial<Record<PromptKind, string>> | null;
  deletionStartedAt?: string | null;
}

export interface TestDocumentSummary {
  id: string;
  batchId: string;
  type: "bank" | "credit_card" | "cis";
  index: number;
  name: string;
  sha256: string | null;
  sizeBytes: number | null;
  uploadedAt: string;
}

export interface TestRunSummary {
  id: string;
  status: string;
  createdAt: string;
  finishedAt: string | null;
  promptVersionIds: Partial<Record<PromptKind, string>>;
  documentIds: string[];
  note: string | null;
}

export interface TestCaseDetail {
  testCase: TestCaseSummary;
  documents: TestDocumentSummary[];
  runs: TestRunSummary[];
}

export interface PromptSummary {
  id: string;
  kind: PromptKind;
  version: number;
  status: string;
  isActive: boolean;
  template: string;
  renderedText: string;
  contentSha256: string;
  changeNote: string | null;
  publishedAt: string | null;
  publicationEvidence?: Record<string, unknown>[];
}
