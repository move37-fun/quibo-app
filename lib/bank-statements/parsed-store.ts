/**
 * Persistence for parsed statements.
 *
 * Server-side only (service-role client). One row per FILE — see the migration
 * header for why a batch-level row would be the wrong shape.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database, in particular the assertion that no raw model
 * response ever reaches a column.
 */

import { getServiceSupabase } from "@/lib/supabase/server";

export interface ParsedStatementRow {
  batchId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  /** BankReconCode when the gate failed, or a transport-stage reason. */
  reconCode: string | null;
  /** Operator-facing diagnostic. NEVER file contents or a transcribed figure. */
  detail: string | null;
  /** The validated ParsedBankStatement, or null when nothing usable came back. */
  parsed: unknown;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildParsedStatementInsert(
  row: ParsedStatementRow,
): Record<string, unknown> {
  return {
    batch_id: row.batchId,
    lead_id: row.leadId,
    file_path: row.filePath,
    outcome: row.outcome,
    recon_code: row.reconCode,
    detail: row.detail,
    parsed: row.parsed,
    model: row.model,
    usage: row.usage,
  };
}

/**
 * Append one parsed-statement row. Returns whether it was recorded.
 *
 * Never throws: a persistence failure must not turn a completed parse into a 500,
 * because the document has already been transmitted by that point and the caller
 * needs to report that truthfully. Mirrors logAdminAction's contract.
 */
export async function recordParsedStatement(
  row: ParsedStatementRow,
): Promise<boolean> {
  const svc = getServiceSupabase();
  if (!svc) {
    console.error("[parse] Supabase not configured; result not recorded");
    return false;
  }

  const { error } = await svc
    .from("parsed_statements")
    .insert(buildParsedStatementInsert(row));

  if (error) {
    // Message only — never the row, which holds transcribed figures.
    console.error("[parse] parsed_statements insert failed", error.message);
    return false;
  }
  return true;
}
