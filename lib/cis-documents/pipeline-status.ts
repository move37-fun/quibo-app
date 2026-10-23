import { reconcileCisStatement } from "@/lib/statement-parse/cis-statement";
import type { ParsedCisStatement } from "@/lib/statement-parse/types";

export type CustomerCisFailureReason =
  | "unreadable"
  | "could_not_check"
  | "generic";

export type CisFileState =
  | "waiting"
  | "reading"
  | "needs_review"
  | "reconciled"
  | "failed"
  | "held";

export interface CisPipelineFile {
  name: string;
  path: string | null;
}

export interface CisParsedFileRow {
  filePath: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  parsed: ParsedCisStatement | null;
  parsedAt: string;
}

export interface CisLiveClaim {
  filePath: string;
  fileIndex: number;
  expiresAt: string;
}

export interface CisFileStatus {
  name: string;
  path: string | null;
  state: CisFileState;
  reason?: CustomerCisFailureReason;
}

export function customerCisFailureReason(
  code: string | null | undefined,
): CustomerCisFailureReason {
  if (code === "declared_unreadable" || code === "file_unavailable") {
    return "unreadable";
  }
  if (
    code === "missing_figures" ||
    code === "liable_mismatch" ||
    code === "deduction_mismatch" ||
    code === "net_mismatch" ||
    code === "row_total_mismatch" ||
    code === "row_net_mismatch" ||
    code === "row_deduction_mismatch" ||
    code === "period_mismatch" ||
    code === "implausible_rate" ||
    code === "materials_exceed_gross"
  ) {
    return "could_not_check";
  }
  return "generic";
}

function latestRows(rows: readonly CisParsedFileRow[]) {
  const latest = new Map<string, CisParsedFileRow>();
  for (const row of rows) {
    const previous = latest.get(row.filePath);
    if (!previous || row.parsedAt > previous.parsedAt)
      latest.set(row.filePath, row);
  }
  return latest;
}

export function summarizeCisFiles(
  files: readonly CisPipelineFile[],
  rows: readonly CisParsedFileRow[],
  liveClaim: CisLiveClaim | null,
  needsReviewIndices: ReadonlySet<number> = new Set(),
): CisFileStatus[] {
  const latest = latestRows(rows);
  const live =
    liveClaim && new Date(liveClaim.expiresAt).getTime() > Date.now()
      ? liveClaim
      : null;

  return files.map((file, index) => {
    if (needsReviewIndices.has(index)) {
      return { name: file.name, path: file.path, state: "needs_review" };
    }
    const row = file.path ? latest.get(file.path) : undefined;
    if (row?.outcome === "reconciled" && row.parsed) {
      const checked = reconcileCisStatement(row.parsed);
      if (checked.status === "reconciled") {
        return { name: file.name, path: file.path, state: "reconciled" };
      }
      return {
        name: file.name,
        path: file.path,
        state: "failed",
        reason: customerCisFailureReason(checked.issues[0]?.code),
      };
    }
    if (row?.outcome === "failed") {
      return {
        name: file.name,
        path: file.path,
        state: "failed",
        reason: customerCisFailureReason(row.reconCode),
      };
    }
    if (live?.fileIndex === index && live.filePath === file.path) {
      return { name: file.name, path: file.path, state: "reading" };
    }
    return { name: file.name, path: file.path, state: "waiting" };
  });
}

export function selectFirstOutstandingCisFile(
  statuses: readonly CisFileStatus[],
  heldPaths: ReadonlySet<string>,
): number | null {
  const index = statuses.findIndex(
    (status) =>
      status.state === "waiting" &&
      (status.path === null || !heldPaths.has(status.path)),
  );
  return index === -1 ? null : index;
}
