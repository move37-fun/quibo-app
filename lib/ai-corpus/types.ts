export type CorpusExecutor =
  | "live"
  | "upload_rejection"
  | "mock_transport"
  | "legacy_image"
  | "replacement";

export type CorpusStatus =
  | "passed"
  | "failed"
  | "unreviewed"
  | "blocked"
  | "known_defect";

export interface CorpusAssertion {
  path: string;
  operator: "eq" | "one_of" | "contains" | "absent";
  expected: unknown;
  sourcePath?: string;
}

export interface CorpusInput {
  path: string;
  sha256: string;
  documentType?: "bank" | "credit_card" | "cis";
}

export interface CorpusScenario {
  id: string;
  version: string;
  taxYear: string;
  resultType: string;
  executor: CorpusExecutor;
  /** Upload-limit probes can stop after the real upload boundary. */
  runModel?: boolean;
  inputs: CorpusInput[];
  assertions: CorpusAssertion[];
  answers?: unknown;
  knownDefect?: boolean;
}

export interface CorpusDiff {
  path: string;
  expected: unknown;
  actual: unknown;
  sourcePath?: string;
  kind: "missing" | "extra" | "changed";
}

export interface CorpusResult {
  scenarioId: string;
  status: CorpusStatus;
  executor: CorpusExecutor;
  caseIds: string[];
  runIds: string[];
  actual: unknown;
  diffs: CorpusDiff[];
  sourceHashes: Record<string, string>;
  modelCalls: number;
  artifacts: string[];
}
