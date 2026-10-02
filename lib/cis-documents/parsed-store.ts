/**
 * Persistence for parsed CIS statements: append (recordParsedCisStatement) and read back
 * (getParsedCisStatementsForDocument).
 *
 * Server-side only (service-role client). One row per FILE, and a SEPARATE table from
 * parsed_statements — see the migration header for why sharing one would be wrong.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database.
 *
 * "No raw model text reaches a column" holds the same way it does on the bank side:
 * `parsed` is typed `ParsedCisStatement | null`, so storing a raw string there is a
 * COMPILE ERROR rather than a convention. `detail` has no such backstop and stays
 * caller-disciplined.
 */

import { aiEvidenceFor } from "@/lib/ai/evidence";
import {
  missingAiReviewColumn,
  withoutAiReviewColumns,
} from "@/lib/ai/schema-compat";
import type { ParsedCisStatement } from "@/lib/statement-parse/types";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ParsedCisStatementRow {
  documentId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  /** CisReconCode when the gate failed, or a transport-stage reason. */
  reconCode: string | null;
  /**
   * Operator-facing diagnostic. MAY contain a transcribed figure — a liable-mismatch
   * issue names the printed amounts, and the route stores that string verbatim. That is
   * acceptable *in this table only*, because the sibling `parsed` column already holds
   * the entire transcription. Do NOT copy it into `admin_audit_log.metadata`, whose
   * no-figures rule is real and whose readership is wider.
   *
   * Never file contents. Never a raw model response — that is what `parsed`'s type
   * forbids at compile time.
   */
  detail: string | null;
  parsed: ParsedCisStatement | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildParsedCisStatementInsert(
  row: ParsedCisStatementRow,
): Record<string, unknown> {
  const evidence = aiEvidenceFor("cis_parse");
  return {
    document_id: row.documentId,
    lead_id: row.leadId,
    file_path: row.filePath,
    outcome: row.outcome,
    recon_code: row.reconCode,
    detail: row.detail,
    parsed: row.parsed,
    model: row.model,
    usage: row.usage,
    prompt_sha256: evidence.promptSha256,
    schema_sha256: evidence.schemaSha256,
    rule_version: evidence.ruleVersion,
  };
}

/**
 * Append one parsed-CIS-statement row. Returns whether it was recorded.
 *
 * Never throws: the document has already been transmitted by the time this runs, so a
 * persistence failure must not turn a completed parse into a 500 — the caller needs to
 * report that outcome truthfully, including the fact that nothing persisted.
 */
export async function recordParsedCisStatement(
  row: ParsedCisStatementRow,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[cis-parse] Supabase not configured; result not recorded");
      return false;
    }

    const insert = buildParsedCisStatementInsert(row);
    const { error } = await svc.from("parsed_cis_statements").insert(insert);

    if (missingAiReviewColumn(error)) {
      const legacy = await svc
        .from("parsed_cis_statements")
        .insert(withoutAiReviewColumns(insert));
      if (!legacy.error) return true;
      console.error(
        "[cis-parse] legacy parsed_cis_statements insert failed",
        legacy.error.message,
      );
      return false;
    }

    if (error) {
      // Message only — never the row, which holds transcribed figures.
      console.error(
        "[cis-parse] parsed_cis_statements insert failed",
        error.message,
      );
      return false;
    }
    return true;
  } catch (err) {
    // Belt and braces: the contract is "never throws". Message only, in case the caught
    // value carries the row.
    console.error(
      "[cis-parse] unexpected failure",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** One row read back, plus when it was written. */
export interface ParsedCisStatementRecord extends ParsedCisStatementRow {
  /** Needed to pick the LATEST row per file_path — the table is append-only. */
  parsedAt: string;
}

/**
 * Read every parsed_cis_statements row for one submission, oldest first.
 *
 * Does NOT dedupe: the table is append-only, so a re-parse adds a row rather than
 * replacing one, and "which is latest" is the caller's decision (it also holds the
 * authoritative file list).
 *
 * ⚠️ Rows come back as PLAIN JSON: `parsed` is `ParsedCisStatement | null`, never
 * `Reconciled<ParsedCisStatement>` — the brand cannot survive a round trip through
 * jsonb. A caller must re-run `reconcileCisStatement` before trusting it; the stored
 * `outcome` is a snapshot from whenever the row was written.
 *
 * Returns `null` when the read could not be performed — NEVER an empty array in that
 * case. The distinction is load-bearing: the route treats "zero rows for this file" as
 * "not yet parsed", so conflating a transient read failure with a genuinely fresh
 * submission would drive a re-transmission of a statement that already reconciled.
 */
export async function getParsedCisStatementsForDocument(
  documentId: string,
): Promise<ParsedCisStatementRecord[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[cis-parse] Supabase not configured; cannot read parsed statements",
      );
      return null;
    }

    const { data, error } = await svc
      .from("parsed_cis_statements")
      .select(
        "document_id, lead_id, file_path, outcome, recon_code, detail, parsed, model, usage, parsed_at",
      )
      .eq("document_id", documentId)
      .order("parsed_at", { ascending: true });

    if (error) {
      console.error(
        "[cis-parse] parsed_cis_statements read failed",
        error.message,
      );
      return null;
    }

    return (data ?? []).map((row) => ({
      documentId: row.document_id,
      leadId: row.lead_id,
      filePath: row.file_path,
      outcome: row.outcome as "reconciled" | "failed",
      reconCode: row.recon_code,
      detail: row.detail,
      parsed: row.parsed as ParsedCisStatement | null,
      model: row.model,
      usage: row.usage as { inputTokens: number; outputTokens: number } | null,
      parsedAt: row.parsed_at,
    }));
  } catch (err) {
    console.error(
      "[cis-parse] unexpected failure reading parsed_cis_statements",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
