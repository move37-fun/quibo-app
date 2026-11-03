"use client";

/**
 * The bank-statement door onto ParseRunner: one batch's parse loop plus its batch-wide
 * chain check, from the Bank statements card on /admin/leads/[id].
 *
 * Kept as a named component with its original props so every call site and its tests are
 * untouched by the extraction — that is the proof the shared runner did not change what
 * the working bank path does.
 */

import { ParseRunner } from "@/components/admin/ParseRunner";
import type { BankParseFile } from "@/lib/admin/bank-parse-view";

export function StatementParseRunner({
  batchId,
  files,
  readFailed,
}: {
  batchId: string;
  files: BankParseFile[];
  readFailed: boolean;
}) {
  return (
    <ParseRunner
      endpoint={`/api/admin/bank-statements/${batchId}/parse`}
      chainEndpoint={`/api/admin/bank-statements/${batchId}/chain`}
      sourceResumeEndpoint={`/api/admin/bank-statements/${batchId}/resume-source`}
      files={files}
      readFailed={readFailed}
    />
  );
}
